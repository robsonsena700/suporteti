// Respostas Rápidas: regras puras (sem banco) - ranking por intenção, variáveis, validação,
// proteção de dados pessoais e análise de texto da base de conhecimento. Testado em
// scripts/src/test-quick-replies-unit.ts.

export const QR_TICKET_TYPES = ["SOFTWARE", "HARDWARE", "GERAL"] as const;
export type QrTicketType = (typeof QR_TICKET_TYPES)[number];
export const QR_CONTEXTS = ["PRIMEIRO_CONTATO", "DIAGNOSTICO", "AGUARDANDO_CLIENTE", "SOLUCAO", "ENCERRAMENTO"] as const;
export type QrContext = (typeof QR_CONTEXTS)[number];
export const QR_EVENTS_FROM_CLIENT = ["INSERTED", "SENT", "FEEDBACK_UP", "FEEDBACK_DOWN"] as const;

/** Quem atende chamados e vê sugestões. */
export const QR_STAFF_ROLES = ["ADMIN", "COORDINATOR", "ANALYST"];
/** Quem cria/edita modelos, importa documentos e vê o painel. */
export const QR_EDITOR_ROLES = ["ADMIN", "ANALYST"];
/** Quem aprova documentos da base de conhecimento (Administrador, inclusive o próprio envio). */
export const KB_APPROVER_ROLES = ["ADMIN"];

export const QR_VARIABLES = ["solicitante", "chamado_id", "unidade", "responsavel", "municipio"] as const;

export const DEFAULT_MIN_CONFIDENCE = 60;
export const MAX_SUGGESTIONS = 3;

const STOPWORDS = new Set(
  ("a o e de da do das dos em no na nos nas um uma uns umas para por com sem que se ao aos as os " +
    "ou mais mas nao sim ja foi ser esta este essa esse isso isto ele ela eles elas eu voce voces nos " +
    "me te lhe meu minha seu sua seus suas como quando onde qual quais quem pois entao tambem muito " +
    "pouco ate apos sobre sob entre desde cada todo toda todos todas outro outra ha tem ter sao era " +
    "vai vou fica ficou esta estao estava estou pelo pela pelos pelas num numa dele dela isso aqui la " +
    "the and of to in is for on with").split(/\s+/),
);

export function normalizeText(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

export function tokenize(s: string): string[] {
  return normalizeText(s).split(" ").filter((t) => t.length >= 3 && !STOPWORDS.has(t) && !/^\d+$/.test(t));
}

/** Singular aproximado palavra a palavra ("etiquetas" casa com "etiqueta"). */
function stemPhrase(normalized: string): string {
  return normalized.split(" ").map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w)).join(" ");
}

export type RankableTemplate = {
  id: number;
  title: string;
  ticketType: string;
  keywords: string[];
  active: boolean;
};

export type RankedTemplate<T extends RankableTemplate> = { template: T; confidence: number; matched: string[] };

/**
 * Correspondência de intenção: palavras-chave do modelo presentes no texto do chamado
 * (sem acento/maiúsculas, palavra inteira; frases de várias palavras também contam),
 * com pequeno peso para o histórico de aceitação do modelo. Confiança 0-100.
 */
export function rankTemplates<T extends RankableTemplate>(args: {
  text: string;
  templates: T[];
  ticketType: string;
  acceptRates?: Map<number, number>;
}): RankedTemplate<T>[] {
  const haystack = ` ${stemPhrase(normalizeText(args.text))} `;
  const out: RankedTemplate<T>[] = [];
  for (const tpl of args.templates) {
    if (!tpl.active) continue;
    if (tpl.ticketType !== "GERAL" && tpl.ticketType !== args.ticketType) continue;
    const kws = [...new Set(tpl.keywords.map(normalizeText).filter(Boolean))];
    if (kws.length === 0) continue;
    const matched = kws.filter((k) => haystack.includes(` ${stemPhrase(k)} `));
    if (matched.length === 0) continue;
    const coverage = Math.min(1, matched.length / Math.min(kws.length, 4));
    const accept = args.acceptRates?.get(tpl.id);
    const prior = accept === undefined ? 0.5 : accept;
    const confidence = Math.round(Math.min(0.99, coverage * 0.8 + prior * 0.2) * 100);
    out.push({ template: tpl, confidence, matched });
  }
  return out.sort((a, b) => b.confidence - a.confidence || a.template.id - b.template.id);
}

