import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import { createHash } from "node:crypto";
import { db, securityAuditLogsTable, ticketsTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { enforceTicketAccess } from "../lib/access";
import { requireActive, requireAuth, requireRoles } from "../middlewares/auth";
import { createInMemoryRateLimiter } from "../lib/rate-limit";
import { logger } from "../lib/logger";
import {
  KB_APPROVER_ROLES, QR_EDITOR_ROLES, QR_STAFF_ROLES, analyzeKnowledge, buildInteractionKnowledge, extractKeywords, htmlToPlainText,
  plainKnowledgeText, redactPersonalData,
} from "../lib/quick-replies";
import { KB_ALLOWED_EXTENSIONS, KB_MAX_FILE_SIZE, KnowledgeImportError, knowledgeExtension, parseKnowledgeFile } from "../lib/knowledge-import";

const router: IRouter = Router();
const importLimiter = createInMemoryRateLimiter({ windowMs: 60 * 60_000, max: 30 }); // 30 importações/hora/usuário

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: KB_MAX_FILE_SIZE, files: 1, fields: 5 },
  fileFilter: (_req, file, cb) => cb(null, KB_ALLOWED_EXTENSIONS.includes(knowledgeExtension(file.originalname))),
});

function uploadSingle(req: Request, res: Response, next: NextFunction): void {
  upload.single("file")(req, res, (err?: unknown) => {
    if (err instanceof multer.MulterError) {
      res.status(err.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: err.code === "LIMIT_FILE_SIZE" ? "Arquivo muito grande (máx. 10 MB)." : "Envio inválido." });
      return;
    }
    if (err) { next(err); return; }
    next();
  });
}

