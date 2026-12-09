// Cliente do futuro servidor RAG. Contrato (versão v1):
//   GET  {base}/rag/v1/health   -> { status: "ok", version?: string }
//   POST {base}/rag/v1/suggest  -> { answer: string, confidence: number (0-1), sources?: [{ title, sectionId? }] }
//   POST {base}/rag/v1/feedback -> 204   (aceita / editada / descartada)
//   POST {base}/rag/v1/index    -> 202   (sincroniza modelos e seções aprovadas)
// Autenticação: "Authorization: Bearer $RAG_API_TOKEN" - o token fica só no ambiente do servidor.
// Todo texto enviado passa antes por redactPersonalData (LGPD).
import { redactPersonalData } from "./quick-replies";

export type RagSettings = {
  ragBaseUrl: string | null;
  ragTimeoutMs: number;
  minConfidence: number;
  ragEnabled: boolean;
};

export function validateRagBaseUrl(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  const s = String(raw ?? "").trim();
  if (!s) return { ok: true, value: null };
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return { ok: false, error: "Endereço inválido. Ex.: https://rag.interno.exemplo.com" };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, error: "Use http:// ou https://." };
  if (u.username || u.password) return { ok: false, error: "Não coloque usuário/senha no endereço; use a variável RAG_API_TOKEN no servidor." };
  if (u.search || u.hash) return { ok: false, error: "Informe só o endereço base, sem parâmetros." };
  return { ok: true, value: u.toString().replace(/\/+$/, "") };
}

function authHeaders(): Record<string, string> {
  const token = process.env.RAG_API_TOKEN?.trim();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function timedFetch(url: string, init: RequestInit, timeoutMs: number): Promise<{ res: Response; ms: number }> {
  const ctrl = new AbortController();
  const t0 = Date.now();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, redirect: "error" });
    return { res, ms: Date.now() - t0 };
  } finally {
    clearTimeout(timer);
  }
}

export type RagHealth = { ok: boolean; status: string; ms: number | null };

export async function checkRagHealth(settings: Pick<RagSettings, "ragBaseUrl" | "ragTimeoutMs">): Promise<RagHealth> {
  if (!settings.ragBaseUrl) return { ok: false, status: "NAO_CONFIGURADO", ms: null };
  try {
    const { res, ms } = await timedFetch(`${settings.ragBaseUrl}/rag/v1/health`, { headers: authHeaders() }, settings.ragTimeoutMs);
    if (res.status === 401 || res.status === 403) return { ok: false, status: "NAO_AUTORIZADO", ms };
    if (!res.ok) return { ok: false, status: `HTTP_${res.status}`, ms };
    const body = (await res.json().catch(() => null)) as { status?: unknown } | null;
    return body?.status === "ok" ? { ok: true, status: "OK", ms } : { ok: false, status: "RESPOSTA_INVALIDA", ms };
  } catch (err) {
    const aborted = err instanceof Error && err.name === "AbortError";
    return { ok: false, status: aborted ? "TEMPO_ESGOTADO" : "INACESSIVEL", ms: null };
  }
}

export type RagSuggestion = { answer: string; confidence: number; sources: Array<{ title: string; sectionId?: number }> };

/** Pede uma sugestão ao RAG. Qualquer falha devolve null - o atendente segue respondendo manualmente. */
export async function ragSuggest(
  settings: RagSettings,
  input: { ticketType: string; title: string; description: string; lastMessage?: string | null },
  timeoutMs: number,
): Promise<RagSuggestion | null> {
  if (!settings.ragEnabled || !settings.ragBaseUrl || timeoutMs < 100) return null;
  const body = {
    ticketType: input.ticketType,
    title: redactPersonalData(input.title).text,
    description: redactPersonalData(input.description).text.slice(0, 4000),
    lastMessage: input.lastMessage ? redactPersonalData(input.lastMessage).text.slice(0, 2000) : null,
    locale: "pt-BR",
  };
  try {
    const { res } = await timedFetch(
      `${settings.ragBaseUrl}/rag/v1/suggest`,
      { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: JSON.stringify(body) },
      timeoutMs,
    );
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as Partial<RagSuggestion> | null;
    if (!data || typeof data.answer !== "string" || !data.answer.trim()) return null;
    const confidence = Math.max(0, Math.min(1, Number(data.confidence) || 0));
    const sources = Array.isArray(data.sources)
      ? data.sources.filter((s) => s && typeof s.title === "string").slice(0, 5).map((s) => ({ title: String(s.title).slice(0, 200), sectionId: Number.isInteger(s.sectionId) ? s.sectionId : undefined }))
      : [];
    return { answer: data.answer.slice(0, 5000), confidence, sources };
  } catch {
    return null;
  }
}