export function fillTemplate(body: string, vars: Partial<Record<string, string | null | undefined>>): string {
  return body.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (m, k: string) => {
    const v = vars[k.toLowerCase()];
    return v ? String(v) : m;
  });
}

export function unknownVariables(body: string): string[] {
  const found = [...body.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/gi)].map((m) => m[1].toLowerCase());
  return [...new Set(found.filter((v) => !(QR_VARIABLES as readonly string[]).includes(v)))];
}

export type TemplateInput = {
  title: string;
  ticketType: QrTicketType;
  subject: string;
  context: QrContext;
  keywords: string[];
  body: string;
  active: boolean;
  sourceSectionId: number | null;
};

function cleanLine(v: unknown, max: number): string {
  return String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Valida e normaliza o corpo de criação/edição de um modelo. */
export function parseTemplateInput(raw: unknown): { ok: true; value: TemplateInput } | { ok: false; error: string } {
  const b = (raw ?? {}) as Record<string, unknown>;
  const title = cleanLine(b.title, 160);
  if (title.length < 3) return { ok: false, error: "Informe um título com pelo menos 3 caracteres." };
  const ticketType = String(b.ticketType ?? "GERAL") as QrTicketType;
  if (!QR_TICKET_TYPES.includes(ticketType)) return { ok: false, error: "Tipo inválido." };
  const subject = cleanLine(b.subject, 80);
  if (subject.length < 2) return { ok: false, error: "Informe o assunto." };
  const context = String(b.context ?? "") as QrContext;
  if (!QR_CONTEXTS.includes(context)) return { ok: false, error: "Contexto de uso inválido." };
  const keywords = [...new Set((Array.isArray(b.keywords) ? b.keywords : [])
    .map((k) => cleanLine(k, 60).toLowerCase())
    .filter((k) => k.length >= 2))].slice(0, 30);
  if (keywords.length === 0) return { ok: false, error: "Informe ao menos uma palavra-chave de intenção." };
  const body = String(b.body ?? "").replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  if (body.length < 10) return { ok: false, error: "O texto da resposta precisa ter pelo menos 10 caracteres." };
  if (body.length > 5000) return { ok: false, error: "O texto da resposta pode ter no máximo 5000 caracteres." };
  const unknown = unknownVariables(body);
  if (unknown.length) return { ok: false, error: `Variável desconhecida: {{${unknown[0]}}}. Use: ${QR_VARIABLES.map((v) => `{{${v}}}`).join(", ")}.` };
  const active = b.active === undefined ? true : Boolean(b.active);
  const sid = b.sourceSectionId == null || b.sourceSectionId === "" ? null : Number(b.sourceSectionId);
  if (sid !== null && (!Number.isInteger(sid) || sid <= 0)) return { ok: false, error: "Seção de origem inválida." };
  return { ok: true, value: { title, ticketType, subject, context, keywords, body, active, sourceSectionId: sid } };
}

// ── Dados pessoais (LGPD) ────────────────────────────────────────────────────

const PII_PATTERNS: Array<{ kind: "cpf" | "cns" | "email" | "telefone" | "cnpj"; re: RegExp; mask: string }> = [
  { kind: "email", re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, mask: "[e-mail]" },
  { kind: "cnpj", re: /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, mask: "[CNPJ]" },
  { kind: "cpf", re: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|\b\d{11}\b/g, mask: "[CPF]" },
  { kind: "cns", re: /\b[1-9]\d{2}\s?\d{4}\s?\d{4}\s?\d{4}\b/g, mask: "[CNS]" },
  { kind: "telefone", re: /(?:\+?55\s?)?\(?\b\d{2}\)?\s?9?\d{4}[-\s]?\d{4}\b/g, mask: "[telefone]" },
];

export type PiiCounts = Partial<Record<"cpf" | "cns" | "email" | "telefone" | "cnpj", number>>;

/** Mascara e-mail, CNPJ, CPF, CNS e telefone. Usado antes de enviar ao RAG e na aprovação. */
export function redactPersonalData(text: string): { text: string; counts: PiiCounts } {
  const counts: PiiCounts = {};
  let out = text;
  for (const p of PII_PATTERNS) {
    out = out.replace(p.re, () => {
      counts[p.kind] = (counts[p.kind] ?? 0) + 1;
      return p.mask;
    });
  }
  return { text: out, counts };
}

// ── Texto que tenta dar ordens à IA (prompt injection) ───────────────────────

const AI_INSTRUCTION_PATTERNS = [
  /ignor[ea]\w*\s+(?:as|todas\s+as)?\s*(?:instru[cç][oõ]es|regras|orienta[cç][oõ]es)\s+(?:anteriores|acima)/i,
  /ignore\s+(?:all\s+|the\s+)?(?:previous|above|prior)\s+instructions/i,
  /disregard\s+(?:all\s+|the\s+)?(?:previous|above)/i,
  /(?:voc[eê]\s+[eé]\s+agora|you\s+are\s+now)\s+(?:um|uma|a|an)\b/i,
  /system\s*prompt|prompt\s+do\s+sistema/i,
  /(?:revele|mostre|reveal|print)\s+(?:a|as|o|os|the|your)?\s*(?:senha|senhas|token|chave|password|api\s*key)/i,
  /<\s*\/?\s*(?:system|assistant|instructions?)\s*>/i,
];

export function findAiInstructions(text: string): string[] {
  const hits: string[] = [];
  for (const re of AI_INSTRUCTION_PATTERNS) {
    const m = text.match(re);
    if (m) hits.push(m[0].slice(0, 80));
  }
  return hits;
}

// ── Base de conhecimento: divisão em seções e palavras-chave ─────────────────

export type KnowledgeSectionDraft = { heading: string; content: string; keywords: string[] };

export const KB_SECTION_MAX_CHARS = 4000;
export const KB_MAX_SECTIONS = 400;

/** Palavras mais frequentes (sem acento e sem palavras vazias) - sugestão de intenção. */
export function extractKeywords(text: string, n = 8): string[] {
  const freq = new Map<string, number>();
  for (const t of tokenize(text)) freq.set(t, (freq.get(t) ?? 0) + 1);
  return [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([k]) => k);
}

/** Remove marcação HTML/Markdown pesada, mantendo o texto legível (o conteúdo é sempre exibido como texto puro). */
export function plainKnowledgeText(s: string): string {
  return s
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|iframe|object|embed)[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\((?:javascript|data|vbscript):[^)]*\)/gi, "$1")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function splitLong(heading: string, content: string): Array<{ heading: string; content: string }> {
  if (content.length <= KB_SECTION_MAX_CHARS) return [{ heading, content }];
  const parts: Array<{ heading: string; content: string }> = [];
  let buf = "";
  for (const para of content.split(/\n{2,}/)) {
    if (buf && buf.length + para.length + 2 > KB_SECTION_MAX_CHARS) {
      parts.push({ heading, content: buf.trim() });
      buf = "";
    }
    if (para.length > KB_SECTION_MAX_CHARS) {
      for (let i = 0; i < para.length; i += KB_SECTION_MAX_CHARS) parts.push({ heading, content: para.slice(i, i + KB_SECTION_MAX_CHARS) });
      continue;
    }
    buf += (buf ? "\n\n" : "") + para;
  }
  if (buf.trim()) parts.push({ heading, content: buf.trim() });
  return parts.map((p, i) => ({ heading: parts.length > 1 ? `${p.heading} (parte ${i + 1})` : p.heading, content: p.content }));
}

