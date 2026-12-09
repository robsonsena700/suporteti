-- Respostas Rápidas + Base de Conhecimento (preparação para RAG).
-- knowledge_documents/knowledge_sections: arquivos .md/.pdf importados, analisados e divididos
--   em seções. Só entram nas buscas/sugestões depois de APROVADOS por um Administrador.
-- quick_reply_templates: modelos de resposta (CRUD por Administrador e Analista).
-- quick_reply_events: telemetria das sugestões (exibida, inserida, enviada, avaliação, fallback)
--   - base das métricas reais do painel. Não guarda texto de chamado nem dados pessoais.
-- quick_reply_settings: linha única com a configuração do servidor RAG (o token fica só no
--   ambiente do servidor, variável RAG_API_TOKEN, nunca no banco).
BEGIN;

CREATE TABLE IF NOT EXISTS public.knowledge_documents (
  id serial PRIMARY KEY,
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 200),
  filename text NOT NULL,
  source_type text NOT NULL CHECK (source_type IN ('MD', 'PDF')),
  mime_type text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  sha256 text NOT NULL UNIQUE,
  data text NOT NULL,
  page_count integer,
  analysis jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'PENDENTE' CHECK (status IN ('PENDENTE', 'APROVADO', 'REJEITADO')),
  uploaded_by_id integer REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_by_id integer REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS knowledge_documents_status_idx ON public.knowledge_documents (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.knowledge_sections (
  id serial PRIMARY KEY,
  document_id integer NOT NULL REFERENCES public.knowledge_documents(id) ON DELETE CASCADE,
  position integer NOT NULL,
  heading text NOT NULL,
  content text NOT NULL,
  keywords text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT knowledge_sections_doc_position_uq UNIQUE (document_id, position)
);
CREATE INDEX IF NOT EXISTS knowledge_sections_fts_idx
  ON public.knowledge_sections USING gin (to_tsvector('portuguese', heading || ' ' || content));

CREATE TABLE IF NOT EXISTS public.quick_reply_templates (
  id serial PRIMARY KEY,
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 160),
  ticket_type text NOT NULL DEFAULT 'GERAL' CHECK (ticket_type IN ('SOFTWARE', 'HARDWARE', 'GERAL')),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 2 AND 80),
  context text NOT NULL CHECK (context IN ('PRIMEIRO_CONTATO', 'DIAGNOSTICO', 'AGUARDANDO_CLIENTE', 'SOLUCAO', 'ENCERRAMENTO')),
  keywords text[] NOT NULL DEFAULT '{}',
  body text NOT NULL CHECK (char_length(body) BETWEEN 10 AND 5000),
  active boolean NOT NULL DEFAULT true,
  source_section_id integer REFERENCES public.knowledge_sections(id) ON DELETE SET NULL,
  created_by_id integer REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by_id integer REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quick_reply_templates_active_idx ON public.quick_reply_templates (active, ticket_type);

CREATE TABLE IF NOT EXISTS public.quick_reply_events (
  id bigserial PRIMARY KEY,
  ticket_id integer REFERENCES public.tickets(id) ON DELETE CASCADE,
  user_id integer REFERENCES public.users(id) ON DELETE SET NULL,
  template_id integer REFERENCES public.quick_reply_templates(id) ON DELETE SET NULL,
  section_id integer REFERENCES public.knowledge_sections(id) ON DELETE SET NULL,
  event text NOT NULL CHECK (event IN ('SHOWN', 'INSERTED', 'SENT', 'FEEDBACK_UP', 'FEEDBACK_DOWN', 'FALLBACK')),
  confidence smallint CHECK (confidence BETWEEN 0 AND 100),
  latency_ms integer CHECK (latency_ms >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quick_reply_events_event_idx ON public.quick_reply_events (event, created_at DESC);
CREATE INDEX IF NOT EXISTS quick_reply_events_template_idx ON public.quick_reply_events (template_id, event, created_at DESC);
CREATE INDEX IF NOT EXISTS quick_reply_events_ticket_idx ON public.quick_reply_events (ticket_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.quick_reply_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  rag_base_url text,
  rag_timeout_ms integer NOT NULL DEFAULT 1500 CHECK (rag_timeout_ms BETWEEN 200 AND 5000),
  min_confidence smallint NOT NULL DEFAULT 60 CHECK (min_confidence BETWEEN 30 AND 95),
  rag_enabled boolean NOT NULL DEFAULT false,
  last_health_status text,
  last_health_ms integer,
  last_health_at timestamptz,
  updated_by_id integer REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.quick_reply_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

COMMIT;
