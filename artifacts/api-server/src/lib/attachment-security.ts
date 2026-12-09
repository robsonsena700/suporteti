// Validação de segurança dos anexos de chamados (abertura, seção de anexos e mensagens).
//
// Cada extensão permitida tem uma verificação de CONTEÚDO (não basta o nome ou o Content-Type
// enviado pelo navegador, ambos falsificáveis) e uma checagem de código embutido:
// - imagens: assinatura binária + recusa de "poliglotas" (script/PHP escondido na imagem);
// - PDF: recusa JavaScript, ações de lançamento (/Launch), arquivos embutidos e RichMedia;
// - DOCX/XLSX (ZIP): lê o índice do ZIP e recusa macros (vbaProject), ActiveX, objetos OLE
//   embutidos e ZIP bomb (tamanho descompactado/quantidade de itens);
// - DOC/XLS (OLE): recusa macros VBA e pacotes OLE embutidos;
// - HTML/HTM: recusa scripts, handlers on*, javascript:/vbscript:, iframe/object/embed,
//   redirecionamento por meta e afins (também com entidades HTML disfarçando o texto);
// - texto (TXT, PRN e arquivos mensais .JAN-.DEZ): texto puro, sem bytes binários nem cabeçalho
//   de executável;
// - DBF: cabeçalho dBase válido; GDB/FDB: página de cabeçalho Firebird/InterBase válida.
// Além disso, nenhum arquivo pode começar como executável (MZ/ELF/Mach-O) nem como script (#!).
// O download dos tipos que não são imagem/PDF é sempre forçado como arquivo (nunca exibido
// no navegador), o que protege mesmo que algo passe por esta verificação.

import { sniffMimeType } from "./file-sniff";

export type AttachmentKind = "IMAGE" | "FILE";

type Rule = {
  mimeType: string;
  kind: AttachmentKind;
  label: string;
  check: (buf: Buffer) => string | null; // devolve o motivo da recusa ou null
};

const MONTH_EXTENSIONS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"] as const;

export const ATTACHMENT_MAX_FILE_SIZE = 8 * 1024 * 1024;

// ── utilitários ──────────────────────────────────────────────────────────────

function startsWith(buf: Buffer, bytes: number[], offset = 0): boolean {
  if (buf.length < offset + bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) if (buf[offset + i] !== bytes[i]) return false;
  return true;
}

function latin1(buf: Buffer, start = 0, end = buf.length): string {
  return buf.subarray(start, Math.min(end, buf.length)).toString("latin1");
}

function looksExecutable(buf: Buffer): boolean {
  return startsWith(buf, [0x4d, 0x5a]) // MZ (Windows .exe/.dll)
    || startsWith(buf, [0x7f, 0x45, 0x4c, 0x46]) // ELF
    || startsWith(buf, [0xcf, 0xfa, 0xed, 0xfe]) || startsWith(buf, [0xfe, 0xed, 0xfa, 0xcf]) // Mach-O
    || startsWith(buf, [0xca, 0xfe, 0xba, 0xbe]) // Mach-O fat / Java class
    || startsWith(buf, [0x23, 0x21]); // "#!" script
}

/** Texto puro: sem NUL e sem caracteres de controle fora de \t \n \r \f e EOF (0x1A) do DOS. */
function plainTextProblem(buf: Buffer): string | null {
  if (buf.length === 0) return "Arquivo vazio";
  let control = 0;
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b === 0x00) return "Arquivo de texto com conteúdo binário";
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x0c && b !== 0x1a) control++;
  }
  if (control > Math.max(8, buf.length * 0.001)) return "Arquivo de texto com conteúdo binário";
  return null;
}

/** Desfaz entidades numéricas/nomeadas comuns e remove espaços/controles usados para disfarçar código. */
function normalizeForScan(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);?/gi, (_m, h) => String.fromCharCode(parseInt(h, 16) || 32))
    .replace(/&#(\d+);?/g, (_m, d) => String.fromCharCode(Number(d) || 32))
    .replace(/&colon;/gi, ":")
    .replace(/&tab;|&newline;/gi, "")
    .toLowerCase();
}

