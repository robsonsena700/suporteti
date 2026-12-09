import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { db, messagesTable, ticketAuditLogsTable, ticketsTable, usersTable, ticketMessageAttachmentsTable } from "@workspace/db";
import { eq, asc } from "drizzle-orm";
import { CreateMessageBody } from "@workspace/api-zod";
import { requireAuth, requireActive } from "../middlewares/auth";
import { enforceTicketAccess } from "../lib/access";
import { USER_SUMMARY_COLUMNS } from "../lib/user-summary";
import { autoAssignTicketOnMessageInteraction } from "../lib/ticket-auto-assign";
import { canCreateTicketMessage } from "../lib/ticket-access-policy";
import multer from "multer";
import path from "node:path";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { sanitizeTicketMessageHtml } from "../lib/ticket-message-content";
import { ATTACHMENT_MAX_FILE_SIZE, canDisplayInline, downloadContentType, validateAttachment } from "../lib/attachment-security";
import { logger } from "../lib/logger";
import { createInMemoryRateLimiter } from "../lib/rate-limit";

const router: IRouter = Router();

const MAX_ATTACHMENT_SIZE = ATTACHMENT_MAX_FILE_SIZE; // 8 MB (mesmo limite dos anexos do chamado)
const MAX_ATTACHMENTS_PER_MESSAGE = 5;
const createMessageLimiter = createInMemoryRateLimiter({ windowMs: 60_000, max: 20 });
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ATTACHMENT_SIZE, files: MAX_ATTACHMENTS_PER_MESSAGE },
});

// Traduz os erros conhecidos do multer (tamanho, quantidade) em uma resposta
// clara em vez de deixar cair no handler genérico de erro ("Erro interno do
// servidor"), que não ajuda o usuário a entender o que precisa mudar no anexo
// (mesmo padrão usado em ticket-attachments.ts).
function uploadMessageAttachments(req: Request, res: Response, next: NextFunction) {
  upload.array("files", MAX_ATTACHMENTS_PER_MESSAGE)(req, res, (err?: unknown) => {
    if (err) {
      logger.error({
        source: "backend",
        event: "message.attachment.upload.middleware_error",
        actorUserId: req.user?.userId ?? null,
        ticketId: req.params?.ticketId ?? null,
        errorMessage: err instanceof Error ? err.message : String(err),
      }, "Message attachment upload middleware failed");

      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          res.status(400).json({ error: `Arquivo muito grande. Máximo permitido: ${MAX_ATTACHMENT_SIZE / (1024 * 1024)} MB por arquivo.` });
          return;
        }
        if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") {
          res.status(400).json({ error: `Máximo de ${MAX_ATTACHMENTS_PER_MESSAGE} arquivo(s) por envio.` });
          return;
        }
        res.status(400).json({ error: "Não foi possível enviar o(s) arquivo(s). Tente novamente." });
        return;
      }
      next(err);
      return;
    }
    next();
  });
}

