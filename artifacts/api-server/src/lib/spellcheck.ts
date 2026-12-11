// Corretor ortográfico/gramatical pt-BR via LanguageTool instalado no NOSSO servidor
// (variável LANGUAGETOOL_URL, ex.: http://127.0.0.1:8081). O texto nunca sai da nossa
// infraestrutura e não é gravado nem registrado em log.

export const SPELLCHECK_MAX_CHARS = 8000;
export const SPELLCHECK_TIMEOUT_MS = 4000;

export type SpellIssue = {
  offset: number;
  length: number;
  message: string;
  shortMessage: string;
  replacements: string[];
  ruleId: string;
  category: string;
  type: "ortografia" | "gramatica" | "estilo" | "pontuacao";
};

export function languageToolUrl(): string | null {
  const raw = process.env.LANGUAGETOOL_URL?.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

type LtMatch = {
  message?: string;
  shortMessage?: string;
  offset?: number;
  length?: number;
  replacements?: Array<{ value?: string }>;
  rule?: { id?: string; issueType?: string; category?: { id?: string; name?: string } };
};

export function classifyIssue(m: LtMatch): SpellIssue["type"] {
  const issue = m.rule?.issueType ?? "";
  const cat = m.rule?.category?.id ?? "";
  if (issue === "misspelling" || cat === "TYPOS") return "ortografia";
  if (cat === "PUNCTUATION" || issue === "typographical") return "pontuacao";
  if (issue === "style" || cat === "STYLE" || cat === "REDUNDANCY" || cat === "COLLOQUIALISMS") return "estilo";
  return "gramatica";
}

/** Converte a resposta do LanguageTool, descartando sugestões inválidas e sobreposições. */
export function normalizeMatches(textLength: number, matches: LtMatch[]): SpellIssue[] {
  const out: SpellIssue[] = [];
  let lastEnd = -1;
  for (const m of [...matches].sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0))) {
    const offset = Number(m.offset);
    const length = Number(m.length);
    if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length <= 0 || offset + length > textLength) continue;
    if (offset < lastEnd) continue;
    lastEnd = offset + length;
    out.push({
      offset,
      length,
      message: String(m.message ?? "").slice(0, 300),
      shortMessage: String(m.shortMessage ?? "").slice(0, 120),
      replacements: (m.replacements ?? []).map((r) => String(r.value ?? "")).filter((v) => v.length > 0 && v.length <= 100).slice(0, 5),
      ruleId: String(m.rule?.id ?? "").slice(0, 80),
      category: String(m.rule?.category?.name ?? "").slice(0, 80),
      type: classifyIssue(m),
    });
  }
  return out.slice(0, 100);
}

export class SpellcheckUnavailableError extends Error {}

export async function checkText(text: string): Promise<SpellIssue[]> {
  const base = languageToolUrl();
  if (!base) throw new SpellcheckUnavailableError("Corretor não configurado.");
  const body = new URLSearchParams({ text, language: "pt-BR", motherTongue: "pt-BR", level: "default" });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SPELLCHECK_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/v2/check`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body,
      signal: ctrl.signal,
      redirect: "error",
    });
    if (!res.ok) throw new SpellcheckUnavailableError(`Corretor respondeu HTTP ${res.status}.`);
    const data = (await res.json()) as { matches?: LtMatch[] };
    return normalizeMatches(text.length, Array.isArray(data.matches) ? data.matches : []);
  } catch (err) {
    if (err instanceof SpellcheckUnavailableError) throw err;
    throw new SpellcheckUnavailableError(err instanceof Error && err.name === "AbortError" ? "Corretor demorou para responder." : "Corretor indisponível.");
  } finally {
    clearTimeout(timer);
  }
}