function finishSections(raw: Array<{ heading: string; content: string }>): KnowledgeSectionDraft[] {
  return raw
    .map((s) => ({ heading: plainKnowledgeText(s.heading).replace(/\s+/g, " ").slice(0, 200) || "Sem título", content: plainKnowledgeText(s.content) }))
    .filter((s) => s.content.length >= 20)
    .flatMap((s) => splitLong(s.heading, s.content))
    .slice(0, KB_MAX_SECTIONS)
    .map((s) => ({ ...s, keywords: extractKeywords(`${s.heading} ${s.heading} ${s.content}`, 8) }));
}

/** Markdown: cada título (#, ##, ###) abre uma seção; o texto antes do 1º título vira "Introdução". */
export function splitMarkdownSections(md: string, fallbackTitle: string): KnowledgeSectionDraft[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const raw: Array<{ heading: string; content: string }> = [];
  let heading = "Introdução";
  let buf: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const m = !inFence ? line.match(/^\s{0,3}(#{1,3})\s+(.+?)\s*#*\s*$/) : null;
    if (m) {
      if (buf.join("\n").trim()) raw.push({ heading, content: buf.join("\n") });
      heading = m[2];
      buf = [];
    } else {
      buf.push(line);
    }
  }
  if (buf.join("\n").trim()) raw.push({ heading, content: buf.join("\n") });
  if (raw.length === 1 && raw[0].heading === "Introdução") raw[0].heading = fallbackTitle;
  return finishSections(raw);
}

/**
 * PDF (texto por página): linhas curtas com cara de título (numeradas "1.", "2.3 ",
 * ou TODAS MAIÚSCULAS) abrem seções; sem títulos, cada página vira uma seção.
 */
export function splitPdfSections(pages: string[], fallbackTitle: string): KnowledgeSectionDraft[] {
  const isHeading = (l: string) => {
    const t = l.trim();
    if (t.length < 4 || t.length > 90 || /[.:;,]$/.test(t)) return false;
    if (/^(\d+(\.\d+)*\.?|[IVX]+\.)\s+\S/.test(t) && t.split(" ").length <= 12) return true;
    const letters = t.replace(/[^A-Za-zÀ-ÿ]/g, "");
    return letters.length >= 4 && letters === letters.toUpperCase() && t.split(" ").length <= 10;
  };
  const raw: Array<{ heading: string; content: string }> = [];
  let heading = fallbackTitle;
  let buf: string[] = [];
  let headingsFound = 0;
  for (const page of pages) {
    for (const line of page.replace(/\r\n?/g, "\n").split("\n")) {
      if (isHeading(line)) {
        headingsFound++;
        if (buf.join("\n").trim()) raw.push({ heading, content: buf.join("\n") });
        heading = line.trim();
        buf = [];
      } else {
        buf.push(line);
      }
    }
    buf.push("");
  }
  if (buf.join("\n").trim()) raw.push({ heading, content: buf.join("\n") });
  if (headingsFound === 0) {
    return finishSections(pages.map((p, i) => ({ heading: `${fallbackTitle} — página ${i + 1}`, content: p })));
  }
  return finishSections(raw);
}

export type KnowledgeAnalysis = {
  words: number;
  characters: number;
  sections: number;
  personalData: PiiCounts;
  personalDataTotal: number;
  aiInstructions: string[];
  suggestedKeywords: string[];
  warnings: string[];
};

export function analyzeKnowledge(sections: KnowledgeSectionDraft[], extraWarnings: string[] = []): KnowledgeAnalysis {
  const all = sections.map((s) => `${s.heading}\n${s.content}`).join("\n\n");
  const { counts } = redactPersonalData(all);
  const personalDataTotal = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  const aiInstructions = findAiInstructions(all);
  const warnings = [...extraWarnings];
  if (personalDataTotal > 0) warnings.push(`Foram encontrados ${personalDataTotal} possível(is) dado(s) pessoal(is); serão mascarados na aprovação.`);
  if (aiInstructions.length > 0) warnings.push("O texto contém frases que tentam dar ordens a uma IA; revise antes de aprovar.");
  if (sections.length === 0) warnings.push("Nenhum trecho com texto aproveitável foi encontrado.");
  return {
    words: all.split(/\s+/).filter(Boolean).length,
    characters: all.length,
    sections: sections.length,
    personalData: counts,
    personalDataTotal,
    aiInstructions,
    suggestedKeywords: extractKeywords(all, 12),
    warnings,
  };
}

// ── Respostas de atendimento como conhecimento ───────────────────────────────

/** HTML de mensagem do chamado -> texto com quebras de linha preservadas. */
export function htmlToPlainText(html: string): string {
  return plainKnowledgeText(
    html
      .replace(/<\s*br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|h[1-6]|blockquote|pre)\s*>/gi, "\n")
      .replace(/<li[^>]*>/gi, "- ")
      .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&"),
  ).replace(/[ \t]+\n/g, "\n");
}

/** Monta o documento da base a partir do problema relatado e da resposta do atendente. */
export function buildInteractionKnowledge(args: { ticketId: number; title: string; description: string; answer: string }) {
  const title = `Chamado #${args.ticketId} — ${args.title}`.replace(/\s+/g, " ").trim().slice(0, 200);
  const problem = plainKnowledgeText(args.description).slice(0, 3000);
  const answer = args.answer.slice(0, KB_SECTION_MAX_CHARS);
  const content = `Situação relatada:\n${problem}\n\nResposta do atendimento:\n${answer}`;
  const heading = args.title.replace(/\s+/g, " ").trim().slice(0, 200) || title;
  return {
    title: title.length >= 3 ? title : "Resposta de atendimento",
    text: content,
    sections: [{ heading, content, keywords: extractKeywords(`${heading} ${heading} ${problem} ${answer}`, 8) }],
  };
}
