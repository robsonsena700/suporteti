// Regras de anexo do lado do navegador (espelham lib/attachment-security.ts da API, que é
// quem decide de verdade: lá o conteúdo do arquivo é verificado e código embutido é recusado).

export const ATTACHMENT_MAX_FILE_SIZE = 8 * 1024 * 1024; // 8 MB por arquivo

const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".heic", ".heif"];
const DOCUMENT_EXTENSIONS = [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".txt", ".html", ".htm", ".prn", ".dbf", ".gdb", ".fdb"];
const MONTH_EXTENSIONS = [".jan", ".fev", ".mar", ".abr", ".mai", ".jun", ".jul", ".ago", ".set", ".out", ".nov", ".dez"];

export const ALLOWED_ATTACHMENT_EXTENSIONS: readonly string[] = [...IMAGE_EXTENSIONS, ...DOCUMENT_EXTENSIONS, ...MONTH_EXTENSIONS];

/** Valor do atributo accept: imagens por MIME (o celular só oferece galeria/câmera assim) + todas as extensões. */
export const ATTACHMENT_ACCEPT = [
  "image/jpeg", "image/png", "image/gif", "image/webp", "image/bmp", "image/heic", "image/heif",
  "application/pdf",
  ...ALLOWED_ATTACHMENT_EXTENSIONS,
  ...MONTH_EXTENSIONS.map((e) => e.toUpperCase()),
].join(",");

export const ATTACHMENT_TYPES_LABEL =
  "Imagens, PDF, Word, Excel (.xls/.xlsx), TXT, PRN, HTML, DBF, bancos Firebird/InterBase (.fdb/.gdb) e arquivos mensais (.JAN a .DEZ)";

export function attachmentExtension(name: string): string {
  const n = String(name ?? "").trim().toLowerCase();
  const i = n.lastIndexOf(".");
  return i >= 0 ? n.slice(i) : "";
}

export function isAllowedAttachmentName(name: string): boolean {
  return ALLOWED_ATTACHMENT_EXTENSIONS.includes(attachmentExtension(name));
}

export function isImageAttachment(file: { name: string; type?: string }): boolean {
  return (file.type ?? "").startsWith("image/") || IMAGE_EXTENSIONS.includes(attachmentExtension(file.name));
}

export type AttachmentCheck = { ok: true } | { ok: false; reason: "type" | "size" | "empty"; message: string };

export function checkAttachmentFile(file: { name: string; size: number }): AttachmentCheck {
  if (!isAllowedAttachmentName(file.name)) {
    return { ok: false, reason: "type", message: `"${file.name}": tipo de arquivo não permitido.` };
  }
  if (file.size <= 0) return { ok: false, reason: "empty", message: `"${file.name}": arquivo vazio.` };
  if (file.size > ATTACHMENT_MAX_FILE_SIZE) {
    return { ok: false, reason: "size", message: `"${file.name}": arquivo muito grande (máx. ${ATTACHMENT_MAX_FILE_SIZE / (1024 * 1024)} MB).` };
  }
  return { ok: true };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