const HTML_DANGEROUS: Array<[RegExp, string]> = [
  [/<\s*script\b/, "script"],
  [/javascript\s*:/, "link javascript:"],
  [/vbscript\s*:/, "link vbscript:"],
  [/<[^>]*\son[a-z]+\s*=/, "evento on* (ex.: onclick, onload)"],
  [/<\s*(iframe|frame|frameset|object|embed|applet)\b/, "conteúdo embutido (iframe/object/embed)"],
  [/<\s*meta[^>]+http-equiv\s*=\s*["']?\s*refresh/, "redirecionamento automático"],
  [/<\s*base\b/, "tag base"],
  [/srcdoc\s*=/, "srcdoc"],
  [/data\s*:\s*text\/html/, "data:text/html"],
  [/<\s*link[^>]+rel\s*=\s*["']?\s*import/, "importação de HTML"],
  [/<\s*form\b[^>]*\baction\s*=/, "formulário com envio de dados"],
  [/expression\s*\(/, "expression() em CSS"],
  [/@import\s+url\s*\(\s*["']?\s*javascript/, "CSS com javascript"],
];

function htmlProblem(buf: Buffer): string | null {
  const text = plainTextProblem(buf);
  if (text) return text;
  const raw = buf.toString("utf8");
  const norm = normalizeForScan(raw.replace(/[\u0000-\u0008\u000b\u000e-\u001f]/g, ""));
  const squashed = norm.replace(/\s+/g, " ");
  for (const [re, label] of HTML_DANGEROUS) {
    if (re.test(norm) || re.test(squashed)) return `HTML com código ativo não permitido (${label})`;
  }
  // Navegadores ignoram tab/quebra de linha dentro do esquema ("java\tscript:"): testa sem espaços.
  const compact = norm.replace(/\s+/g, "");
  for (const [re, label] of [[/javascript:/, "link javascript:"], [/vbscript:/, "link vbscript:"], [/data:text\/html/, "data:text/html"]] as Array<[RegExp, string]>) {
    if (re.test(compact)) return `HTML com código ativo não permitido (${label})`;
  }
  return null;
}

/** Imagens "poliglotas": script/PHP colado dentro de uma imagem válida. */
function imagePolyglotProblem(buf: Buffer): string | null {
  const head = latin1(buf, 0, 512 * 1024).toLowerCase();
  const tail = buf.length > 512 * 1024 ? latin1(buf, buf.length - 512 * 1024).toLowerCase() : "";
  for (const t of [head, tail]) {
    if (t.includes("<?php") || t.includes("<script") || t.includes("<%@") || t.includes("<html")) {
      return "Imagem com código embutido";
    }
  }
  return null;
}

function pdfProblem(buf: Buffer): string | null {
  const text = latin1(buf);
  const checks: Array<[RegExp, string]> = [
    [/\/JavaScript\b/, "JavaScript"],
    [/\/JS[\s(<\/\[]/, "JavaScript"],
    [/\/Launch\b/, "ação de executar programa (/Launch)"],
    [/\/EmbeddedFiles?\b/, "arquivo embutido"],
    [/\/RichMedia\b/, "mídia interativa (RichMedia)"],
    [/\/SubmitForm\b/, "envio automático de formulário"],
    [/\/ImportData\b/, "importação de dados"],
  ];
  for (const [re, label] of checks) if (re.test(text)) return `PDF com conteúdo ativo não permitido (${label})`;
  return null;
}

// ── ZIP (DOCX/XLSX): leitura do diretório central, sem descompactar ─────────────

type ZipEntry = { name: string; compressedSize: number; uncompressedSize: number };

export function listZipEntries(buf: Buffer): ZipEntry[] | null {
  // EOCD: assinatura 0x06054b50 nos últimos 65 KB (22 bytes + comentário).
  const min = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (cdOffset + cdSize > buf.length) return null;
  const entries: ZipEntry[] = [];
  let p = cdOffset;
  for (let n = 0; n < total; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) return null;
    const compressedSize = buf.readUInt32LE(p + 20);
    const uncompressedSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    entries.push({ name, compressedSize, uncompressedSize });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

const OOXML_MAX_ENTRIES = 5_000;
const OOXML_MAX_UNCOMPRESSED = 200 * 1024 * 1024;

function ooxmlProblem(buf: Buffer, part: "word/" | "xl/"): string | null {
  if (!startsWith(buf, [0x50, 0x4b, 0x03, 0x04])) return "Assinatura do arquivo não corresponde ao tipo";
  const entries = listZipEntries(buf);
  if (!entries) return "Arquivo inválido ou corrompido";
  if (entries.length > OOXML_MAX_ENTRIES) return "Arquivo com estrutura suspeita (itens demais)";
  let total = 0;
  for (const e of entries) {
    total += e.uncompressedSize;
    if (e.compressedSize > 0 && e.uncompressedSize / e.compressedSize > 200 && e.uncompressedSize > 10 * 1024 * 1024) {
      return "Arquivo com compressão suspeita (possível ZIP bomb)";
    }
  }
  if (total > OOXML_MAX_UNCOMPRESSED) return "Arquivo com compressão suspeita (possível ZIP bomb)";
  const names = entries.map((e) => e.name.toLowerCase());
  if (!names.includes("[content_types].xml") || !names.some((n) => n.startsWith(part))) {
    return "Arquivo inválido ou corrompido";
  }
  for (const n of names) {
    if (n.includes("vbaproject") || n.includes("vbadata")) return "Documento com macros não é permitido (salve sem macros)";
    if (n.includes("activex")) return "Documento com controles ActiveX não é permitido";
    if (/\/embeddings\//.test(n) && /(oleobject|\.bin$|\.exe$|\.dll$|\.js$|\.vbs$|\.bat$|\.cmd$|\.ps1$|\.scr$)/.test(n)) {
      return "Documento com objeto/programa embutido não é permitido";
    }
    if (n.includes("..") || n.startsWith("/")) return "Arquivo com caminho interno suspeito";
  }
  return null;
}

// ── OLE (DOC/XLS legados) ─────────────────────────────────────────────────────

function utf16(text: string): Buffer {
  return Buffer.from(text, "utf16le");
}

function oleProblem(buf: Buffer): string | null {
  if (!startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return "Assinatura do arquivo não corresponde ao tipo";
  if (buf.includes(utf16("_VBA_PROJECT")) || buf.includes(utf16("Macros\u0000")) && buf.includes(utf16("VBA"))) {
    return "Documento com macros não é permitido (salve sem macros)";
  }
  if (buf.includes(utf16("\u0001Ole10Native")) || buf.includes(utf16("Ole10Native"))) {
    return "Documento com objeto/programa embutido não é permitido";
  }
  return null;
}

// ── DBF (dBase/Clipper/FoxPro) ────────────────────────────────────────────────

const DBF_VERSIONS = new Set([0x02, 0x03, 0x04, 0x05, 0x30, 0x31, 0x32, 0x43, 0x63, 0x7b, 0x83, 0x8b, 0x8e, 0xcb, 0xf5, 0xfb]);

function dbfProblem(buf: Buffer): string | null {
  if (buf.length < 33) return "Arquivo DBF inválido ou corrompido";
  if (!DBF_VERSIONS.has(buf[0])) return "Arquivo DBF inválido ou corrompido";
  const month = buf[2];
  const day = buf[3];
  if (month < 1 || month > 12 || day < 1 || day > 31) return "Arquivo DBF inválido ou corrompido";
  const headerLen = buf.readUInt16LE(8);
  const recordLen = buf.readUInt16LE(10);
  if (headerLen < 33 || headerLen > buf.length || recordLen < 1) return "Arquivo DBF inválido ou corrompido";
  // Descritores de campos de 32 bytes terminando em 0x0D.
  if (!buf.subarray(32, headerLen).includes(0x0d)) return "Arquivo DBF inválido ou corrompido";
  return null;
}

// ── GDB/FDB (InterBase/Firebird) ──────────────────────────────────────────────

const FB_PAGE_SIZES = new Set([1024, 2048, 4096, 8192, 16384, 32768]);

function firebirdProblem(buf: Buffer): string | null {
  // Página 0 = header page: tipo 1; tamanho da página em 16..17; versão ODS em 18..19
  // (Firebird marca o bit 0x8000; InterBase usa ODS <= 10 sem a marca).
  if (buf.length < 1024 || buf[0] !== 0x01) return "Banco Firebird/InterBase inválido ou corrompido";
  const pageSize = buf.readUInt16LE(16);
  const ods = buf.readUInt16LE(18);
  const odsMajor = ods & 0x7fff;
  if (!FB_PAGE_SIZES.has(pageSize)) return "Banco Firebird/InterBase inválido ou corrompido";
  if (odsMajor < 8 || odsMajor > 20) return "Banco Firebird/InterBase inválido ou corrompido";
  return null;
}

// ── tabela de regras por extensão ─────────────────────────────────────────────

const imageRule = (mimeType: string, sniffs: string[]): Rule => ({
  mimeType,
  kind: "IMAGE",
  label: "imagem",
  check: (buf) => {
    const s = sniffMimeType(buf);
    if (!s || !sniffs.includes(s)) return "Assinatura do arquivo não corresponde ao tipo";
    return imagePolyglotProblem(buf);
  },
});

const textRule = (mimeType: string, label: string): Rule => ({ mimeType, kind: "FILE", label, check: plainTextProblem });

const RULES: Record<string, Rule> = {
  jpg: imageRule("image/jpeg", ["image/jpeg"]),
  jpeg: imageRule("image/jpeg", ["image/jpeg"]),
  png: imageRule("image/png", ["image/png"]),
  gif: imageRule("image/gif", ["image/gif"]),
  webp: imageRule("image/webp", ["image/webp"]),
  bmp: imageRule("image/bmp", ["image/bmp"]),
  heic: imageRule("image/heic", ["image/heic"]),
  heif: imageRule("image/heif", ["image/heic"]),
  pdf: {
    mimeType: "application/pdf", kind: "FILE", label: "PDF",
    check: (buf) => (latin1(buf, 0, 1024).includes("%PDF-") ? pdfProblem(buf) : "Assinatura do arquivo não corresponde ao tipo"),
  },
  doc: { mimeType: "application/msword", kind: "FILE", label: "Word", check: oleProblem },
  xls: { mimeType: "application/vnd.ms-excel", kind: "FILE", label: "Excel", check: oleProblem },
  docx: { mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", kind: "FILE", label: "Word", check: (b) => ooxmlProblem(b, "word/") },
  xlsx: { mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", kind: "FILE", label: "Excel", check: (b) => ooxmlProblem(b, "xl/") },
  txt: textRule("text/plain", "texto"),
  prn: textRule("text/plain", "PRN"),
  html: { mimeType: "text/html", kind: "FILE", label: "HTML", check: htmlProblem },
  htm: { mimeType: "text/html", kind: "FILE", label: "HTML", check: htmlProblem },
  dbf: { mimeType: "application/x-dbf", kind: "FILE", label: "DBF", check: dbfProblem },
  gdb: { mimeType: "application/x-firebird-database", kind: "FILE", label: "banco InterBase", check: firebirdProblem },
  fdb: { mimeType: "application/x-firebird-database", kind: "FILE", label: "banco Firebird", check: firebirdProblem },
  ...Object.fromEntries(MONTH_EXTENSIONS.map((m) => [m, textRule("text/plain", "arquivo mensal")])),
};

export const ALLOWED_ATTACHMENT_EXTENSIONS: readonly string[] = Object.keys(RULES).map((e) => `.${e}`);

export function attachmentExtension(filename: string): string {
  const name = String(filename ?? "").trim().toLowerCase();
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(idx + 1) : "";
}

export function isAllowedAttachmentName(filename: string): boolean {
  return Object.prototype.hasOwnProperty.call(RULES, attachmentExtension(filename));
}

/** Nome seguro para gravar/exibir: sem caminho, sem caracteres de controle, tamanho limitado. */
export function safeAttachmentName(filename: string): string {
  const base = String(filename ?? "").split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[\u0000-\u001f\u007f<>:"|?*]+/g, "_").replace(/^\.+/, "").trim();
  if (!clean) return "arquivo";
  if (clean.length <= 160) return clean;
  const ext = clean.lastIndexOf(".") > 0 ? clean.slice(clean.lastIndexOf(".")) : "";
  return clean.slice(0, 160 - ext.length) + ext;
}

export type AttachmentValidation =
  | { ok: true; canonicalMimeType: string; kind: AttachmentKind; safeName: string }
  | { ok: false; error: string };

export function validateAttachment(args: { filename: string; buffer: Buffer; maxSize?: number }): AttachmentValidation {
  const ext = attachmentExtension(args.filename);
  const rule = RULES[ext];
  if (!ext) return { ok: false, error: "Arquivo sem extensão" };
  if (!rule) return { ok: false, error: "Tipo de arquivo não permitido" };
  const max = args.maxSize ?? ATTACHMENT_MAX_FILE_SIZE;
  if (args.buffer.length === 0) return { ok: false, error: "Arquivo vazio" };
  if (args.buffer.length > max) return { ok: false, error: `Arquivo muito grande (máx. ${Math.round(max / (1024 * 1024))} MB)` };
  if (looksExecutable(args.buffer)) return { ok: false, error: "Arquivo executável ou script não é permitido" };
  const problem = rule.check(args.buffer);
  if (problem) return { ok: false, error: problem };
  return { ok: true, canonicalMimeType: rule.mimeType, kind: rule.kind, safeName: safeAttachmentName(args.filename) };
}

/** Tipos exibidos no navegador; todo o resto é sempre baixado como arquivo. */
export function canDisplayInline(mimeType: string): boolean {
  return mimeType.startsWith("image/") || mimeType === "application/pdf";
}

/** Content-Type servido no download (HTML nunca é servido como HTML). */
export function downloadContentType(mimeType: string): string {
  if (mimeType === "text/html") return "application/octet-stream";
  if (mimeType === "text/plain") return "text/plain; charset=utf-8";
  return mimeType;
}
