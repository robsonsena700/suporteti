import { Router, type IRouter, type Request, type Response } from "express";
import { db, quickReplyTemplatesTable, securityAuditLogsTable, ticketsTable, usersTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { requireActive, requireAuth, requireRoles } from "../middlewares/auth";
import { enforceTicketAccess } from "../lib/access";
import { createInMemoryRateLimiter } from "../lib/rate-limit";
import { logger } from "../lib/logger";
import {
  DEFAULT_MIN_CONFIDENCE,
  MAX_SUGGESTIONS,
  QR_EDITOR_ROLES,
  QR_EVENTS_FROM_CLIENT,
  QR_STAFF_ROLES,
  fillTemplate,
  parseTemplateInput,
  rankTemplates,
  tokenize,
} from "../lib/quick-replies";
import { checkRagHealth, ragSuggest, validateRagBaseUrl, type RagSettings } from "../lib/rag-client";

const router: IRouter = Router();

const SUGGESTION_BUDGET_MS = 1800; // meta do módulo: sugestão em menos de 2 s
const SHOWN_DEDUP_HOURS = 12;
const eventLimiter = createInMemoryRateLimiter({ windowMs: 60_000, max: 120 });
const testLimiter = createInMemoryRateLimiter({ windowMs: 60_000, max: 6 });

function intParam(v: unknown): number | null {
  const raw = Array.isArray(v) ? v[0] : v;
  const n = Number.parseInt(String(raw ?? ""), 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function stripHtml(s: string): string {
  return s.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
}

async function audit(req: Request, eventType: string, detail: string): Promise<void> {
  try {
    await db.insert(securityAuditLogsTable).values({
      eventType,
      actorUserId: req.user?.userId ?? null,
      ip: String(req.ip || "").slice(0, 100) || null,
      userAgent: String(req.get("user-agent") || "").slice(0, 300) || null,
      detail: detail.slice(0, 1000),
    });
  } catch (err) {
    logger.warn({ err, eventType }, "quick_replies.audit_failed");
  }
}

export type QuickReplySettingsRow = RagSettings & {
  lastHealthStatus: string | null;
  lastHealthMs: number | null;
  lastHealthAt: string | null;
  updatedAt: string | null;
};

let settingsRowEnsured = false;

export async function loadQuickReplySettings(): Promise<QuickReplySettingsRow> {
  if (!settingsRowEnsured) {
    await db.execute(sql`insert into public.quick_reply_settings (id) values (1) on conflict (id) do nothing`);
    settingsRowEnsured = true;
  }
  const r = await db.execute(sql`
    select rag_base_url, rag_timeout_ms, min_confidence, rag_enabled, last_health_status, last_health_ms,
           last_health_at, updated_at
    from public.quick_reply_settings where id = 1
  `);
  const row = (r.rows[0] ?? {}) as Record<string, unknown>;
  return {
    ragBaseUrl: (row.rag_base_url as string | null) ?? null,
    ragTimeoutMs: Number(row.rag_timeout_ms ?? 1500),
    minConfidence: Number(row.min_confidence ?? DEFAULT_MIN_CONFIDENCE),
    ragEnabled: Boolean(row.rag_enabled),
    lastHealthStatus: (row.last_health_status as string | null) ?? null,
    lastHealthMs: row.last_health_ms == null ? null : Number(row.last_health_ms),
    lastHealthAt: row.last_health_at ? new Date(String(row.last_health_at)).toISOString() : null,
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : null,
  };
}

/** Taxa de aceitação (inseridas ÷ exibidas) dos últimos 90 dias; só conta com 5+ exibições. */
async function loadAcceptRates(): Promise<Map<number, number>> {
  const r = await db.execute(sql`
    select template_id,
           count(*) filter (where event = 'SHOWN')::int as shown,
           count(*) filter (where event = 'INSERTED')::int as inserted
    from public.quick_reply_events
    where template_id is not null and created_at >= now() - interval '90 days'
    group by template_id
  `);
  const out = new Map<number, number>();
  for (const row of r.rows as Array<{ template_id: number; shown: number; inserted: number }>) {
    if (row.shown >= 5) out.set(Number(row.template_id), Math.min(1, row.inserted / row.shown));
  }
  return out;
}

async function searchKnowledge(text: string, limit: number) {
  const terms = [...new Set(tokenize(text))].slice(0, 20);
  if (terms.length === 0) return [];
  const query = terms.join(" or ");
  const r = await db.execute(sql`
    select s.id, s.heading, left(s.content, 400) as excerpt, d.id as document_id, d.title as document_title,
           ts_rank(to_tsvector('portuguese', s.heading || ' ' || s.content), websearch_to_tsquery('portuguese', ${query})) as rank
    from public.knowledge_sections s
    join public.knowledge_documents d on d.id = s.document_id and d.status = 'APROVADO'
    where to_tsvector('portuguese', s.heading || ' ' || s.content) @@ websearch_to_tsquery('portuguese', ${query})
    order by rank desc, s.id
    limit ${limit}
  `);
  return (r.rows as Array<Record<string, unknown>>).map((row) => ({
    sectionId: Number(row.id),
    heading: String(row.heading),
    excerpt: String(row.excerpt),
    documentId: Number(row.document_id),
    documentTitle: String(row.document_title),
  }));
}

// ── Sugestões para um chamado ────────────────────────────────────────────────

router.get(
  "/tickets/:ticketId/quick-replies/suggestions",
  requireAuth, requireActive, requireRoles(...QR_STAFF_ROLES),
  async (req, res): Promise<void> => {
    const t0 = Date.now();
    const user = req.user!;
    const ticketId = intParam(req.params.ticketId);
    if (!ticketId) { res.status(400).json({ error: "ID inválido" }); return; }
    const [ticket] = await db.select().from(ticketsTable).where(eq(ticketsTable.id, ticketId));
    if (!ticket) { res.status(404).json({ error: "Chamado não encontrado" }); return; }
    if (!(await enforceTicketAccess(user, ticket, "messages:list"))) { res.status(403).json({ error: "Acesso negado" }); return; }

    const [settings, templates, acceptRates, people, lastMsg] = await Promise.all([
      loadQuickReplySettings(),
      db.select({
        id: quickReplyTemplatesTable.id,
        title: quickReplyTemplatesTable.title,
        ticketType: quickReplyTemplatesTable.ticketType,
        subject: quickReplyTemplatesTable.subject,
        context: quickReplyTemplatesTable.context,
        keywords: quickReplyTemplatesTable.keywords,
        body: quickReplyTemplatesTable.body,
        active: quickReplyTemplatesTable.active,
      }).from(quickReplyTemplatesTable).where(eq(quickReplyTemplatesTable.active, true)),
      loadAcceptRates(),
      db.execute(sql`
        select (select name from public.users where id = ${ticket.createdById}) as requester,
               (select name from public.users where id = ${user.userId}) as me
      `),
      db.execute(sql`
        select message from public.messages
        where ticket_id = ${ticketId} and sender_id = ${ticket.createdById}
        order by created_at desc limit 1
      `),
    ]);
    const lastRequesterMessage = lastMsg.rows[0] ? stripHtml(String((lastMsg.rows[0] as { message: string }).message)) : "";
    const text = `${ticket.title}\n${ticket.description}\n${lastRequesterMessage}`;
    const ranked = rankTemplates({ text, templates, ticketType: ticket.type, acceptRates });
    const minConfidence = settings.minConfidence;
    const confident = ranked.filter((r) => r.confidence >= minConfidence).slice(0, MAX_SUGGESTIONS);
    const fallback = confident.length === 0;

    const p = (people.rows[0] ?? {}) as { requester?: string; me?: string };
    const vars = {
      solicitante: (p.requester ?? "").split(" ")[0] || p.requester || "",
      chamado_id: String(ticket.id),
      unidade: ticket.establishment ?? "",
      responsavel: (p.me ?? "").split(" ")[0] || "",
      municipio: [ticket.municipality, ticket.uf].filter(Boolean).join("/"),
    };

    let knowledge: Awaited<ReturnType<typeof searchKnowledge>> = [];
    try {
      knowledge = await searchKnowledge(text, fallback ? 3 : 2);
    } catch (err) {
      logger.warn({ err }, "quick_replies.kb_search_failed");
    }

    let ragSuggestion: Awaited<ReturnType<typeof ragSuggest>> = null;
    if (fallback && settings.ragEnabled) {
      const remaining = SUGGESTION_BUDGET_MS - (Date.now() - t0);
      ragSuggestion = await ragSuggest(settings, {
        ticketType: ticket.type, title: ticket.title, description: ticket.description, lastMessage: lastRequesterMessage,
      }, Math.min(settings.ragTimeoutMs, remaining));
    }
    const latencyMs = Date.now() - t0;

    // Telemetria (não bloqueia a resposta). Exibições repetidas do mesmo modelo no mesmo chamado
    // pelo mesmo atendente em 12 h contam uma vez, para não distorcer a precisão.
    const best = ranked[0]?.confidence ?? 0;
    void (async () => {
      try {
        for (const s of confident) {
          await db.execute(sql`
            insert into public.quick_reply_events (ticket_id, user_id, template_id, event, confidence, latency_ms)
            select ${ticketId}, ${user.userId}, ${s.template.id}, 'SHOWN', ${s.confidence}, ${latencyMs}
            where not exists (
              select 1 from public.quick_reply_events
              where ticket_id = ${ticketId} and user_id = ${user.userId} and template_id = ${s.template.id}
                and event = 'SHOWN' and created_at >= now() - make_interval(hours => ${SHOWN_DEDUP_HOURS})
            )
          `);
        }
        if (fallback) {
          await db.execute(sql`
            insert into public.quick_reply_events (ticket_id, user_id, event, confidence, latency_ms)
            select ${ticketId}, ${user.userId}, 'FALLBACK', ${best}, ${latencyMs}
            where not exists (
              select 1 from public.quick_reply_events
              where ticket_id = ${ticketId} and user_id = ${user.userId}
                and event = 'FALLBACK' and created_at >= now() - make_interval(hours => ${SHOWN_DEDUP_HOURS})
            )
          `);
        }
      } catch (err) {
        logger.warn({ err, ticketId }, "quick_replies.events_failed");
      }
    })();

    res.json({
      suggestions: confident.map((s) => ({
        templateId: s.template.id,
        title: s.template.title,
        subject: s.template.subject,
        context: s.template.context,
        confidence: s.confidence,
        matched: s.matched,
        body: fillTemplate(s.template.body, vars),
      })),
      fallback,
      bestConfidence: best,
      minConfidence,
      latencyMs,
      knowledge,
      rag: {
        configured: Boolean(settings.ragBaseUrl),
        enabled: settings.ragEnabled,
        status: settings.lastHealthStatus,
        suggestion: ragSuggestion,
      },
    });
  },
);

router.post("/quick-replies/events", requireAuth, requireActive, requireRoles(...QR_STAFF_ROLES), async (req, res): Promise<void> => {
  const user = req.user!;
  const lim = eventLimiter.check(String(user.userId));
  if (!lim.allowed) { res.status(429).json({ error: "Muitas requisições." }); return; }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const ticketId = intParam(body.ticketId);
  const event = String(body.event ?? "");
  if (!ticketId || !(QR_EVENTS_FROM_CLIENT as readonly string[]).includes(event)) {
    res.status(400).json({ error: "Evento inválido" });
    return;
  }
  const templateIds = (Array.isArray(body.templateIds) ? body.templateIds : [body.templateId])
    .map(intParam).filter((n): n is number => n !== null).slice(0, 5);
  const sectionId = intParam(body.sectionId);
  if (templateIds.length === 0 && !sectionId) { res.status(400).json({ error: "Informe o modelo ou a seção." }); return; }
  const [ticket] = await db.select().from(ticketsTable).where(eq(ticketsTable.id, ticketId));
  if (!ticket) { res.status(404).json({ error: "Chamado não encontrado" }); return; }
  if (!(await enforceTicketAccess(user, ticket, "messages:list"))) { res.status(403).json({ error: "Acesso negado" }); return; }
  const rows = templateIds.length
    ? templateIds.map((tid) => sql`(${ticketId}::int, ${user.userId}::int, ${tid}::int, null::int, ${event}::text)`)
    : [sql`(${ticketId}::int, ${user.userId}::int, null::int, ${sectionId}::int, ${event}::text)`];
  try {
    await db.execute(sql`
      insert into public.quick_reply_events (ticket_id, user_id, template_id, section_id, event)
      select v.ticket_id, v.user_id, t.id, s.id, v.event
      from (values ${sql.join(rows, sql`, `)}) as v(ticket_id, user_id, template_id, section_id, event)
      left join public.quick_reply_templates t on t.id = v.template_id
      left join public.knowledge_sections s on s.id = v.section_id
      where t.id is not null or s.id is not null
    `);
  } catch (err) {
    logger.warn({ err }, "quick_replies.event_insert_failed");
  }
  res.status(204).end();
});

// ── Modelos ──────────────────────────────────────────────────────────────────

router.get("/quick-replies/templates", requireAuth, requireActive, requireRoles(...QR_STAFF_ROLES), async (_req, res): Promise<void> => {
  const r = await db.execute(sql`
    select t.id, t.title, t.ticket_type, t.subject, t.context, t.keywords, t.body, t.active, t.source_section_id,
           t.created_at, t.updated_at, cu.name as created_by_name, uu.name as updated_by_name,
           coalesce(e.shown, 0)::int as shown30d, coalesce(e.inserted, 0)::int as inserted30d,
           coalesce(e.sent, 0)::int as sent30d, coalesce(e.up, 0)::int as feedback_up30d,
           coalesce(e.down, 0)::int as feedback_down30d
    from public.quick_reply_templates t
    left join public.users cu on cu.id = t.created_by_id
    left join public.users uu on uu.id = t.updated_by_id
    left join lateral (
      select count(*) filter (where event = 'SHOWN') as shown,
             count(*) filter (where event = 'INSERTED') as inserted,
             count(*) filter (where event = 'SENT') as sent,
             count(*) filter (where event = 'FEEDBACK_UP') as up,
             count(*) filter (where event = 'FEEDBACK_DOWN') as down
      from public.quick_reply_events ev
      where ev.template_id = t.id and ev.created_at >= now() - interval '30 days'
    ) e on true
    order by t.active desc, t.title asc
  `);
  res.json((r.rows as Array<Record<string, unknown>>).map((row) => {
    const shown = Number(row.shown30d);
    const inserted = Number(row.inserted30d);
    return {
      id: Number(row.id),
      title: row.title,
      ticketType: row.ticket_type,
      subject: row.subject,
      context: row.context,
      keywords: row.keywords ?? [],
      body: row.body,
      active: Boolean(row.active),
      sourceSectionId: row.source_section_id == null ? null : Number(row.source_section_id),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      createdByName: row.created_by_name ?? null,
      updatedByName: row.updated_by_name ?? row.created_by_name ?? null,
      stats: {
        shown30d: shown,
        inserted30d: inserted,
        sent30d: Number(row.sent30d),
        feedbackUp30d: Number(row.feedback_up30d),
        feedbackDown30d: Number(row.feedback_down30d),
        acceptRate: shown > 0 ? Math.min(1, inserted / shown) : null,
      },
    };
  }));
});

async function sectionIsApproved(sectionId: number): Promise<boolean> {
  const r = await db.execute(sql`
    select 1 from public.knowledge_sections s join public.knowledge_documents d on d.id = s.document_id
    where s.id = ${sectionId} and d.status = 'APROVADO'
  `);
  return r.rows.length > 0;
}

router.post("/quick-replies/templates", requireAuth, requireActive, requireRoles(...QR_EDITOR_ROLES), async (req, res): Promise<void> => {
  const parsed = parseTemplateInput(req.body);
  if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
  const v = parsed.value;
  if (v.sourceSectionId && !(await sectionIsApproved(v.sourceSectionId))) {
    res.status(400).json({ error: "A seção de origem precisa ser de um documento aprovado." });
    return;
  }
  const [row] = await db.insert(quickReplyTemplatesTable).values({
    ...v, createdById: req.user!.userId, updatedById: req.user!.userId,
  }).returning({ id: quickReplyTemplatesTable.id });
  await audit(req, "QUICK_REPLY_TEMPLATE_CREATED", `Modelo #${row.id}: ${v.title}`);
  res.status(201).json({ id: row.id });
});

router.put("/quick-replies/templates/:id", requireAuth, requireActive, requireRoles(...QR_EDITOR_ROLES), async (req, res): Promise<void> => {
  const id = intParam(req.params.id);
  if (!id) { res.status(400).json({ error: "ID inválido" }); return; }
  const parsed = parseTemplateInput(req.body);
  if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return; }
  const v = parsed.value;
  if (v.sourceSectionId && !(await sectionIsApproved(v.sourceSectionId))) {
    res.status(400).json({ error: "A seção de origem precisa ser de um documento aprovado." });
    return;
  }
  const updated = await db.update(quickReplyTemplatesTable)
    .set({ ...v, updatedById: req.user!.userId, updatedAt: new Date() })
    .where(eq(quickReplyTemplatesTable.id, id))
    .returning({ id: quickReplyTemplatesTable.id });
  if (updated.length === 0) { res.status(404).json({ error: "Modelo não encontrado" }); return; }
  await audit(req, "QUICK_REPLY_TEMPLATE_UPDATED", `Modelo #${id}: ${v.title}${v.active ? "" : " (inativo)"}`);
  res.json({ id });
});

router.delete("/quick-replies/templates/:id", requireAuth, requireActive, requireRoles(...QR_EDITOR_ROLES), async (req, res): Promise<void> => {
  const id = intParam(req.params.id);
  if (!id) { res.status(400).json({ error: "ID inválido" }); return; }
  const deleted = await db.delete(quickReplyTemplatesTable).where(eq(quickReplyTemplatesTable.id, id))
    .returning({ id: quickReplyTemplatesTable.id, title: quickReplyTemplatesTable.title });
  if (deleted.length === 0) { res.status(404).json({ error: "Modelo não encontrado" }); return; }
  await audit(req, "QUICK_REPLY_TEMPLATE_DELETED", `Modelo #${id}: ${deleted[0].title}`);
  res.status(204).end();
});

// ── Busca na base de conhecimento (para inserir no chamado) ──────────────────

router.get("/quick-replies/knowledge-search", requireAuth, requireActive, requireRoles(...QR_STAFF_ROLES), async (req, res): Promise<void> => {
  const q = String(req.query.q ?? "").slice(0, 200);
  try {
    res.json(await searchKnowledge(q, 8));
  } catch (err) {
    logger.warn({ err }, "quick_replies.kb_search_failed");
    res.json([]);
  }
});

router.get("/quick-replies/knowledge-sections/:id", requireAuth, requireActive, requireRoles(...QR_STAFF_ROLES), async (req, res): Promise<void> => {
  const id = intParam(req.params.id);
  if (!id) { res.status(400).json({ error: "ID inválido" }); return; }
  const r = await db.execute(sql`
    select s.id, s.heading, s.content, d.title as document_title
    from public.knowledge_sections s join public.knowledge_documents d on d.id = s.document_id
    where s.id = ${id} and d.status = 'APROVADO'
  `);
  const row = r.rows[0] as Record<string, unknown> | undefined;
  if (!row) { res.status(404).json({ error: "Trecho não encontrado" }); return; }
  res.json({ sectionId: id, heading: row.heading, content: row.content, documentTitle: row.document_title });
});

// ── Métricas (painel em Relatórios) ──────────────────────────────────────────

router.get("/quick-replies/metrics", requireAuth, requireActive, requireRoles(...QR_EDITOR_ROLES), async (req, res): Promise<void> => {
  const daysRaw = intParam(req.query.days) ?? 30;
  const days = [7, 30, 90].includes(daysRaw) ? daysRaw : 30;
  const since = sql`now() - make_interval(days => ${days})`;
  const [totals, latencyDaily, staffMsgs, csat, top, queue, kb, settings] = await Promise.all([
    db.execute(sql`
      select count(*) filter (where event = 'SHOWN')::int as shown,
             count(*) filter (where event = 'INSERTED')::int as inserted,
             count(*) filter (where event = 'FALLBACK')::int as fallback,
             count(*) filter (where event = 'FEEDBACK_UP')::int as up,
             count(*) filter (where event = 'FEEDBACK_DOWN')::int as down,
             count(distinct (ticket_id, user_id, created_at)) filter (where event = 'SENT')::int as sent_messages,
             percentile_cont(0.95) within group (order by latency_ms) filter (where latency_ms is not null) as p95,
             avg(latency_ms) filter (where latency_ms is not null) as avg_ms,
             count(*) filter (where latency_ms is not null)::int as samples,
             count(*) filter (where latency_ms > 2000)::int as over_budget
      from public.quick_reply_events where created_at >= ${since}
    `),
    db.execute(sql`
      select to_char(date_trunc('day', created_at at time zone 'America/Fortaleza'), 'YYYY-MM-DD') as day,
             percentile_cont(0.95) within group (order by latency_ms) as p95,
             count(*)::int as samples
      from public.quick_reply_events
      where created_at >= ${since} and latency_ms is not null
      group by 1 order by 1
    `),
    db.execute(sql`
      select count(*)::int as total from public.messages m join public.users u on u.id = m.sender_id
      where m.created_at >= ${since} and u.role in ('ADMIN', 'COORDINATOR', 'ANALYST')
    `),
    db.execute(sql`
      select avg(rating)::float as avg, count(*)::int as total from public.ticket_ratings where created_at >= ${since}
    `),
    db.execute(sql`
      select t.id, t.title, count(*)::int as inserted
      from public.quick_reply_events e join public.quick_reply_templates t on t.id = e.template_id
      where e.event = 'INSERTED' and e.created_at >= ${since}
      group by t.id, t.title order by inserted desc, t.title limit 8
    `),
    db.execute(sql`
      select tk.id, tk.title, tk.status, max(f.confidence)::int as best, max(f.created_at) as at
      from public.quick_reply_events f join public.tickets tk on tk.id = f.ticket_id
      where f.event = 'FALLBACK' and f.created_at >= ${since}
        and tk.status not in ('RESOLVED', 'CLOSED')
        and not exists (
          select 1 from public.quick_reply_events s
          where s.ticket_id = f.ticket_id and s.event = 'SENT' and s.created_at >= f.created_at
        )
      group by tk.id, tk.title, tk.status order by at desc limit 15
    `),
    db.execute(sql`
      select count(*) filter (where status = 'PENDENTE')::int as pending,
             count(*) filter (where status = 'APROVADO')::int as approved,
             (select count(*)::int from public.knowledge_sections s join public.knowledge_documents d on d.id = s.document_id where d.status = 'APROVADO') as sections,
             (select count(*)::int from public.quick_reply_templates where active) as active_templates
      from public.knowledge_documents
    `),
    loadQuickReplySettings(),
  ]);
  const t = (totals.rows[0] ?? {}) as Record<string, unknown>;
  const shown = Number(t.shown ?? 0);
  const inserted = Number(t.inserted ?? 0);
  const staff = Number((staffMsgs.rows[0] as { total?: number })?.total ?? 0);
  const sentMessages = Number(t.sent_messages ?? 0);
  const c = (csat.rows[0] ?? {}) as { avg?: number | null; total?: number };
  const k = (kb.rows[0] ?? {}) as Record<string, number>;
  res.json({
    days,
    latency: {
      p95Ms: t.p95 == null ? null : Math.round(Number(t.p95)),
      avgMs: t.avg_ms == null ? null : Math.round(Number(t.avg_ms)),
      samples: Number(t.samples ?? 0),
      overBudget: Number(t.over_budget ?? 0),
      targetMs: 2000,
      daily: (latencyDaily.rows as Array<Record<string, unknown>>).map((r) => ({ day: r.day, p95Ms: Math.round(Number(r.p95)), samples: Number(r.samples) })),
    },
    precision: { shown, inserted, rate: shown > 0 ? Math.min(1, inserted / shown) : null },
    templateUsage: { staffMessages: staff, messagesWithTemplate: sentMessages, rate: staff > 0 ? Math.min(1, sentMessages / staff) : null },
    feedback: { up: Number(t.up ?? 0), down: Number(t.down ?? 0) },
    fallbackCount: Number(t.fallback ?? 0),
    csat: { average: c.avg == null ? null : Number(c.avg), count: Number(c.total ?? 0) },
    topTemplates: (top.rows as Array<Record<string, unknown>>).map((r) => ({ id: Number(r.id), title: String(r.title), inserted: Number(r.inserted) })),
    fallbackQueue: (queue.rows as Array<Record<string, unknown>>).map((r) => ({
      ticketId: Number(r.id), title: String(r.title), status: String(r.status), bestConfidence: Number(r.best ?? 0), at: r.at,
    })),
    knowledge: { pending: Number(k.pending ?? 0), approved: Number(k.approved ?? 0), sections: Number(k.sections ?? 0), activeTemplates: Number(k.active_templates ?? 0) },
    rag: {
      configured: Boolean(settings.ragBaseUrl),
      enabled: settings.ragEnabled,
      status: settings.lastHealthStatus,
      tokenConfigured: Boolean(process.env.RAG_API_TOKEN?.trim()),
    },
  });
});

// ── Configuração do servidor RAG ─────────────────────────────────────────────

function publicSettings(s: QuickReplySettingsRow) {
  return { ...s, tokenConfigured: Boolean(process.env.RAG_API_TOKEN?.trim()) };
}

router.get("/quick-replies/settings", requireAuth, requireActive, requireRoles(...QR_EDITOR_ROLES), async (_req, res): Promise<void> => {
  res.json(publicSettings(await loadQuickReplySettings()));
});

router.put("/quick-replies/settings", requireAuth, requireActive, requireRoles(...QR_EDITOR_ROLES), async (req, res): Promise<void> => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const url = validateRagBaseUrl(b.ragBaseUrl);
  if (!url.ok) { res.status(400).json({ error: url.error }); return; }
  const timeout = Number(b.ragTimeoutMs);
  if (!Number.isInteger(timeout) || timeout < 200 || timeout > 5000) { res.status(400).json({ error: "Tempo-limite deve ficar entre 200 e 5000 ms." }); return; }
  const minConf = Number(b.minConfidence);
  if (!Number.isInteger(minConf) || minConf < 30 || minConf > 95) { res.status(400).json({ error: "Confiança mínima deve ficar entre 30% e 95%." }); return; }
  const current = await loadQuickReplySettings();
  const urlChanged = url.value !== current.ragBaseUrl;
  let enabled = Boolean(b.ragEnabled);
  if (enabled) {
    const healthyRecently = !urlChanged && current.lastHealthStatus === "OK" && current.lastHealthAt
      && Date.now() - new Date(current.lastHealthAt).getTime() < 24 * 60 * 60_000;
    if (!url.value || !healthyRecently) {
      res.status(400).json({ error: "Teste a conexão com sucesso (nas últimas 24 h) antes de ativar o RAG." });
      return;
    }
  }
  if (!url.value) enabled = false;
  await db.execute(sql`
    update public.quick_reply_settings set
      rag_base_url = ${url.value}, rag_timeout_ms = ${timeout}, min_confidence = ${minConf}, rag_enabled = ${enabled},
      last_health_status = case when ${urlChanged} then null else last_health_status end,
      last_health_ms = case when ${urlChanged} then null else last_health_ms end,
      last_health_at = case when ${urlChanged} then null else last_health_at end,
      updated_by_id = ${req.user!.userId}, updated_at = now()
    where id = 1
  `);
  await audit(req, "QUICK_REPLY_SETTINGS_UPDATED", `RAG ${enabled ? "ativo" : "inativo"}; url=${url.value ?? "-"}; timeout=${timeout}; min=${minConf}`);
  res.json(publicSettings(await loadQuickReplySettings()));
});

router.post("/quick-replies/settings/test", requireAuth, requireActive, requireRoles(...QR_EDITOR_ROLES), async (req, res): Promise<void> => {
  const lim = testLimiter.check(String(req.user!.userId));
  if (!lim.allowed) { res.status(429).json({ error: "Aguarde um instante antes de testar de novo." }); return; }
  const s = await loadQuickReplySettings();
  const health = await checkRagHealth(s);
  if (s.ragBaseUrl) {
    await db.execute(sql`
      update public.quick_reply_settings
      set last_health_status = ${health.status}, last_health_ms = ${health.ms}, last_health_at = now(),
          rag_enabled = case when ${health.ok} then rag_enabled else false end
      where id = 1
    `);
  }
  res.json({ ...health, settings: publicSettings(await loadQuickReplySettings()) });
});

export default router;
