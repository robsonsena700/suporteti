-- Respostas de atendentes enviadas para revisão ("Enviar para revisão" na interação do chamado).
-- Entram na base de conhecimento como documento PENDENTE de origem INTERACAO e seguem o mesmo
-- fluxo de aprovação (só Administrador; Analista envia mas não aprova).
BEGIN;

ALTER TABLE public.knowledge_documents DROP CONSTRAINT IF EXISTS knowledge_documents_source_type_check;
ALTER TABLE public.knowledge_documents
  ADD CONSTRAINT knowledge_documents_source_type_check CHECK (source_type IN ('MD', 'PDF', 'INTERACAO'));

ALTER TABLE public.knowledge_documents
  ADD COLUMN IF NOT EXISTS source_ticket_id integer REFERENCES public.tickets(id) ON DELETE SET NULL;
ALTER TABLE public.knowledge_documents
  ADD COLUMN IF NOT EXISTS source_message_id integer REFERENCES public.messages(id) ON DELETE SET NULL;

-- Cada mensagem só pode ser enviada para revisão uma vez.
CREATE UNIQUE INDEX IF NOT EXISTS knowledge_documents_source_message_uq
  ON public.knowledge_documents (source_message_id) WHERE source_message_id IS NOT NULL;

COMMIT;
