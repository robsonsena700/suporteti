// Respostas Rápidas e Base de Conhecimento: tipos, rótulos e chamadas à API.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, customFetch } from "@workspace/api-client-react/custom-fetch";

export const QR_STAFF_ROLES = ["ADMIN", "COORDINATOR", "ANALYST"];
export const QR_EDITOR_ROLES = ["ADMIN", "ANALYST"];

export type QrTicketType = "SOFTWARE" | "HARDWARE" | "GERAL";
export type QrContext = "PRIMEIRO_CONTATO" | "DIAGNOSTICO" | "AGUARDANDO_CLIENTE" | "SOLUCAO" | "ENCERRAMENTO";

export const QR_TYPE_LABEL: Record<QrTicketType, string> = { SOFTWARE: "Sistema", HARDWARE: "Equipamentos", GERAL: "Geral" };
export const QR_CONTEXT_LABEL: Record<QrContext, string> = {
  PRIMEIRO_CONTATO: "Primeiro contato",
  DIAGNOSTICO: "Diagnóstico",
  AGUARDANDO_CLIENTE: "Aguardando cliente",
  SOLUCAO: "Solução",
  ENCERRAMENTO: "Encerramento",
};
export const QR_SUGGESTED_SUBJECTS = ["Impressora", "Acesso e senha", "Faturamento SUS", "Rede e internet", "Prontuário", "Agendamento", "Atualização do sistema", "Equipamentos"];
export const QR_VARIABLES = [
  { key: "solicitante", label: "Primeiro nome de quem abriu", example: "Maria" },
  { key: "chamado_id", label: "Número do chamado", example: "1797" },
  { key: "unidade", label: "Estabelecimento", example: "UBS Centro" },
  { key: "responsavel", label: "Seu primeiro nome", example: "Robson" },
  { key: "municipio", label: "Município/UF", example: "Fortaleza/CE" },
] as const;

export type QuickReplyTemplate = {
  id: number;
  title: string;
  ticketType: QrTicketType;
  subject: string;
  context: QrContext;
  keywords: string[];
  body: string;
  active: boolean;
  sourceSectionId: number | null;
  createdAt: string;
  updatedAt: string;
  createdByName: string | null;
  updatedByName: string | null;
  stats: { shown30d: number; inserted30d: number; sent30d: number; feedbackUp30d: number; feedbackDown30d: number; acceptRate: number | null };
};
export type TemplateDraft = Pick<QuickReplyTemplate, "title" | "ticketType" | "subject" | "context" | "keywords" | "body" | "active" | "sourceSectionId"> & { id?: number };

export type KnowledgeHit = { sectionId: number; heading: string; excerpt: string; documentId: number; documentTitle: string };

export type TicketSuggestions = {
  suggestions: Array<{ templateId: number; title: string; subject: string; context: QrContext; confidence: number; matched: string[]; body: string }>;
  fallback: boolean;
  bestConfidence: number;
  minConfidence: number;
  latencyMs: number;
  knowledge: KnowledgeHit[];
  rag: { configured: boolean; enabled: boolean; status: string | null; suggestion: { answer: string; confidence: number; sources: Array<{ title: string }> } | null };
};

export type KnowledgeStatus = "PENDENTE" | "APROVADO" | "REJEITADO";
export type KnowledgeAnalysis = {
  words: number; characters: number; sections: number;
  personalData: Partial<Record<"cpf" | "cns" | "email" | "telefone" | "cnpj", number>>;
  personalDataTotal: number; aiInstructions: string[]; suggestedKeywords: string[]; warnings: string[];
};
export type KnowledgeDocument = {
  id: number; title: string; filename: string; sourceType: KnowledgeSourceType; sizeBytes: number; pageCount: number | null;
  sourceTicketId: number | null;
  analysis: KnowledgeAnalysis; status: KnowledgeStatus; uploadedById: number | null; uploadedByName: string | null;
  reviewedByName: string | null; reviewedAt: string | null; reviewNote: string | null; createdAt: string; sectionCount: number;
  canApprove: boolean; canEdit: boolean; canDelete: boolean;
};
export type KnowledgeSection = { id: number; position: number; heading: string; content: string; keywords: string[]; templateCount: number };
export type KnowledgeDocumentDetail = KnowledgeDocument & { sections: KnowledgeSection[] };