async function ensureUploadsDir(ticketId: number, messageId: number): Promise<string> {
  const base = process.env.UPLOADS_DIR
    ? path.resolve(process.env.UPLOADS_DIR)
    : path.resolve(process.cwd(), "uploads");
  const dir = path.resolve(base, "tickets", String(ticketId), "messages", String(messageId));
  if (!dir.startsWith(base)) throw new Error("Caminho inválido.");
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

function getUploadsBaseDir(): string {
  return process.env.UPLOADS_DIR
    ? path.resolve(process.env.UPLOADS_DIR)
    : path.resolve(process.cwd(), "uploads");
}

function resolveStoredPath(storagePath: string): string {
  const base = getUploadsBaseDir();
  const abs = path.resolve(base, storagePath);
  if (!abs.startsWith(base)) throw new Error("Caminho inválido.");
  return abs;
}

router.get("/tickets/:ticketId/messages", requireAuth, requireActive, async (req, res): Promise<void> => {
  const user = req.user!;
  const raw = Array.isArray(req.params.ticketId) ? req.params.ticketId[0] : req.params.ticketId;
  const ticketId = parseInt(raw, 10);

  if (isNaN(ticketId)) {
    res.status(400).json({ error: "ID inválido" });
    return;
  }

  const [ticket] = await db.select().from(ticketsTable).where(eq(ticketsTable.id, ticketId));
  if (!ticket) {
    res.status(404).json({ error: "Chamado não encontrado" });
    return;
  }
  if (!(await enforceTicketAccess(user, ticket, "messages:list"))) {
    res.status(403).json({ error: "Acesso negado" });
    return;
  }

  const messages = await db.query.messagesTable.findMany({
    where: eq(messagesTable.ticketId, ticketId),
    with: { sender: { columns: USER_SUMMARY_COLUMNS }, attachments: true },
    orderBy: (m, { asc }) => [asc(m.createdAt)],
  });

  res.json(messages.map(m => ({
    id: m.id,
    ticketId: m.ticketId,
    senderId: m.senderId,
    format: (m as any).format ?? "PLAIN",
    message: m.message,
    createdAt: m.createdAt,
    sender: {
      id: m.sender.id,
      name: m.sender.name,
      email: m.sender.email,
      role: m.sender.role,
    },
    attachments: (m as any).attachments?.map((a: any) => ({
      id: a.id,
      messageId: a.messageId,
      ticketId: a.ticketId,
      filename: a.filename,
      mimeType: a.mimeType,
      size: a.size,
      createdAt: a.createdAt,
    })) ?? [],
  })));
});

router.post("/tickets/:ticketId/messages", requireAuth, requireActive, uploadMessageAttachments, async (req, res): Promise<void> => {
  const user = req.user!;

  const ip = String(req.ip || "");
  const rateKey = `${user.userId}:${ip}`;
  const rate = createMessageLimiter.check(rateKey);
  if (!rate.allowed) {
    res.setHeader("Retry-After", String(rate.retryAfterSeconds));
    res.status(429).json({ error: "Muitas tentativas. Tente novamente mais tarde." });
    return;
  }

  const raw = Array.isArray(req.params.ticketId) ? req.params.ticketId[0] : req.params.ticketId;
  const ticketId = parseInt(raw, 10);
  logger.info({
    ticketId,
    userId: user.userId,
    role: user.role,
    contentType: req.headers["content-type"],
    fileCount: Array.isArray(req.files) ? req.files.length : 0,
    files: Array.isArray(req.files) ? (req.files as Express.Multer.File[]).map((f) => ({
      originalname: f.originalname,
      mimetype: f.mimetype,
      size: f.size,
    })) : [],
  }, "ticket message create request");

  if (isNaN(ticketId)) {
    res.status(400).json({ error: "ID inválido" });
    return;
  }

  const isMultipart = String(req.headers["content-type"] || "").toLowerCase().includes("multipart/form-data")
    || Array.isArray(req.files);
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (files.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    res.status(400).json({ error: `Máximo de ${MAX_ATTACHMENTS_PER_MESSAGE} anexos por mensagem.` });
    return;
  }
  // Validação de conteúdo e de código embutido (lib/attachment-security.ts), igual à dos
  // anexos do chamado. O tipo gravado é o verificado, nunca o declarado pelo navegador.
  const verifiedAttachments = new Map<Express.Multer.File, { mimeType: string; safeName: string }>();
  for (const f of files) {
    const check = validateAttachment({ filename: f.originalname, buffer: f.buffer, maxSize: MAX_ATTACHMENT_SIZE });
    if (!check.ok) {
      logger.warn({
        ticketId,
        userId: user.userId,
        filename: f.originalname,
        declaredMimeType: f.mimetype,
        size: f.size,
        reason: check.error,
      }, "ticket message attachment rejected by security validation");
      res.status(400).json({ error: `${check.error}: ${f.originalname}` });
      return;
    }
    verifiedAttachments.set(f, { mimeType: check.canonicalMimeType, safeName: check.safeName });
  }

  const [ticket] = await db.select().from(ticketsTable).where(eq(ticketsTable.id, ticketId));
  if (!ticket) {
    res.status(404).json({ error: "Chamado não encontrado" });
    return;
  }
  if (!(await enforceTicketAccess(user, ticket, "messages:create"))) {
    res.status(403).json({ error: "Acesso negado" });
    return;
  }
  if (!canCreateTicketMessage({ ticketStatus: ticket.status })) {
    res.status(400).json({ error: "Não é possível adicionar mensagens em chamados resolvidos ou concluídos" });
    return;
  }

  let format: "PLAIN" | "HTML" = "PLAIN";
  let rawMessage = "";
  if (isMultipart) {
    const bodyMsg = typeof (req.body as any)?.message === "string" ? String((req.body as any).message) : "";
    const bodyFormat = typeof (req.body as any)?.format === "string" ? String((req.body as any).format).toUpperCase() : "HTML";
    format = bodyFormat === "PLAIN" ? "PLAIN" : "HTML";
    rawMessage = bodyMsg;
  } else {
    const body = (req.body && typeof req.body === "object") ? req.body : {};
    const parsed = CreateMessageBody.safeParse(body);
    if (!parsed.success) {
      res.status(400).json({ error: "Payload inválido para envio de mensagem. Se estiver enviando anexos, envie como multipart/form-data." });
      return;
    }
    const bodyFormat = typeof (parsed.data as any)?.format === "string" ? String((parsed.data as any).format).toUpperCase() : "PLAIN";
    format = bodyFormat === "HTML" ? "HTML" : "PLAIN";
    rawMessage = parsed.data.message;
  }

  const trimmed = rawMessage.trim();
  if (!trimmed && files.length === 0) {
    res.status(400).json({ error: "Mensagem vazia" });
    return;
  }

  const sanitized = format === "HTML" ? sanitizeTicketMessageHtml(trimmed) : trimmed;
  const preview = sanitized.replaceAll(/<[^>]+>/g, "").trim().slice(0, 140);

  const [msg] = await db.insert(messagesTable).values({
    ticketId,
    senderId: user.userId,
    format,
    message: sanitized,
  } as any).returning();

  const insertedAttachments = [];
  if (files.length > 0) {
    const dir = await ensureUploadsDir(ticketId, msg.id);
    for (const f of files) {
      const verified = verifiedAttachments.get(f)!;
      const safeName = verified.safeName;
      const key = crypto.randomUUID();
      // Gravado sem a extensão original (ex.: .html): o arquivo em disco nunca é
      // interpretado pelo servidor web, mesmo que a pasta seja exposta por engano.
      const storedName = `${key}.bin`;
      const abs = path.resolve(dir, storedName);
      await fs.writeFile(abs, f.buffer);
      const contentSha256 = crypto.createHash("sha256").update(f.buffer).digest("hex");
      const rel = path.relative(getUploadsBaseDir(), abs).replaceAll("\\", "/");
      // Tipo verificado pela assinatura binaria real (verifyTicketMessageAttachmentContent
      // acima) - nunca o Content-Type declarado pelo cliente, que e exatamente o que
      // a rota de download usa como Content-Type da resposta.
      const mimeToStore = verified.mimeType;
      const [att] = await db.insert(ticketMessageAttachmentsTable).values({
        messageId: msg.id,
        ticketId,
        filename: safeName,
        mimeType: mimeToStore,
        size: f.size,
        storagePath: rel,
        contentSha256,
      } as any).returning({
        id: ticketMessageAttachmentsTable.id,
        messageId: ticketMessageAttachmentsTable.messageId,
        ticketId: ticketMessageAttachmentsTable.ticketId,
        filename: ticketMessageAttachmentsTable.filename,
        mimeType: ticketMessageAttachmentsTable.mimeType,
        size: ticketMessageAttachmentsTable.size,
        createdAt: ticketMessageAttachmentsTable.createdAt,
      });
      insertedAttachments.push(att);
    }
  }

  await db.insert(ticketAuditLogsTable).values({
    ticketId,
    actorUserId: user.userId,
    type: "MESSAGE_SENT",
    messageId: msg.id,
    detail: preview,
  });

  await autoAssignTicketOnMessageInteraction({
    actor: user,
    ticketId,
    messageId: msg.id,
    messagePreview: preview,
  });

  const [sender] = await db.select().from(usersTable).where(eq(usersTable.id, user.userId));

  res.status(201).json({
    id: msg.id,
    ticketId: msg.ticketId,
    senderId: msg.senderId,
    format: (msg as any).format ?? format,
    message: msg.message,
    createdAt: msg.createdAt,
    sender: {
      id: sender.id,
      name: sender.name,
      email: sender.email,
      role: sender.role,
    },
    attachments: insertedAttachments,
  });
});

router.get("/tickets/:ticketId/messages/:messageId/attachments", requireAuth, requireActive, async (req, res): Promise<void> => {
  const user = req.user!;
  const rawTicket = Array.isArray(req.params.ticketId) ? req.params.ticketId[0] : req.params.ticketId;
  const rawMessage = Array.isArray(req.params.messageId) ? req.params.messageId[0] : req.params.messageId;
  const ticketId = parseInt(rawTicket, 10);
  const messageId = parseInt(rawMessage, 10);
  if (isNaN(ticketId) || isNaN(messageId)) {
    res.status(400).json({ error: "ID inválido" });
    return;
  }

  const [ticket] = await db.select().from(ticketsTable).where(eq(ticketsTable.id, ticketId));
  if (!ticket) {
    res.status(404).json({ error: "Chamado não encontrado" });
    return;
  }
  if (!(await enforceTicketAccess(user, ticket, "messages:list"))) {
    res.status(403).json({ error: "Acesso negado" });
    return;
  }

  const rows = await db.select({
    id: ticketMessageAttachmentsTable.id,
    messageId: ticketMessageAttachmentsTable.messageId,
    ticketId: ticketMessageAttachmentsTable.ticketId,
    filename: ticketMessageAttachmentsTable.filename,
    mimeType: ticketMessageAttachmentsTable.mimeType,
    size: ticketMessageAttachmentsTable.size,
    createdAt: ticketMessageAttachmentsTable.createdAt,
  }).from(ticketMessageAttachmentsTable).where(eq(ticketMessageAttachmentsTable.messageId, messageId));

  res.json(rows);
});

router.get("/tickets/:ticketId/messages/:messageId/attachments/:aid", requireAuth, requireActive, async (req, res): Promise<void> => {
  const user = req.user!;
  const rawTicket = Array.isArray(req.params.ticketId) ? req.params.ticketId[0] : req.params.ticketId;
  const rawMessage = Array.isArray(req.params.messageId) ? req.params.messageId[0] : req.params.messageId;
  const rawAid = Array.isArray(req.params.aid) ? req.params.aid[0] : req.params.aid;
  const ticketId = parseInt(rawTicket, 10);
  const messageId = parseInt(rawMessage, 10);
  const aid = parseInt(rawAid, 10);
  if (isNaN(ticketId) || isNaN(messageId) || isNaN(aid)) {
    res.status(400).json({ error: "ID inválido" });
    return;
  }

  const [ticket] = await db.select().from(ticketsTable).where(eq(ticketsTable.id, ticketId));
  if (!ticket) {
    res.status(404).json({ error: "Chamado não encontrado" });
    return;
  }
  if (!(await enforceTicketAccess(user, ticket, "messages:list"))) {
    res.status(403).json({ error: "Acesso negado" });
    return;
  }

  const [att] = await db.select().from(ticketMessageAttachmentsTable).where(eq(ticketMessageAttachmentsTable.id, aid));
  if (!att || att.ticketId !== ticketId || att.messageId !== messageId) {
    res.status(404).json({ error: "Anexo não encontrado" });
    return;
  }

  const abs = resolveStoredPath((att as any).storagePath);
  const buf = await fs.readFile(abs);
  const wantsDownload = req.query.download === "1" || req.query.download === "true";
  const canInline = canDisplayInline(att.mimeType);

  res.setHeader("Content-Type", downloadContentType(att.mimeType));
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (!canInline) res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
  res.setHeader(
    "Content-Disposition",
    `${!wantsDownload && canInline ? "inline" : "attachment"}; filename="${encodeURIComponent(att.filename)}"`,
  );
  res.setHeader("Content-Length", String(buf.length));
  res.send(buf);
});

export default router;