/** text[] seguro: o sql`` do drizzle expandiria um array JS em lista de parâmetros. */
function textArray(values: string[]) {
  return sql`array(select jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;
}

function intParam(v: unknown): number | null {
  const raw = Array.isArray(v) ? v[0] : v;
  const n = Number.parseInt(String(raw ?? ""), 10);
  return Number.isInteger(n) && n > 0 ? n : null;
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
    logger.warn({ err, eventType }, "knowledge.audit_failed");
  }
}

type DocRow = {
  id: number; title: string; filename: string; source_type: string; size_bytes: number; page_count: number | null;
  analysis: unknown; status: string; uploaded_by_id: number | null; uploaded_by_name: string | null;
  source_ticket_id: number | null;
  reviewed_by_name: string | null; reviewed_at: string | null; review_note: string | null; created_at: string; sections: number;
};

function mapDoc(r: DocRow, viewerId: number, viewerRole: string) {
  return {
    id: Number(r.id),
    title: r.title,
    filename: r.filename,
    sourceType: r.source_type,
    sizeBytes: Number(r.size_bytes),
    pageCount: r.page_count == null ? null : Number(r.page_count),
    analysis: r.analysis,
    status: r.status,
    uploadedById: r.uploaded_by_id,
    uploadedByName: r.uploaded_by_name,
    reviewedByName: r.reviewed_by_name,
    reviewedAt: r.reviewed_at,
    reviewNote: r.review_note,
    createdAt: r.created_at,
    sectionCount: Number(r.sections),
    sourceTicketId: r.source_ticket_id == null ? null : Number(r.source_ticket_id),
    // Administrador aprova (inclusive o que ele mesmo enviou); Analista envia e edita, mas não aprova.
    canApprove: r.status === "PENDENTE" && KB_APPROVER_ROLES.includes(viewerRole),
    canEdit: r.status === "PENDENTE",
    canDelete: viewerRole === "ADMIN" || (r.uploaded_by_id === viewerId && r.status !== "APROVADO"),
  };
}

const DOC_SELECT = sql`
  select d.id, d.title, d.filename, d.source_type, d.size_bytes, d.page_count, d.analysis, d.status,
         d.uploaded_by_id, uu.name as uploaded_by_name, d.source_ticket_id, ru.name as reviewed_by_name, d.reviewed_at, d.review_note,
         d.created_at, (select count(*)::int from public.knowledge_sections s where s.document_id = d.id) as sections
  from public.knowledge_documents d
  left join public.users uu on uu.id = d.uploaded_by_id
  left join public.users ru on ru.id = d.reviewed_by_id
`;

async function loadDoc(id: number): Promise<DocRow | null> {
  const r = await db.execute(sql`${DOC_SELECT} where d.id = ${id}`);
  return (r.rows[0] as DocRow | undefined) ?? null;
}

router.get("/knowledge/documents", requireAuth, requireActive, requireRoles(...QR_EDITOR_ROLES), async (req, res): Promise<void> => {
  const status = String(req.query.status ?? "");
  const where = ["PENDENTE", "APROVADO", "REJEITADO"].includes(status) ? sql`where d.status = ${status}` : sql``;
  const r = await db.execute(sql`${DOC_SELECT} ${where} order by d.created_at desc limit 300`);
  const u = req.user!;
  res.json((r.rows as DocRow[]).map((row) => mapDoc(row, u.userId, u.role)));
});

router.post("/knowledge/documents", requireAuth, requireActive, requireRoles(...QR_EDITOR_ROLES), uploadSingle, async (req, res): Promise<void> => {
  const u = req.user!;
  const lim = importLimiter.check(String(u.userId));
  if (!lim.allowed) { res.status(429).json({ error: "Muitas importações em pouco tempo. Tente mais tarde." }); return; }
  const file = req.file;
  if (!file) { res.status(400).json({ error: "Envie um arquivo .md ou .pdf." }); return; }
  let parsed;
  try {
    parsed = await parseKnowledgeFile({ filename: file.originalname, buffer: file.buffer, title: typeof req.body?.title === "string" ? req.body.title : null });
  } catch (err) {
    if (err instanceof KnowledgeImportError) { res.status(400).json({ error: err.message }); return; }
    logger.error({ err }, "knowledge.import_failed");
    res.status(500).json({ error: "Não foi possível analisar o arquivo." });
    return;
  }
  if (parsed.sections.length === 0) { res.status(400).json({ error: "O arquivo não tem texto aproveitável." }); return; }
  const dup = await db.execute(sql`select id, title, status from public.knowledge_documents where sha256 = ${parsed.sha256}`);
  if (dup.rows.length) {
    const d = dup.rows[0] as { id: number; title: string; status: string };
    res.status(409).json({ error: `Este arquivo já foi importado: "${d.title}" (#${d.id}, ${d.status.toLowerCase()}).`, documentId: Number(d.id) });
    return;
  }
  const id = await db.transaction(async (tx) => {
    const ins = await tx.execute(sql`
      insert into public.knowledge_documents (title, filename, source_type, mime_type, size_bytes, sha256, data, page_count, analysis, uploaded_by_id)
      values (${parsed.title}, ${parsed.safeName}, ${parsed.sourceType}, ${parsed.mimeType}, ${file.size}, ${parsed.sha256},
              ${file.buffer.toString("base64")}, ${parsed.pageCount}, ${JSON.stringify(parsed.analysis)}::jsonb, ${u.userId})
      returning id
    `);
    const docId = Number((ins.rows[0] as { id: number }).id);
    for (const [i, s] of parsed.sections.entries()) {
      await tx.execute(sql`
        insert into public.knowledge_sections (document_id, position, heading, content, keywords)
        values (${docId}, ${i + 1}, ${s.heading}, ${s.content}, ${textArray(s.keywords)})
      `);
    }
    return docId;
  });
  await audit(req, "KNOWLEDGE_DOCUMENT_IMPORTED", `Documento #${id}: ${parsed.title} (${parsed.sourceType}, ${parsed.sections.length} seções)`);
  const doc = await loadDoc(id);
  res.status(201).json(mapDoc(doc!, u.userId, u.role));
});