export type KnowledgeSourceType = "MD" | "PDF" | "INTERACAO";
export const KB_SOURCE_LABEL: Record<KnowledgeSourceType, string> = { MD: "Markdown", PDF: "PDF", INTERACAO: "Interação" };
export const KB_STATUS_LABEL: Record<KnowledgeStatus, string> = { PENDENTE: "Pendente", APROVADO: "Aprovado", REJEITADO: "Rejeitado" };
export const KB_ACCEPT = ".md,.markdown,.pdf,text/markdown,application/pdf";
export const KB_MAX_FILE_SIZE = 10 * 1024 * 1024;

export type QuickReplySettings = {
  ragBaseUrl: string | null; ragTimeoutMs: number; minConfidence: number; ragEnabled: boolean;
  lastHealthStatus: string | null; lastHealthMs: number | null; lastHealthAt: string | null; updatedAt: string | null; tokenConfigured: boolean;
};
export const RAG_STATUS_LABEL: Record<string, string> = {
  OK: "Conectado", NAO_CONFIGURADO: "Não configurado", NAO_AUTORIZADO: "Token recusado", TEMPO_ESGOTADO: "Tempo esgotado",
  INACESSIVEL: "Inacessível", RESPOSTA_INVALIDA: "Resposta inválida",
};

export type QuickReplyMetrics = {
  days: number;
  latency: { p95Ms: number | null; avgMs: number | null; samples: number; overBudget: number; targetMs: number; daily: Array<{ day: string; p95Ms: number; samples: number }> };
  precision: { shown: number; inserted: number; rate: number | null };
  templateUsage: { staffMessages: number; messagesWithTemplate: number; rate: number | null };
  feedback: { up: number; down: number };
  fallbackCount: number;
  csat: { average: number | null; count: number };
  topTemplates: Array<{ id: number; title: string; inserted: number }>;
  fallbackQueue: Array<{ ticketId: number; title: string; status: string; bestConfidence: number; at: string }>;
  knowledge: { pending: number; approved: number; sections: number; activeTemplates: number };
  rag: { configured: boolean; enabled: boolean; status: string | null; tokenConfigured: boolean };
};

export function qrErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    const detail = (err.data as { error?: unknown } | null)?.error;
    if (typeof detail === "string" && detail.trim()) return detail;
  }
  if (err instanceof Error && err.name === "UploadError" && err.message) return err.message;
  return fallback;
}

const json = (method: string, body?: unknown) => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const qrKeys = {
  templates: ["quick-replies", "templates"] as const,
  suggestions: (ticketId: number) => ["quick-replies", "suggestions", ticketId] as const,
  docs: (status: string) => ["knowledge", "documents", status] as const,
  doc: (id: number) => ["knowledge", "document", id] as const,
  metrics: (days: number) => ["quick-replies", "metrics", days] as const,
  settings: ["quick-replies", "settings"] as const,
};

export function useQuickReplyTemplates(enabled = true) {
  return useQuery({
    queryKey: qrKeys.templates,
    queryFn: ({ signal }) => customFetch<QuickReplyTemplate[]>("/api/quick-replies/templates", { signal }),
    enabled,
    staleTime: 60_000,
  });
}

export function useSaveTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (d: TemplateDraft) =>
      d.id
        ? customFetch<{ id: number }>(`/api/quick-replies/templates/${d.id}`, json("PUT", d))
        : customFetch<{ id: number }>("/api/quick-replies/templates", json("POST", d)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["quick-replies"] }),
  });
}

