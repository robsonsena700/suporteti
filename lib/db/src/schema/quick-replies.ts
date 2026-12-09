import { sql } from "drizzle-orm";
import {
  bigserial, boolean, check, index, integer, jsonb, pgTable, serial, smallint, text, timestamp, unique, uniqueIndex,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { ticketsTable } from "./tickets";
import { messagesTable } from "./messages";

// Espelho das migrações 0022 e 0023 (produção usa as migrações).

export const knowledgeDocumentsTable = pgTable(
  "knowledge_documents",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    filename: text("filename").notNull(),
    sourceType: text("source_type").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull().unique(),
    data: text("data").notNull(),
    pageCount: integer("page_count"),
    sourceTicketId: integer("source_ticket_id").references(() => ticketsTable.id, { onDelete: "set null" }),
    sourceMessageId: integer("source_message_id").references(() => messagesTable.id, { onDelete: "set null" }),
    analysis: jsonb("analysis").notNull().default(sql`'{}'::jsonb`),
    status: text("status").notNull().default("PENDENTE"),
    uploadedById: integer("uploaded_by_id").references(() => usersTable.id, { onDelete: "set null" }),
    reviewedById: integer("reviewed_by_id").references(() => usersTable.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("knowledge_documents_title_check", sql`char_length(${t.title}) BETWEEN 3 AND 200`),
    check("knowledge_documents_source_type_check", sql`${t.sourceType} IN ('MD', 'PDF', 'INTERACAO')`),
    check("knowledge_documents_size_bytes_check", sql`${t.sizeBytes} > 0`),
    check("knowledge_documents_status_check", sql`${t.status} IN ('PENDENTE', 'APROVADO', 'REJEITADO')`),
    index("knowledge_documents_status_idx").on(t.status, t.createdAt.desc()),
    uniqueIndex("knowledge_documents_source_message_uq").on(t.sourceMessageId).where(sql`${t.sourceMessageId} IS NOT NULL`),
  ],
);

export const knowledgeSectionsTable = pgTable(
  "knowledge_sections",
  {
    id: serial("id").primaryKey(),
    documentId: integer("document_id").notNull().references(() => knowledgeDocumentsTable.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    heading: text("heading").notNull(),
    content: text("content").notNull(),
    keywords: text("keywords").array().notNull().default(sql`'{}'`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("knowledge_sections_doc_position_uq").on(t.documentId, t.position),
    index("knowledge_sections_fts_idx").using("gin", sql`to_tsvector('portuguese', ${t.heading} || ' ' || ${t.content})`),
  ],
);

export const quickReplyTemplatesTable = pgTable(
  "quick_reply_templates",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    ticketType: text("ticket_type").notNull().default("GERAL"),
    subject: text("subject").notNull(),
    context: text("context").notNull(),
    keywords: text("keywords").array().notNull().default(sql`'{}'`),
    body: text("body").notNull(),
    active: boolean("active").notNull().default(true),
    sourceSectionId: integer("source_section_id").references(() => knowledgeSectionsTable.id, { onDelete: "set null" }),
    createdById: integer("created_by_id").references(() => usersTable.id, { onDelete: "set null" }),
    updatedById: integer("updated_by_id").references(() => usersTable.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("quick_reply_templates_title_check", sql`char_length(${t.title}) BETWEEN 3 AND 160`),
    check("quick_reply_templates_ticket_type_check", sql`${t.ticketType} IN ('SOFTWARE', 'HARDWARE', 'GERAL')`),
    check("quick_reply_templates_subject_check", sql`char_length(${t.subject}) BETWEEN 2 AND 80`),
    check("quick_reply_templates_context_check", sql`${t.context} IN ('PRIMEIRO_CONTATO', 'DIAGNOSTICO', 'AGUARDANDO_CLIENTE', 'SOLUCAO', 'ENCERRAMENTO')`),
    check("quick_reply_templates_body_check", sql`char_length(${t.body}) BETWEEN 10 AND 5000`),
    index("quick_reply_templates_active_idx").on(t.active, t.ticketType),
  ],
);

export const quickReplyEventsTable = pgTable(
  "quick_reply_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    ticketId: integer("ticket_id").references(() => ticketsTable.id, { onDelete: "cascade" }),
    userId: integer("user_id").references(() => usersTable.id, { onDelete: "set null" }),
    templateId: integer("template_id").references(() => quickReplyTemplatesTable.id, { onDelete: "set null" }),
    sectionId: integer("section_id").references(() => knowledgeSectionsTable.id, { onDelete: "set null" }),
    event: text("event").notNull(),
    confidence: smallint("confidence"),
    latencyMs: integer("latency_ms"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("quick_reply_events_event_check", sql`${t.event} IN ('SHOWN', 'INSERTED', 'SENT', 'FEEDBACK_UP', 'FEEDBACK_DOWN', 'FALLBACK')`),
    check("quick_reply_events_confidence_check", sql`${t.confidence} BETWEEN 0 AND 100`),
    check("quick_reply_events_latency_ms_check", sql`${t.latencyMs} >= 0`),
    index("quick_reply_events_event_idx").on(t.event, t.createdAt.desc()),
    index("quick_reply_events_template_idx").on(t.templateId, t.event, t.createdAt.desc()),
    index("quick_reply_events_ticket_idx").on(t.ticketId, t.createdAt.desc()),
  ],
);

export const quickReplySettingsTable = pgTable(
  "quick_reply_settings",
  {
    id: smallint("id").primaryKey().default(1),
    ragBaseUrl: text("rag_base_url"),
    ragTimeoutMs: integer("rag_timeout_ms").notNull().default(1500),
    minConfidence: smallint("min_confidence").notNull().default(60),
    ragEnabled: boolean("rag_enabled").notNull().default(false),
    lastHealthStatus: text("last_health_status"),
    lastHealthMs: integer("last_health_ms"),
    lastHealthAt: timestamp("last_health_at", { withTimezone: true }),
    updatedById: integer("updated_by_id").references(() => usersTable.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("quick_reply_settings_id_check", sql`${t.id} = 1`),
    check("quick_reply_settings_rag_timeout_ms_check", sql`${t.ragTimeoutMs} BETWEEN 200 AND 5000`),
    check("quick_reply_settings_min_confidence_check", sql`${t.minConfidence} BETWEEN 30 AND 95`),
  ],
);