router.get("/knowledge/documents/:id", requireAuth, requireActive, requireRoles(...QR_EDITOR_ROLES), async (req, res): Promise<void> => {
  const id = intParam(req.params.id);
  if (!id) { res.status(400).json({ error: "ID inválido" }); return; }
  const doc = await loadDoc(id);
  if (!doc) { res.status(404).json({ error: "Documento não encontrado" }); return; }
  const secs = await db.execute(sql`
    select s.id, s.position, s.heading, s.content, s.keywords,
           (select count(*)::int from public.quick_reply_templates t where t.source_section_id = s.id) as templates
    from public.knowledge_sections s where s.document_id = ${id} order by s.position
  `);
  const u = req.user!;
  res.json({
    ...mapDoc(doc, u.userId, u.role),
    sections: (secs.rows as Array<Record<string, unknown>>).map((s) => ({
      id: Number(s.id), position: Number(s.position), heading: s.heading, content: s.content,
      keywords: s.keywords ?? [], templateCount: Number(s.templates),
    })),
  });
});

router.get("/knowledge/documents/:id/file", requireAuth, requireActive, requireRoles(...QR_EDITOR_ROLES), async (req, res): Promise<void> => {
  const id = intParam(req.params.id);
  if (!id) { res.status(400).json({ error: "ID inválido" }); return; }
  const r = await db.execute(sql`select filename, source_type, data from public.knowledge_documents where id = ${id}`);
  const row = r.rows[0] as { filename: string; source_type: string; data: string } | undefined;
  if (!row) { res.status(404).json({ error: "Documento não encontrado" }); return; }
  const buf = Buffer.from(row.data, "base64");
  res.setHeader("Content-Type", row.source_type === "PDF" ? "application/pdf" : "text/plain; charset=utf-8");
  // Respostas de interação são texto: baixa como .txt.
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(row.filename)}`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
  res.send(buf);
});

// ── Resposta de atendimento enviada para revisão ("Enviar para revisão" no chamado) ──

const reviewLimiter = createInMemoryRateLimiter({ windowMs: 60 * 60_000, max: 60 });

router.post("/knowledge/from-message", requireAuth, requireActive, requireRoles(...QR_STAFF_ROLES), async (req, res): Promise<void> => {
  const u = req.user!;
  if (!reviewLimiter.check(String(u.userId)).allowed) { res.status(429).json({ error: "Muitos envios para revisão. Tente mais tarde." }); return; }
  const messageId = intParam((req.body as { messageId?: unknown } | undefined)?.messageId);
  if (!messageId) { res.status(400).json({ error: "Mensagem inválida." }); return; }
  const m = await db.execute(sql`select id, ticket_id, sender_id, message from public.messages where id = ${messageId}`);
  const msg = m.rows[0] as { id: number; ticket_id: number; sender_id: number; message: string } | undefined;
  if (!msg) { res.status(404).json({ error: "Mensagem não encontrada." }); return; }
  if (Number(msg.sender_id) !== u.userId) { res.status(403).json({ error: "Só é possível enviar para revisão as suas próprias respostas." }); return; }
  const [ticket] = await db.select().from(ticketsTable).where(eq(ticketsTable.id, Number(msg.ticket_id)));
  if (!ticket) { res.status(404).json({ error: "Chamado não encontrado." }); return; }
  if (!(await enforceTicketAccess(u, ticket, "messages:list"))) { res.status(403).json({ error: "Acesso negado." }); return; }

  const answer = htmlToPlainText(String(msg.message ?? ""));
  if (answer.length < 20) { res.status(400).json({ error: "A resposta é curta demais para virar conhecimento (mínimo 20 caracteres)." }); return; }
  const kn = buildInteractionKnowledge({ ticketId: ticket.id, title: ticket.title, description: ticket.description, answer });
  const analysis = analyzeKnowledge(kn.sections, ["Resposta de atendimento enviada a partir do chamado; revise se é aplicável a outros casos."]);
  const raw = Buffer.from(kn.text, "utf8");
  const sha256 = createHash("sha256").update(`msg:${messageId}:`).update(raw).digest("hex");
  try {
    const id = await db.transaction(async (tx) => {
      const ins = await tx.execute(sql`
        insert into public.knowledge_documents (title, filename, source_type, mime_type, size_bytes, sha256, data, analysis, uploaded_by_id, source_ticket_id, source_message_id)
        values (${kn.title}, ${`chamado-${ticket.id}-resposta-${messageId}.txt`}, 'INTERACAO', 'text/plain', ${raw.length}, ${sha256},
                ${raw.toString("base64")}, ${JSON.stringify(analysis)}::jsonb, ${u.userId}, ${ticket.id}, ${messageId})
        returning id
      `);
      const docId = Number((ins.rows[0] as { id: number }).id);
      for (const [i, s] of kn.sections.entries()) {
        await tx.execute(sql`
          insert into public.knowledge_sections (document_id, position, heading, content, keywords)
          values (${docId}, ${i + 1}, ${s.heading}, ${s.content}, ${textArray(s.keywords)})
        `);
      }
      return docId;
    });
    await audit(req, "KNOWLEDGE_INTERACTION_SUBMITTED", `Documento #${id}: resposta da mensagem #${messageId} do chamado #${ticket.id}`);
    const doc = await loadDoc(id);
    res.status(201).json(mapDoc(doc!, u.userId, u.role));
  } catch (err) {
    const code = (err as { code?: string; cause?: { code?: string } })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
    if (code === "23505") { res.status(409).json({ error: "Esta resposta já foi enviada para revisão." }); return; }
    throw err;
  }
});

