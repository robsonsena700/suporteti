// PROTÓTIPO — Respostas Rápidas. Dados de exemplo apenas para validar o layout.
// Nada aqui é gravado no banco nem enviado ao servidor.

export type QuickReplyType = "SOFTWARE" | "HARDWARE" | "GERAL";
export type QuickReplyContext = "PRIMEIRO_CONTATO" | "DIAGNOSTICO" | "AGUARDANDO_CLIENTE" | "SOLUCAO" | "ENCERRAMENTO";

export type QuickReplyTemplate = {
  id: number;
  title: string;
  type: QuickReplyType;
  subject: string;
  context: QuickReplyContext;
  keywords: string[];
  body: string;
  active: boolean;
  uses30d: number;
  acceptRate: number; // 0..1 (aceitas ÷ exibidas)
  updatedBy: string;
  updatedAt: string;
};

export const TYPE_LABEL: Record<QuickReplyType, string> = {
  SOFTWARE: "Sistema",
  HARDWARE: "Equipamentos",
  GERAL: "Geral",
};

export const CONTEXT_LABEL: Record<QuickReplyContext, string> = {
  PRIMEIRO_CONTATO: "Primeiro contato",
  DIAGNOSTICO: "Diagnóstico",
  AGUARDANDO_CLIENTE: "Aguardando cliente",
  SOLUCAO: "Solução",
  ENCERRAMENTO: "Encerramento",
};

export const SUBJECTS = ["Impressora", "Acesso e senha", "Faturamento SUS", "Rede e internet", "Prontuário", "Agendamento", "Atualização do sistema"];

export const VARIABLES = [
  { key: "solicitante", label: "Nome de quem abriu", example: "Maria Souza" },
  { key: "chamado_id", label: "Número do chamado", example: "1797" },
  { key: "unidade", label: "Estabelecimento", example: "UBS Centro" },
  { key: "responsavel", label: "Seu nome", example: "Robson" },
  { key: "municipio", label: "Município/UF", example: "Fortaleza/CE" },
] as const;