export function useDeleteTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => customFetch<void>(`/api/quick-replies/templates/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["quick-replies"] }),
  });
}

export function useTicketSuggestions(ticketId: number, enabled: boolean) {
  return useQuery({
    queryKey: qrKeys.suggestions(ticketId),
    queryFn: ({ signal }) => customFetch<TicketSuggestions>(`/api/tickets/${ticketId}/quick-replies/suggestions`, { signal }),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** Telemetria: nunca atrapalha o atendimento se falhar. */
export function sendQuickReplyEvent(args: { ticketId: number; event: "INSERTED" | "SENT" | "FEEDBACK_UP" | "FEEDBACK_DOWN"; templateIds?: number[]; sectionId?: number }) {
  void customFetch("/api/quick-replies/events", json("POST", args)).catch(() => undefined);
}

export function searchKnowledge(q: string, signal?: AbortSignal) {
  return customFetch<KnowledgeHit[]>(`/api/quick-replies/knowledge-search?q=${encodeURIComponent(q)}`, { signal });
}

/** "Enviar para revisão": a resposta do atendente vira documento PENDENTE na base de conhecimento. */
export function submitMessageForReview(messageId: number) {
  return customFetch<KnowledgeDocument>("/api/knowledge/from-message", json("POST", { messageId }));
}

export function getKnowledgeSection(id: number) {
  return customFetch<{ sectionId: number; heading: string; content: string; documentTitle: string }>(`/api/quick-replies/knowledge-sections/${id}`);
}

export function useKnowledgeDocuments(status: string) {
  return useQuery({
    queryKey: qrKeys.docs(status),
    queryFn: ({ signal }) => customFetch<KnowledgeDocument[]>(`/api/knowledge/documents${status ? `?status=${status}` : ""}`, { signal }),
  });
}

export function useKnowledgeDocument(id: number | null) {
  return useQuery({
    queryKey: qrKeys.doc(id ?? 0),
    queryFn: ({ signal }) => customFetch<KnowledgeDocumentDetail>(`/api/knowledge/documents/${id}`, { signal }),
    enabled: Boolean(id),
  });
}

export function useKnowledgeAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a:
      | { kind: "approve"; id: number; maskPersonalData: boolean; note?: string }
      | { kind: "reject"; id: number; note: string }
      | { kind: "delete"; id: number }
      | { kind: "saveSection"; id: number; sectionId: number; heading: string; content: string; keywords: string[] }
      | { kind: "deleteSection"; id: number; sectionId: number }): Promise<unknown> => {
      switch (a.kind) {
        case "approve": return customFetch<KnowledgeDocument & { maskedPersonalData: number }>(`/api/knowledge/documents/${a.id}/approve`, json("POST", { maskPersonalData: a.maskPersonalData, note: a.note }));
        case "reject": return customFetch<KnowledgeDocument>(`/api/knowledge/documents/${a.id}/reject`, json("POST", { note: a.note }));
        case "delete": return customFetch<void>(`/api/knowledge/documents/${a.id}`, { method: "DELETE" });
        case "saveSection": return customFetch<{ id: number }>(`/api/knowledge/documents/${a.id}/sections/${a.sectionId}`, json("PUT", { heading: a.heading, content: a.content, keywords: a.keywords }));
        case "deleteSection": return customFetch<void>(`/api/knowledge/documents/${a.id}/sections/${a.sectionId}`, { method: "DELETE" });
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["knowledge"] });
      qc.invalidateQueries({ queryKey: ["quick-replies"] });
    },
  });
}

export function useQuickReplyMetrics(days: number) {
  return useQuery({
    queryKey: qrKeys.metrics(days),
    queryFn: ({ signal }) => customFetch<QuickReplyMetrics>(`/api/quick-replies/metrics?days=${days}`, { signal }),
    staleTime: 60_000,
  });
}

export function useQuickReplySettings() {
  return useQuery({
    queryKey: qrKeys.settings,
    queryFn: ({ signal }) => customFetch<QuickReplySettings>("/api/quick-replies/settings", { signal }),
  });
}

export function useSaveQuickReplySettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (s: Pick<QuickReplySettings, "ragBaseUrl" | "ragTimeoutMs" | "minConfidence" | "ragEnabled">) =>
      customFetch<QuickReplySettings>("/api/quick-replies/settings", json("PUT", s)),
    onSuccess: (data) => {
      qc.setQueryData(qrKeys.settings, data);
      qc.invalidateQueries({ queryKey: ["quick-replies", "metrics"] });
    },
  });
}

export function useTestRagConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => customFetch<{ ok: boolean; status: string; ms: number | null; settings: QuickReplySettings }>("/api/quick-replies/settings/test", { method: "POST" }),
    onSuccess: (data) => qc.setQueryData(qrKeys.settings, data.settings),
  });
}

/** Preenche variáveis com dados de exemplo (pré-visualização no editor). */
export function fillExample(body: string): string {
  const ex = Object.fromEntries(QR_VARIABLES.map((v) => [v.key, v.example]));
  return body.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (m, k: string) => ex[k.toLowerCase()] ?? m);
}

/** Correspondência local, só para o botão "Testar correspondência" do editor (mesma regra do servidor). */
export function previewMatch(text: string, keywords: string[]): { confidence: number; matched: string[] } | null {
  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim()
    .split(" ").map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w)).join(" ");
  const hay = ` ${norm(text)} `;
  const kws = [...new Set(keywords.map(norm).filter(Boolean))];
  const matched = kws.filter((k) => hay.includes(` ${k} `));
  if (!kws.length || !matched.length) return null;
  const coverage = Math.min(1, matched.length / Math.min(kws.length, 4));
  return { confidence: Math.round(Math.min(0.99, coverage * 0.8 + 0.1) * 100), matched };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