async function requirePendingDoc(id: number, res: Response): Promise<DocRow | null> {
  const doc = await loadDoc(id);
  if (!doc) { res.status(404).json({ error: "Documento não encontrado" }); return null; }
  if (doc.status !== "PENDENTE") { res.status(409).json({ error: "Só documentos pendentes podem ser alterados." }); return null; }
  return doc;
}

router.put("/knowledge/documents/:id/sections/:sectionId", requireAuth, requireActive, requireRoles(...QR_EDITOR_ROLES), async (req, res): Promise<void> => {
  const id = intParam(req.params.id);
  const sid = intParam(req.params.sectionId);
  if (!id || !sid) { res.status(400).json({ error: "ID inválido" }); return; }
  if (!(await requirePendingDoc(id, res))) return;
  const b = (req.body ?? {}) as Record<string, unknown>;
  const heading = String(b.heading ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const content = plainKnowledgeText(String(b.content ?? "")).slice(0, 8000);
  if (heading.length < 2 || content.length < 20) { res.status(400).json({ error: "Título (2+) e conteúdo (20+ caracteres) são obrigatórios." }); return; }
  const keywords = Array.isArray(b.keywords)
    ? [...new Set(b.keywords.map((k) => String(k).trim().toLowerCase().slice(0, 60)).filter((k) => k.length >= 2))].slice(0, 20)
    : extractKeywords(`${heading} ${content}`, 8);
  const r = await db.execute(sql`
    update public.knowledge_sections set heading = ${heading}, content = ${content}, keywords = ${textArray(keywords)}, updated_at = now()
    where id = ${sid} and document_id = ${id} returning id
  `);
  if (r.rows.length === 0) { res.status(404).json({ error: "Seção não encontrada" }); return; }
  await db.execute(sql`update public.knowledge_documents set updated_at = now() where id = ${id}`);
  res.json({ id: sid });
});

router.delete("/knowledge/documents/:id/sections/:sectionId", requireAuth, requireActive, requireRoles(...QR_EDITOR_ROLES), async (req, res): Promise<void> => {
  const id = intParam(req.params.id);
  const sid = intParam(req.params.sectionId);
  if (!id || !sid) { res.status(400).json({ error: "ID inválido" }); return; }
  if (!(await requirePendingDoc(id, res))) return;
  const r = await db.execute(sql`delete from public.knowledge_sections where id = ${sid} and document_id = ${id} returning id`);
  if (r.rows.length === 0) { res.status(404).json({ error: "Seção não encontrada" }); return; }
  res.status(204).end();
});

router.post("/knowledge/documents/:id/approve", requireAuth, requireActive, requireRoles(...KB_APPROVER_ROLES), async (req, res): Promise<void> => {
  const id = intParam(req.params.id);
  if (!id) { res.status(400).json({ error: "ID inválido" }); return; }
  const doc = await requirePendingDoc(id, res);
  if (!doc) return;
  const u = req.user!;
  const selfApproved = doc.uploaded_by_id === u.userId;
  const maskPersonalData = (req.body as { maskPersonalData?: unknown } | undefined)?.maskPersonalData !== false;
  const note = String((req.body as { note?: unknown } | undefined)?.note ?? "").trim().slice(0, 1000) || null;
  let masked = 0;
  await db.transaction(async (tx) => {
    if (maskPersonalData) {
      const secs = await tx.execute(sql`select id, heading, content from public.knowledge_sections where document_id = ${id}`);
      for (const s of secs.rows as Array<{ id: number; heading: string; content: string }>) {
        const h = redactPersonalData(s.heading);
        const c = redactPersonalData(s.content);
        const n = [h.counts, c.counts].flatMap((x) => Object.values(x)).reduce((a, b) => a + (b ?? 0), 0);
        if (n > 0) {
          masked += n;
          await tx.execute(sql`update public.knowledge_sections set heading = ${h.text}, content = ${c.text}, updated_at = now() where id = ${s.id}`);
        }
      }
    }
    await tx.execute(sql`
      update public.knowledge_documents
      set status = 'APROVADO', reviewed_by_id = ${u.userId}, reviewed_at = now(), review_note = ${note}, updated_at = now()
      where id = ${id} and status = 'PENDENTE'
    `);
  });
  await audit(req, "KNOWLEDGE_DOCUMENT_APPROVED", `Documento #${id}: ${doc.title}; dados pessoais mascarados: ${masked}${selfApproved ? "; aprovado pelo próprio autor (Administrador)" : ""}`);
  const updated = await loadDoc(id);
  res.json({ ...mapDoc(updated!, u.userId, u.role), maskedPersonalData: masked });
});

router.post("/knowledge/documents/:id/reject", requireAuth, requireActive, requireRoles(...KB_APPROVER_ROLES), async (req, res): Promise<void> => {
  const id = intParam(req.params.id);
  if (!id) { res.status(400).json({ error: "ID inválido" }); return; }
  const doc = await requirePendingDoc(id, res);
  if (!doc) return;
  const note = String((req.body as { note?: unknown } | undefined)?.note ?? "").trim().slice(0, 1000);
  if (note.length < 5) { res.status(400).json({ error: "Informe o motivo da rejeição (mínimo 5 caracteres)." }); return; }
  await db.execute(sql`
    update public.knowledge_documents
    set status = 'REJEITADO', reviewed_by_id = ${req.user!.userId}, reviewed_at = now(), review_note = ${note}, updated_at = now()
    where id = ${id} and status = 'PENDENTE'
  `);
  await audit(req, "KNOWLEDGE_DOCUMENT_REJECTED", `Documento #${id}: ${doc.title}`);
  const updated = await loadDoc(id);
  res.json(mapDoc(updated!, req.user!.userId, req.user!.role));
});

router.delete("/knowledge/documents/:id", requireAuth, requireActive, requireRoles(...QR_EDITOR_ROLES), async (req, res): Promise<void> => {
  const id = intParam(req.params.id);
  if (!id) { res.status(400).json({ error: "ID inválido" }); return; }
  const doc = await loadDoc(id);
  if (!doc) { res.status(404).json({ error: "Documento não encontrado" }); return; }
  const u = req.user!;
  if (!mapDoc(doc, u.userId, u.role).canDelete) {
    res.status(403).json({ error: "Somente Administrador exclui documentos aprovados; o autor pode excluir os próprios pendentes/rejeitados." });
    return;
  }
  await db.execute(sql`delete from public.knowledge_documents where id = ${id}`);
  await audit(req, "KNOWLEDGE_DOCUMENT_DELETED", `Documento #${id}: ${doc.title} (${doc.status})`);
  res.status(204).end();
});

export default router;