export const TEMPLATES: QuickReplyTemplate[] = [
  {
    id: 1, title: "Impressora de etiquetas — reinstalar driver", type: "HARDWARE", subject: "Impressora", context: "SOLUCAO",
    keywords: ["impressora", "etiqueta", "imprime", "imprimir", "zebra", "argox", "spooler", "driver"],
    body: "Olá, {{solicitante}}! Identificamos que a impressora de etiquetas da {{unidade}} perdeu o driver após a última atualização do Windows. Siga os passos:\n1. Desligue e ligue a impressora;\n2. Em Painel de Controle > Impressoras, remova a impressora de etiquetas;\n3. Reinstale pelo instalador disponível em \\\\servidor\\drivers.\nSe não resolver, responda este chamado (#{{chamado_id}}) que agendamos acesso remoto.",
    active: true, uses30d: 41, acceptRate: 0.88, updatedBy: "Robson Sena", updatedAt: "2026-12-02",
  },
  {
    id: 2, title: "Fila de impressão travada (spooler)", type: "HARDWARE", subject: "Impressora", context: "DIAGNOSTICO",
    keywords: ["impressora", "fila", "travada", "spooler", "nao imprime", "documento preso"],
    body: "{{solicitante}}, vamos limpar a fila de impressão: abra o Executar (Win+R), digite services.msc, reinicie o serviço \"Spooler de impressão\" e tente imprimir novamente. Nos avise o resultado por aqui.",
    active: true, uses30d: 27, acceptRate: 0.74, updatedBy: "Ana Lima", updatedAt: "2026-11-28",
  },
  {
    id: 3, title: "Solicitar foto da mensagem de erro", type: "GERAL", subject: "Atualização do sistema", context: "AGUARDANDO_CLIENTE",
    keywords: ["erro", "mensagem", "tela", "aparece", "falha"],
    body: "Olá, {{solicitante}}. Para agilizarmos, envie por aqui uma foto ou captura da tela com a mensagem de erro completa e o horário aproximado em que ocorreu.",
    active: true, uses30d: 63, acceptRate: 0.69, updatedBy: "Robson Sena", updatedAt: "2026-11-30",
  },
  {
    id: 4, title: "Redefinição de senha do sistema", type: "SOFTWARE", subject: "Acesso e senha", context: "SOLUCAO",
    keywords: ["senha", "acesso", "login", "bloqueado", "esqueci", "entrar"],
    body: "{{solicitante}}, sua senha foi redefinida. Use a opção \"Esqueci minha senha\" na tela de login para cadastrar uma nova. Por segurança, nunca compartilhe sua senha com outras pessoas.",
    active: true, uses30d: 55, acceptRate: 0.91, updatedBy: "Ana Lima", updatedAt: "2026-11-25",
  },
  {
    id: 5, title: "BPA — competência fechada", type: "SOFTWARE", subject: "Faturamento SUS", context: "DIAGNOSTICO",
    keywords: ["bpa", "competencia", "faturamento", "producao", "exportar", "sia"],
    body: "{{solicitante}}, a competência atual já foi fechada para envio. Os atendimentos devem ser lançados na próxima competência. Se precisar reabrir, a coordenação da {{unidade}} deve solicitar por este chamado.",
    active: true, uses30d: 18, acceptRate: 0.81, updatedBy: "Robson Sena", updatedAt: "2026-11-20",
  },
  {
    id: 6, title: "Encerramento — confirmação de solução", type: "GERAL", subject: "Atualização do sistema", context: "ENCERRAMENTO",
    keywords: ["resolvido", "funcionou", "obrigado", "ok", "normalizou"],
    body: "Que bom que deu certo, {{solicitante}}! Vamos marcar o chamado #{{chamado_id}} como resolvido. Você receberá um convite para avaliar o atendimento.",
    active: true, uses30d: 72, acceptRate: 0.95, updatedBy: "Robson Sena", updatedAt: "2026-12-01",
  },
  {
    id: 7, title: "Sem internet na unidade", type: "HARDWARE", subject: "Rede e internet", context: "PRIMEIRO_CONTATO",
    keywords: ["internet", "rede", "sem conexao", "caiu", "wifi", "lento"],
    body: "{{solicitante}}, recebemos o chamado sobre a conexão na {{unidade}}. Verifique se as luzes do roteador estão acesas e se outros computadores também estão sem acesso. Já estamos verificando com o provedor.",
    active: false, uses30d: 4, acceptRate: 0.5, updatedBy: "Ana Lima", updatedAt: "2026-10-14",
  },
];

/** Substitui {{variavel}} pelos dados do chamado. Variáveis desconhecidas ficam visíveis para o atendente revisar. */
export function fillTemplate(body: string, vars: Record<string, string>): string {
  return body.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (m, k: string) => vars[k.toLowerCase()] ?? m);
}

function normalize(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

export type Suggestion = { template: QuickReplyTemplate; confidence: number; matched: string[] };

/**
 * Correspondência de intenção do protótipo: palavras-chave do modelo encontradas no texto
 * do chamado, ponderadas pelo histórico de aceitação. Na versão final este ranking vem da API
 * (e, quando a confiança for baixa, do servidor RAG).
 */
export function rankSuggestions(text: string, templates: QuickReplyTemplate[], ticketType: QuickReplyType): Suggestion[] {
  const t = normalize(text);
  return templates
    .filter((tpl) => tpl.active && (tpl.type === ticketType || tpl.type === "GERAL"))
    .map((tpl) => {
      const matched = tpl.keywords.filter((k) => t.includes(normalize(k)));
      const coverage = matched.length / Math.min(tpl.keywords.length, 4);
      const confidence = Math.min(0.99, coverage * 0.8 + tpl.acceptRate * 0.2);
      return { template: tpl, confidence, matched };
    })
    .filter((s) => s.matched.length > 0)
    .sort((a, b) => b.confidence - a.confidence);
}

export const CONFIDENCE_HIGH = 0.85;
export const CONFIDENCE_MIN = 0.6; // abaixo disso: fallback para RAG (quando configurado) ou atendimento humano
