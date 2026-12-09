// Importação de documentos (.md e .pdf) para a base de conhecimento: verificação de segurança,
// extração do texto, divisão em seções e análise. Nada é aprovado aqui.
import { createHash } from "node:crypto";
import { validateAttachment, safeAttachmentName } from "./attachment-security";
import {
  analyzeKnowledge,
  splitMarkdownSections,
  splitPdfSections,
  type KnowledgeAnalysis,
  type KnowledgeSectionDraft,
} from "./quick-replies";

export const KB_MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
export const KB_MAX_PDF_PAGES = 300;
export const KB_ALLOWED_EXTENSIONS = [".md", ".markdown", ".pdf"];

export type KnowledgeImport = {
  sourceType: "MD" | "PDF";
  mimeType: string;
  safeName: string;
  sha256: string;
  pageCount: number | null;
  title: string;
  sections: KnowledgeSectionDraft[];
  analysis: KnowledgeAnalysis;
};

export function knowledgeExtension(filename: string): string {
  const m = /\.[A-Za-z0-9]+$/.exec(filename.trim());
  return m ? m[0].toLowerCase() : "";
}

function titleFromName(name: string): string {
  return name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200) || "Documento";
}

async function extractPdfPages(buffer: Buffer): Promise<string[]> {
  // unpdf traz uma versão do pdf.js própria para servidor (sem worker, empacotável pelo esbuild).
  const { extractText, getDocumentProxy } = await import("unpdf");
  // isEvalSupported: false - nunca gera código a partir de fontes do PDF (CVE-2024-4367).
  const options = { isEvalSupported: false, useSystemFonts: false, verbosity: 0 } as unknown as Parameters<typeof getDocumentProxy>[1];
  const pdf = (await getDocumentProxy(new Uint8Array(buffer), options)) as unknown as {
    numPages: number;
    destroy?: () => Promise<void>;
  };
  try {
    if (pdf.numPages > KB_MAX_PDF_PAGES) {
      throw new KnowledgeImportError(`PDF com ${pdf.numPages} páginas; o limite é ${KB_MAX_PDF_PAGES}.`);
    }
    const { text } = await extractText(pdf as unknown as Parameters<typeof extractText>[0], { mergePages: false });
    return Array.isArray(text) ? text : [String(text)];
  } finally {
    if (typeof pdf.destroy === "function") await pdf.destroy().catch(() => undefined);
  }
}

export class KnowledgeImportError extends Error {}

export async function parseKnowledgeFile(args: { filename: string; buffer: Buffer; title?: string | null }): Promise<KnowledgeImport> {
  const ext = knowledgeExtension(args.filename);
  if (!KB_ALLOWED_EXTENSIONS.includes(ext)) throw new KnowledgeImportError("Envie um arquivo .md ou .pdf.");
  if (args.buffer.length === 0) throw new KnowledgeImportError("Arquivo vazio.");
  if (args.buffer.length > KB_MAX_FILE_SIZE) throw new KnowledgeImportError("Arquivo muito grande (máx. 10 MB).");

  const sha256 = createHash("sha256").update(args.buffer).digest("hex");
  const safeName = safeAttachmentName(args.filename);
  const explicitTitle = (args.title ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (explicitTitle && explicitTitle.length < 3) throw new KnowledgeImportError("Informe um título com pelo menos 3 caracteres.");
  const derived = titleFromName(safeName);
  const title = explicitTitle || (derived.length >= 3 ? derived : "Documento importado");

  if (ext === ".pdf") {
    // Mesma verificação dos anexos: bloqueia JavaScript, ações de abrir programas, arquivos embutidos etc.
    const check = validateAttachment({ filename: "documento.pdf", buffer: args.buffer, maxSize: KB_MAX_FILE_SIZE });
    if (!check.ok) throw new KnowledgeImportError(check.error);
    let pages: string[];
    try {
      pages = await extractPdfPages(args.buffer);
    } catch (err) {
      if (err instanceof KnowledgeImportError) throw err;
      throw new KnowledgeImportError("Não foi possível ler o PDF (arquivo protegido por senha ou corrompido).");
    }
    const totalText = pages.join("").replace(/\s+/g, "");
    if (totalText.length < 40) {
      throw new KnowledgeImportError("O PDF não tem texto selecionável (parece digitalizado/imagem). Exporte com texto ou envie em .md.");
    }
    const sections = splitPdfSections(pages, title);
    return {
      sourceType: "PDF", mimeType: "application/pdf", safeName, sha256, pageCount: pages.length, title, sections,
      analysis: analyzeKnowledge(sections),
    };
  }

  // Markdown: precisa ser texto puro UTF-8 (sem binário, sem executável disfarçado).
  const check = validateAttachment({ filename: "documento.txt", buffer: args.buffer, maxSize: KB_MAX_FILE_SIZE });
  if (!check.ok) throw new KnowledgeImportError(check.error === "Tipo de arquivo não permitido" ? "Arquivo .md inválido." : check.error);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(args.buffer).replace(/^﻿/, "");
  } catch {
    text = new TextDecoder("latin1").decode(args.buffer);
  }
  const warnings: string[] = [];
  if (/<\s*(script|iframe|object|embed)\b|\bon[a-z]+\s*=|javascript:/i.test(text)) {
    warnings.push("O arquivo tinha HTML/scripts embutidos; foram removidos e o conteúdo fica apenas como texto.");
  }
  const sections = splitMarkdownSections(text, title);
  return {
    sourceType: "MD", mimeType: "text/markdown", safeName, sha256, pageCount: null, title, sections,
    analysis: analyzeKnowledge(sections, warnings),
  };
}
