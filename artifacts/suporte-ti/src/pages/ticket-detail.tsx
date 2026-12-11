import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EmojiClickData } from "emoji-picker-react";
import { useRoute, Link } from "wouter";
import { useAuth } from "@/lib/auth";
import { fetchWithTimeout } from "@/lib/fetch-with-timeout";
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_MAX_FILE_SIZE,
  ATTACHMENT_TYPES_LABEL,
  checkAttachmentFile,
} from "@/lib/attachment-rules";
import { uploadFormData, type UploadProgress } from "@/lib/upload-with-progress";
import { TicketQuickReplies } from "@/components/quick-replies/ticket-quick-replies";
import { QR_STAFF_ROLES, qrErrorMessage, sendQuickReplyEvent, submitMessageForReview } from "@/lib/quick-replies";
import { Checkbox } from "@/components/ui/checkbox";
import { SpellcheckPanel } from "@/components/spellcheck/spellcheck-panel";
import { applyToEditor, editorTextWithMap, type SpellIssue } from "@/lib/spellcheck";
import { 
  useGetTicket, 
  useUpdateTicket, 
  useListMessages,
  useGetTicketRating,
  useCreateTicketRating,
  useAssignTicket,
  getGetTicketQueryKey,
  getListMessagesQueryKey,
  getGetTicketRatingQueryKey,
  TicketStatus,
  TicketType,
  TicketPriority,
  UserRole
} from "@workspace/api-client-react";
import { CreateRatingSchema } from "@workspace/api-zod";
import { StatusBadge, PriorityBadge, TypeBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, ArrowLeft, Bold, Check, Code, Download, Eye, FileText, Italic, Link2, List, ListOrdered, Paperclip, Pencil, Printer, Quote, Redo2, Save, Send, Smile, Star, Strikethrough, Trash2, Underline as UnderlineIcon, Undo2, UserPlus, X } from "lucide-react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { customFetch } from "@workspace/api-client-react/custom-fetch";
import { MunicipalityCombobox } from "@/components/forms/municipality-combobox";
import { UFS, fetchMunicipalitiesByUf, getCachedMunicipalities } from "@/lib/municipalities";
import { getRoleLabel } from "@/lib/role-labels";
import { AssigneePicker, filterUsersByQuery, sortUsersByName } from "@/components/tickets/assignee-picker";
import { UserAvatar } from "@/components/user/user-avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { canCreateTicketMessage as canCreateTicketMessageUI, canRateResolvedTicket } from "@/lib/tickets-utils";

import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { Extension } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { Underline as UnderlineExtension } from "@tiptap/extension-underline";
import { Link as LinkExtension } from "@tiptap/extension-link";
import { TextAlign } from "@tiptap/extension-text-align";
import { TextStyle } from "@tiptap/extension-text-style";
import { Color } from "@tiptap/extension-color";
import { usePersistedDraft } from "@/hooks/use-persisted-draft";

const EmojiPicker = lazy(() => import("emoji-picker-react"));

const TICKET_DETAIL_STATE_KEY = "suporte-ti:ticket:detail:state:v2";

// Cobre todos os campos sensiveis a perda ao trocar de janela/app nesta
// tela: o rascunho da mensagem, a atribuicao de responsavel (painel
// "Substituir Atribuicao" e dentro da edicao de detalhes) e o formulario de
// "Detalhes do chamado" (tipo/prioridade/prazo/UF/municipio/estabelecimento/
// subtipo de hardware), incluindo se a edicao estava aberta - sem isso,
// restaurar os valores sem reabrir o modo de edicao nao adianta, pois o
// efeito de exibicao em modo leitura os sobrescreveria de volta com os
// dados do servidor. actorUserId/savedAt ficam por conta do hook generico
// (usePersistedDraft em src/hooks/use-persisted-draft.ts), nao fazem parte
// do formato especifico desta tela.
type TicketDetailPersistedState = {
  ticketId: number;
  scrollY: number | null;
  focusedMessageId: number | null;
  draftMessage: string;
  selectedAssigneeId: string;
  assignReason: string;
  previewAttachmentId: number | null;
  isEditingDetails: boolean;
  detailsType: TicketType;
  detailsPriority: TicketPriority;
  detailsDueAt: string;
  detailsUf: string;
  detailsMunicipality: string;
  detailsEstablishment: string;
  detailsHardwareSubtype: string;
};

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface Attachment {
  id: number;
  filename: string;
  mimeType: string;
  size: number;
  createdAt: string;
}

type AuditUserRef = { id: number; name: string; email: string; role: string } | null;
type TicketAuditLog = {
  id: number;
  ticketId: number;
  type: string;
  createdAt: string;
  detail: string | null;
  actor: AuditUserRef;
  fromAssignedTo: AuditUserRef;
  toAssignedTo: AuditUserRef;
};

type AssignableUser = {
  id: number;
  name: string;
  email: string;
  role: string;
  status: string;
  assignedOpenTickets: number;
};

type CollaboratorRef = { id: number; name: string; email: string; role: string };

export default function TicketDetail() {
  const [, params] = useRoute("/chamados/:id");
  const ticketId = Number(params?.id);
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const canManageRole = user?.role === UserRole.ADMIN || user?.role === UserRole.ANALYST || user?.role === UserRole.COORDINATOR || user?.role === UserRole.GESTOR;
  
  const [draftHtml, setDraftHtml] = useState("");
  const [messageFiles, setMessageFiles] = useState<Array<{ file: File; url: string }>>([]);
  const [sendingMessage, setSendingMessage] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [rating, setRating] = useState(0);
  const [reasonLowRating, setReasonLowRating] = useState("");
  const [comment, setComment] = useState("");
  const [ratingModalOpen, setRatingModalOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewAtt, setPreviewAtt] = useState<Attachment | null>(null);
  const [textPreview, setTextPreview] = useState<string>("");
  const [previewUrl, setPreviewUrl] = useState<string>("");
  const [uploadingAttachments, setUploadingAttachments] = useState(false);
  const [attachmentsProgress, setAttachmentsProgress] = useState<UploadProgress | null>(null);
  const [messageUploadProgress, setMessageUploadProgress] = useState<UploadProgress | null>(null);
  // Modelos de resposta rápida inseridos no rascunho atual (telemetria "enviada com modelo").
  const insertedTemplateIdsRef = useRef<Set<number>>(new Set());
  // "Enviar para revisão": a resposta vai também para aprovação na base de conhecimento.
  const [submitForReview, setSubmitForReview] = useState(false);
  const [deletingAttachmentId, setDeletingAttachmentId] = useState<number | null>(null);
  const [pendingRemoveAttachment, setPendingRemoveAttachment] = useState<Attachment | null>(null);
  const [auditLogs, setAuditLogs] = useState<TicketAuditLog[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [assignableUsers, setAssignableUsers] = useState<AssignableUser[]>([]);
  const [assignReason, setAssignReason] = useState("");
  const [selectedAssigneeId, setSelectedAssigneeId] = useState<string>("");
  const [isEditingDetails, setIsEditingDetails] = useState(false);
  const [detailsType, setDetailsType] = useState<TicketType>("SOFTWARE");
  const [detailsPriority, setDetailsPriority] = useState<TicketPriority>(TicketPriority.MEDIUM);
  const [detailsDueAt, setDetailsDueAt] = useState<string>("");
  const [detailsUf, setDetailsUf] = useState<string>("");
  const [detailsMunicipality, setDetailsMunicipality] = useState<string>("");
  const [detailsEstablishment, setDetailsEstablishment] = useState<string>("");
  const [detailsHardwareSubtype, setDetailsHardwareSubtype] = useState<string>("");
  const [municipalityOptions, setMunicipalityOptions] = useState<string[]>([]);
  const [isLoadingMunicipalities, setIsLoadingMunicipalities] = useState(false);
  const [savingDetails, setSavingDetails] = useState(false);
  const [focusedMessageId, setFocusedMessageId] = useState<number | null>(null);
  const [collaboratorOpen, setCollaboratorOpen] = useState(false);
  const [collaboratorQuery, setCollaboratorQuery] = useState("");
  const [selectedCollaboratorIds, setSelectedCollaboratorIds] = useState<number[]>([]);
  const [confirmAddCollaboratorsOpen, setConfirmAddCollaboratorsOpen] = useState(false);
  const [pendingRemoveCollaborator, setPendingRemoveCollaborator] = useState<CollaboratorRef | null>(null);
  const [reassignConfirmOpen, setReassignConfirmOpen] = useState(false);
  const [resolveConfirmOpen, setResolveConfirmOpen] = useState(false);
  const [resolveMessage, setResolveMessage] = useState("");
  const pendingRestoreRef = useRef<TicketDetailPersistedState | null>(null);
  const pendingPreviewAttachmentIdRef = useRef<number | null>(null);
  const restoreInFlightRef = useRef<boolean>(false);
  const messageFilesRef = useRef<Array<{ file: File; url: string }>>([]);
  const messageFileInputRef = useRef<HTMLInputElement | null>(null);

  const debugTicketMessagesEnabled = useMemo(() => {
    if (!import.meta.env.DEV) return false;
    try {
      return window.localStorage.getItem("DEBUG_TICKET_MESSAGES") === "1";
    } catch {
      return false;
    }
  }, []);

  const debugTicketMessages = useCallback((event: string, data?: any) => {
    if (!debugTicketMessagesEnabled) return;
    try {
      console.log(
        `[ticket-messages] ${new Date().toISOString()} ${event}`,
        { ticketId, userId: user?.id, role: user?.role, ...data },
      );
    } catch {}
  }, [debugTicketMessagesEnabled, ticketId, user?.id, user?.role]);

  const FontSize = useMemo(() => Extension.create({
    name: "fontSize",
    addGlobalAttributes() {
      return [
        {
          types: ["textStyle"],
          attributes: {
            fontSize: {
              default: null,
              parseHTML: (element: HTMLElement) => element.style.fontSize || null,
              renderHTML: (attributes: Record<string, any>) => {
                if (!attributes.fontSize) return {};
                return { style: `font-size: ${attributes.fontSize}` };
              },
            },
          },
        },
      ];
    },
  }), []);

  // O StarterKit do Tiptap v3 ja inclui Link e Underline. Como usamos versoes
  // configuradas dessas extensoes logo abaixo, elas sao desligadas aqui para
  // nao registrar nomes duplicados ("Duplicate extension names found").
  const editorInstance = useEditor({
    extensions: [
      StarterKit.configure({ link: false, underline: false }),
      UnderlineExtension,
      TextStyle,
      Color,
      FontSize,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      LinkExtension.configure({
        autolink: true,
        linkOnPaste: true,
        openOnClick: true,
        validate: (href: string) => {
          try {
            const u = new URL(href);
            return u.protocol === "http:" || u.protocol === "https:" || u.protocol === "mailto:";
          } catch {
            return false;
          }
        },
      }),
    ],
    content: draftHtml || "<p></p>",
    onUpdate: ({ editor }) => {
      setDraftHtml(editor.getHTML());
    },
    editorProps: {
      attributes: {
        class: "min-h-[90px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40",
        // Corretor do navegador em português do Brasil.
        spellcheck: "true",
        lang: "pt-BR",
        autocorrect: "on",
      },
    },
  });
  // O useEditor pode destruir a instancia e criar outra no meio de um commit
  // (refreshEditorInstance). Um editor destruido tem schema = null e qualquer
  // getHTML()/getText() nele lanca "Cannot read properties of null (reading
  // 'cached')", derrubando a tela inteira no ErrorBoundary. Por isso so
  // expomos instancias vivas e checamos isEditorAlive() em efeitos/callbacks.
  const editor = editorInstance && !editorInstance.isDestroyed ? editorInstance : null;
  const isEditorAlive = (e: Editor | null | undefined): e is Editor => Boolean(e && !e.isDestroyed);
  // Corretor pt-BR: texto puro do editor e aplicação de sugestões preservando a formatação.
  const getEditorPlainText = useCallback(() => (isEditorAlive(editor) ? editorTextWithMap(editor).text : ""), [editor]);
  const applyEditorSuggestion = useCallback((issue: SpellIssue, value: string) => {
    if (!isEditorAlive(editor)) return false;
    const { map } = editorTextWithMap(editor);
    return applyToEditor(editor, map, issue.offset, issue.length, value);
  }, [editor]);

  const toDatetimeLocalValue = useCallback((iso: unknown): string => {
    if (iso == null) return "";
    const d = iso instanceof Date ? iso : (typeof iso === "string" ? new Date(iso) : null);
    if (!d) return "";
    if (!Number.isFinite(d.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }, [toast]);

  useEffect(() => {
    if (previewOpen) return;
    setPreviewAtt(null);
    setTextPreview("");
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl("");
    }
  }, [previewOpen, previewUrl]);

  useEffect(() => {
    messageFilesRef.current = messageFiles;
  }, [messageFiles]);

  useEffect(() => {
    return () => {
      messageFilesRef.current.forEach((f) => URL.revokeObjectURL(f.url));
    };
  }, []);

  useEffect(() => {
    if (!Number.isFinite(ticketId) || ticketId <= 0) return;
    if (!canManageRole) return;
    let cancelled = false;
    setAuditLoading(true);
    setAuditError(null);
    customFetch<TicketAuditLog[]>(`/api/tickets/${ticketId}/audit`)
      .then((data) => {
        if (cancelled) return;
        setAuditLogs(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (cancelled) return;
        setAuditError("Não foi possível carregar a auditoria.");
        setAuditLogs([]);
      })
      .finally(() => {
        if (cancelled) return;
        setAuditLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ticketId, canManageRole]);

  useEffect(() => {
    if (!canManageRole) return;
    let cancelled = false;
    customFetch<AssignableUser[]>("/api/users/assignable")
      .then((data) => {
        if (cancelled) return;
        setAssignableUsers(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (cancelled) return;
        setAssignableUsers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [canManageRole]);

  const {
    data: ticket,
    isLoading,
    isError,
    error,
  } = useGetTicket(ticketId, {
    query: {
      enabled: Number.isFinite(ticketId) && ticketId > 0,
      queryKey: getGetTicketQueryKey(ticketId),
    }
  });

  const ticketRef = useRef(ticket);
  useEffect(() => {
    ticketRef.current = ticket;
  }, [ticket]);
  const skipDetailsInitRef = useRef(false);

  const { data: messages } = useListMessages(ticketId, {
    query: {
      enabled: !!ticketId,
      queryKey: getListMessagesQueryKey(ticketId),
    }
  });

  const { data: ratingData, isLoading: isLoadingRating } = useGetTicketRating(ticketId, {
    query: {
      // Avaliação individual: só quem abriu o chamado e o ADMIN consultam.
      enabled: !!ticketId
        && ticket?.status === TicketStatus.RESOLVED
        && (ticket?.createdById === user?.id || user?.role === UserRole.ADMIN),
      retry: false,
      queryKey: getGetTicketRatingQueryKey(ticketId),
    }
  });

  const updateMutation = useUpdateTicket();
  const rateMutation = useCreateTicketRating();
  const assignMutation = useAssignTicket();
  const restoreLoopStartedRef = useRef<boolean>(false);
  const ratingAutoOpenedRef = useRef<boolean>(false);

  useEffect(() => {
    if (ratingAutoOpenedRef.current) return;
    if (!ticket) return;
    if (!user) return;
    if (isLoadingRating) return;
    if (!canRateResolvedTicket({
      userId: user.id,
      createdById: ticket.createdById,
      assignedToId: ticket.assignedToId,
      status: ticket.status,
      alreadyRated: Boolean(ratingData),
    })) return;
    setRatingModalOpen(true);
    ratingAutoOpenedRef.current = true;
  }, [ticket, user, ratingData, isLoadingRating]);

  const attachmentApiUrl = useCallback((att: Attachment) => `/api/tickets/${ticketId}/attachments/${att.id}`, [ticketId]);

  const fetchAttachmentBlob = useCallback(async (att: Attachment) => {
    const resp = await fetch(attachmentApiUrl(att), {
      headers: { Authorization: `Bearer ${localStorage.getItem("ti_support_token")}` },
    });
    if (!resp.ok) throw new Error("Falha ao baixar anexo");
    return resp.blob();
  }, [attachmentApiUrl]);

  const downloadAttachment = useCallback(async (att: Attachment) => {
    try {
      const blob = await fetchAttachmentBlob(att);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = att.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast({
        title: "Erro ao baixar anexo",
        description: "Tente novamente em instantes.",
        variant: "destructive",
      });
    }
  }, [fetchAttachmentBlob, toast]);

  type MessageAttachment = {
    id: number;
    messageId: number;
    ticketId: number;
    filename: string;
    mimeType: string;
    size: number;
    createdAt: string;
  };

  const messageAttachmentApiUrl = useCallback((messageId: number, attachmentId: number) => {
    return `/api/tickets/${ticketId}/messages/${messageId}/attachments/${attachmentId}`;
  }, [ticketId]);

  const fetchMessageAttachmentBlob = useCallback(async (messageId: number, att: MessageAttachment) => {
    const resp = await fetch(messageAttachmentApiUrl(messageId, att.id), {
      headers: { Authorization: `Bearer ${localStorage.getItem("ti_support_token")}` },
    });
    if (!resp.ok) throw new Error("Falha ao baixar anexo");
    return resp.blob();
  }, [messageAttachmentApiUrl]);

  const downloadMessageAttachment = useCallback(async (messageId: number, att: MessageAttachment) => {
    try {
      const blob = await fetchMessageAttachmentBlob(messageId, att);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = att.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast({
        title: "Erro ao baixar anexo",
        description: "Tente novamente em instantes.",
        variant: "destructive",
      });
    }
  }, [fetchMessageAttachmentBlob, toast]);

  const viewMessageAttachment = useCallback(async (messageId: number, att: MessageAttachment) => {
    try {
      const blob = await fetchMessageAttachmentBlob(messageId, att);
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      toast({
        title: "Erro ao visualizar anexo",
        description: "Tente novamente em instantes.",
        variant: "destructive",
      });
    }
  }, [fetchMessageAttachmentBlob, toast]);

  const uploadTicketAttachments = useCallback(async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (uploadingAttachments) return;
    const selected = Array.from(files);
    const problems: string[] = [];
    const accepted = selected.filter((f) => {
      const check = checkAttachmentFile(f);
      if (!check.ok) problems.push(check.message);
      return check.ok;
    });
    if (accepted.length > 3) {
      problems.push(`Máximo de 3 arquivos por envio; ${accepted.length - 3} arquivo(s) ignorado(s).`);
      accepted.length = 3;
    }
    if (problems.length > 0) {
      toast({ title: "Alguns arquivos não foram aceitos", description: problems.join(" "), variant: "destructive" });
    }
    if (accepted.length === 0) return;
    setUploadingAttachments(true);
    try {
      const form = new FormData();
      accepted.forEach((f) => form.append("files", f, f.name));
      const totalBytes = accepted.reduce((sum, f) => sum + f.size, 0);
      setAttachmentsProgress({ loaded: 0, total: totalBytes, percent: 0 });
      await uploadFormData({
        url: `/api/tickets/${ticketId}/attachments`,
        form,
        totalBytes,
        onProgress: setAttachmentsProgress,
      });
      await queryClient.invalidateQueries({ queryKey: getGetTicketQueryKey(ticketId) });
      if (canManageRole) {
        customFetch<TicketAuditLog[]>(`/api/tickets/${ticketId}/audit`)
          .then((r) => setAuditLogs(Array.isArray(r) ? r : []))
          .catch(() => null);
      }
      toast({
        title: "Anexo(s) enviado(s) com sucesso",
        description: `${accepted.length} arquivo(s) verificado(s) e anexado(s) ao chamado.`,
      });
    } catch (e: any) {
      toast({
        title: "Falha ao enviar anexos",
        description: e?.message || "Não foi possível concluir a operação.",
        variant: "destructive",
      });
    } finally {
      setUploadingAttachments(false);
      setAttachmentsProgress(null);
    }
  }, [uploadingAttachments, ticketId, queryClient, toast, canManageRole]);

  const deleteTicketAttachment = useCallback(async (att: Attachment) => {
    if (deletingAttachmentId != null) return;
    setDeletingAttachmentId(att.id);
    try {
      const token = localStorage.getItem("ti_support_token");
      const resp = await fetchWithTimeout(`/api/tickets/${ticketId}/attachments/${att.id}`, {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      }, 20_000);
      if (!resp.ok && resp.status !== 204) {
        const text = await resp.text();
        let data: any = null;
        try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
        throw new Error(data?.error || "Não foi possível remover o anexo.");
      }
      await queryClient.invalidateQueries({ queryKey: getGetTicketQueryKey(ticketId) });
      if (canManageRole) {
        customFetch<TicketAuditLog[]>(`/api/tickets/${ticketId}/audit`)
          .then((r) => setAuditLogs(Array.isArray(r) ? r : []))
          .catch(() => null);
      }
      toast({ title: "Anexo removido" });
    } catch (e: any) {
      toast({
        title: "Falha ao remover anexo",
        description: e?.message || "Não foi possível concluir a operação.",
        variant: "destructive",
      });
    } finally {
      setDeletingAttachmentId(null);
    }
  }, [deletingAttachmentId, ticketId, queryClient, toast, canManageRole]);

  const openPreview = useCallback(async (att: Attachment) => {
    setPreviewAtt(att);
    setTextPreview("");
    setPreviewOpen(true);
    try {
      if (att.mimeType === "text/plain") {
        const resp = await fetch(attachmentApiUrl(att), {
          headers: { Authorization: `Bearer ${localStorage.getItem("ti_support_token")}` },
        });
        setTextPreview(resp.ok ? await resp.text() : "Não foi possível carregar a prévia do arquivo.");
        return;
      }

      if (att.mimeType.startsWith("image/") || att.mimeType === "application/pdf") {
        const blob = await fetchAttachmentBlob(att);
        const url = URL.createObjectURL(blob);
        setPreviewUrl(url);
      }
    } catch {
      setTextPreview("Não foi possível carregar a prévia do arquivo.");
    }
  }, [attachmentApiUrl, fetchAttachmentBlob]);

  useEffect(() => {
    if (!ticket) return;
    if (isEditingDetails) return;
    setDetailsType(ticket.type);
    setDetailsPriority(ticket.priority);
    setDetailsDueAt(toDatetimeLocalValue(ticket.dueAt ?? null));
    setDetailsUf(ticket.uf);
    setDetailsMunicipality(ticket.municipality);
    setDetailsEstablishment(ticket.establishment ?? "");
    setDetailsHardwareSubtype(ticket.hardwareSubtype ?? "");
  }, [ticket, isEditingDetails, toDatetimeLocalValue]);

  // So inicializa os campos de edicao QUANDO o modo de edicao comeca - nao a
  // cada vez que "ticket" muda. Antes esse efeito tinha "ticket" nas deps e
  // rodava de novo toda vez que a query de GET /tickets/:id revalidava em
  // background (ex: refetchOnWindowFocus do react-query, disparado ao voltar
  // o foco pra aba depois de alternar de janela/app) - isso sobrescrevia
  // silenciosamente tudo que o usuario tinha acabado de digitar/selecionar
  // no formulario de "Detalhes do chamado" (tipo, prioridade, prazo, UF,
  // municipio, estabelecimento, subtipo de hardware) e tambem o responsavel/
  // motivo de atribuicao, voltando pros valores antigos do servidor. Usamos
  // um ref com o ticket mais recente pra ainda pegar os dados atuais no
  // instante em que a edicao comeca, sem re-sincronizar enquanto o usuario
  // esta editando.
  useEffect(() => {
    if (!isEditingDetails) return;
    if (skipDetailsInitRef.current) {
      // Entramos em modo de edicao porque um rascunho persistido foi
      // restaurado (ver usePersistedDraft abaixo) - os campos ja vieram
      // certos de la, nao buscar os valores atuais do servidor por cima.
      skipDetailsInitRef.current = false;
      return;
    }
    const t = ticketRef.current;
    if (!t) return;
    setDetailsType(t.type);
    setDetailsPriority(t.priority);
    setDetailsDueAt(toDatetimeLocalValue(t.dueAt ?? null));
    setDetailsUf(t.uf);
    setDetailsMunicipality(t.municipality);
    setDetailsEstablishment(t.establishment ?? "");
    setDetailsHardwareSubtype(t.hardwareSubtype ?? "");
    setSelectedAssigneeId(t.assignedToId ? String(t.assignedToId) : "");
    setAssignReason("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditingDetails, toDatetimeLocalValue]);

  useEffect(() => {
    if (!isEditingDetails) return;
    const uf = detailsUf.trim().toUpperCase();
    if (!uf) {
      setMunicipalityOptions([]);
      setDetailsMunicipality("");
      return;
    }

    const cached = getCachedMunicipalities(uf);
    if (cached.length > 0) {
      setMunicipalityOptions(cached);
      if (detailsMunicipality && !cached.includes(detailsMunicipality)) {
        setDetailsMunicipality("");
      }
    }

    if (typeof navigator !== "undefined" && !navigator.onLine && cached.length > 0) {
      return;
    }

    let cancelled = false;
    setIsLoadingMunicipalities(true);
    fetchMunicipalitiesByUf(uf)
      .then((data) => {
        if (cancelled) return;
        setMunicipalityOptions(data);
        if (detailsMunicipality && !data.includes(detailsMunicipality)) {
          setDetailsMunicipality("");
        }
      })
      .catch(() => {
        if (cancelled) return;
      })
      .finally(() => {
        if (cancelled) return;
        setIsLoadingMunicipalities(false);
      });
    return () => { cancelled = true; };
  }, [isEditingDetails, detailsUf, detailsMunicipality]);

  const buildPersistedState = useCallback((): TicketDetailPersistedState => ({
    ticketId,
    scrollY: typeof window !== "undefined" ? window.scrollY : null,
    focusedMessageId,
    draftMessage: draftHtml,
    selectedAssigneeId,
    assignReason,
    previewAttachmentId: previewOpen && previewAtt ? previewAtt.id : null,
    isEditingDetails,
    detailsType,
    detailsPriority,
    detailsDueAt,
    detailsUf,
    detailsMunicipality,
    detailsEstablishment,
    detailsHardwareSubtype,
  }), [
    ticketId, focusedMessageId, draftHtml, selectedAssigneeId, assignReason, previewOpen, previewAtt,
    isEditingDetails, detailsType, detailsPriority, detailsDueAt, detailsUf, detailsMunicipality,
    detailsEstablishment, detailsHardwareSubtype,
  ]);

  const applyPersisted = useCallback((next: TicketDetailPersistedState) => {
    if (next.ticketId !== ticketId) return;
    setDraftHtml(next.draftMessage || "");
    setSelectedAssigneeId(next.selectedAssigneeId || "");
    setAssignReason(next.assignReason || "");
    setFocusedMessageId(next.focusedMessageId ?? null);
    if (next.isEditingDetails) {
      skipDetailsInitRef.current = true;
      setDetailsType(next.detailsType);
      setDetailsPriority(next.detailsPriority);
      setDetailsDueAt(next.detailsDueAt || "");
      setDetailsUf(next.detailsUf || "");
      setDetailsMunicipality(next.detailsMunicipality || "");
      setDetailsEstablishment(next.detailsEstablishment || "");
      setDetailsHardwareSubtype(next.detailsHardwareSubtype || "");
    }
    setIsEditingDetails(Boolean(next.isEditingDetails));
    pendingRestoreRef.current = next;
    pendingPreviewAttachmentIdRef.current = next.previewAttachmentId ?? null;
    restoreInFlightRef.current = true;
    restoreLoopStartedRef.current = false;
  }, [ticketId]);

  // Camada unica de persistencia temporaria (src/hooks/use-persisted-draft.ts)
  // para todos os campos acima - substitui o antigo mecanismo ad hoc
  // (localStorage + visibilitychange + beforeunload escritos a mao aqui) por
  // um hook generico e reaproveitavel por qualquer tela. Cobre "trocar de
  // janela/app e voltar" (save no hidden, restore no visible), fechar/
  // recarregar a aba (beforeunload) e tambem navegar para outro chamado sem
  // a tela desmontar (restoreKey: ticketId).
  const { save: saveNow, clear: clearTicketDetailDraft } = usePersistedDraft<TicketDetailPersistedState>({
    key: TICKET_DETAIL_STATE_KEY,
    actorUserId: user?.id,
    get: buildPersistedState,
    apply: applyPersisted,
    matches: (data) => data.ticketId === ticketId,
    restoreKey: ticketId,
    shouldConfirmUnload: () => Boolean(isEditorAlive(editor) && editor.getText().trim()) || messageFilesRef.current.length > 0,
  });

  useEffect(() => {
    if (!isEditorAlive(editor)) return;
    const state = pendingRestoreRef.current;
    if (!state) return;
    if (state.ticketId !== ticketId) return;
    const next = state.draftMessage || "<p></p>";
    if (editor.getHTML() === next) return;
    editor.commands.setContent(next);
  }, [editor, ticketId]);

  const attemptRestoreUi = useCallback(() => {
    if (restoreLoopStartedRef.current) return;
    if (!restoreInFlightRef.current) return;
    const initial = pendingRestoreRef.current;
    if (!initial) return;

    restoreLoopStartedRef.current = true;
    const start = performance.now();
    const run = () => {
      const state = pendingRestoreRef.current;
      if (!state) {
        restoreInFlightRef.current = false;
        restoreLoopStartedRef.current = false;
        return;
      }

      if (state.scrollY != null) {
        window.scrollTo({ top: state.scrollY, behavior: "auto" });
      }

      let focusDone = true;
      if (state.focusedMessageId) {
        const el = document.getElementById(`ticket_msg_${state.focusedMessageId}`);
        if (el) {
          el.scrollIntoView({ behavior: "auto", block: "center" });
          setFocusedMessageId(state.focusedMessageId);
        } else {
          focusDone = false;
        }
      }

      const elapsed = performance.now() - start;
      const scrollDone = state.scrollY == null || Math.abs(window.scrollY - state.scrollY) <= 2;
      if ((scrollDone && focusDone) || elapsed >= 500) {
        restoreInFlightRef.current = false;
        restoreLoopStartedRef.current = false;
        return;
      }
      requestAnimationFrame(run);
    };

    requestAnimationFrame(run);
  }, []);

  useEffect(() => {
    if (!restoreInFlightRef.current) return;
    if (!ticket) return;
    attemptRestoreUi();
  }, [ticket, messages, attemptRestoreUi]);

  useEffect(() => {
    if (!ticket) return;
    const attId = pendingPreviewAttachmentIdRef.current;
    if (!attId) return;
    const attachments = (ticket.attachments ?? []) as Attachment[];
    const att = attachments.find((a) => a.id === attId);
    if (!att) return;
    pendingPreviewAttachmentIdRef.current = null;
    openPreview(att);
  }, [ticket, openPreview]);

  useEffect(() => {
    if (!user) return;
    const id = setTimeout(() => saveNow(), 200);
    return () => clearTimeout(id);
  }, [
    user, ticketId, draftHtml, selectedAssigneeId, assignReason, focusedMessageId, previewOpen, previewAtt,
    isEditingDetails, detailsType, detailsPriority, detailsDueAt, detailsUf, detailsMunicipality,
    detailsEstablishment, detailsHardwareSubtype, saveNow,
  ]);

  const handleUpdateStatus = (status: TicketStatus) => {
    const requiresAssignee =
      status === TicketStatus.IN_PROGRESS
      || status === TicketStatus.AWAITING_CUSTOMER
      || status === TicketStatus.IN_DEVELOPMENT
      || status === TicketStatus.RESOLVED
      || status === TicketStatus.CLOSED;
    if (requiresAssignee && !hasValidAssignee) {
      toast({ title: "Atribua um responsável (Admin/Coordenador/Analista) antes de alterar o status.", variant: "destructive" });
      return;
    }
    if (status === TicketStatus.RESOLVED) {
      setResolveMessage("");
      setResolveConfirmOpen(true);
      return;
    }
    updateMutation.mutate(
      { id: ticketId, data: { status } },
      {
        onSuccess: (data) => {
          queryClient.setQueryData(getGetTicketQueryKey(ticketId), data);
          if (canManageRole) {
            customFetch<TicketAuditLog[]>(`/api/tickets/${ticketId}/audit`)
              .then((rows) => setAuditLogs(Array.isArray(rows) ? rows : []))
              .catch(() => null);
          }
          toast({ title: "Status atualizado com sucesso" });
        }
      }
    );
  };

  const addMessageFiles = useCallback((files: FileList | null) => {
    if (!files || files.length === 0) return;
    let invalid = 0;
    let tooBig = 0;
    let tooMany = 0;

    setMessageFiles((prev) => {
      const next = [...prev];
      for (const f of Array.from(files)) {
        if (next.length >= 5) {
          tooMany += 1;
          debugTicketMessages("file_rejected", { reason: "too_many", name: f.name, size: f.size, type: f.type });
          continue;
        }
        const check = checkAttachmentFile(f);
        if (!check.ok) {
          if (check.reason === "size") tooBig += 1;
          else invalid += 1;
          debugTicketMessages("file_rejected", { reason: check.reason, name: f.name, size: f.size, type: f.type });
          continue;
        }
        const url = URL.createObjectURL(f);
        next.push({ file: f, url });
        debugTicketMessages("file_added", { name: f.name, size: f.size, type: f.type });
      }
      return next;
    });

    if (invalid > 0 || tooBig > 0 || tooMany > 0) {
      const parts: string[] = [];
      if (invalid > 0) parts.push(`${invalid} arquivo(s) com tipo não permitido ou vazio`);
      if (tooBig > 0) parts.push(`${tooBig} arquivo(s) acima de ${ATTACHMENT_MAX_FILE_SIZE / (1024 * 1024)} MB`);
      if (tooMany > 0) parts.push(`limite de 5 anexos atingido`);
      toast({
        title: "Alguns anexos não foram adicionados",
        description: parts.join(", ") + ".",
        variant: "destructive",
      });
    }
  }, [debugTicketMessages, toast]);

  const removeMessageFile = useCallback((idx: number) => {
    setMessageFiles((prev) => {
      const row = prev[idx];
      if (row?.url) URL.revokeObjectURL(row.url);
      return prev.filter((_, i) => i !== idx);
    });
  }, []);

  const handleSendMessage = async () => {
    if (sendingMessage) return;
    if (!canCreateTicketMessageUI({ canInteract: true, status: ticket?.status })) {
      toast({
        title: "Chamado finalizado",
        description: "Não é possível adicionar interações em chamados resolvidos ou concluídos.",
        variant: "destructive",
      });
      return;
    }

    const liveEditor = isEditorAlive(editor) ? editor : null;
    const html = liveEditor?.getHTML() ?? "";
    const text = liveEditor?.getText().trim() ?? "";
    if (!text && messageFiles.length === 0) return;

    setSendingMessage(true);
    try {
      const token = localStorage.getItem("ti_support_token");
      const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
      debugTicketMessages("send_start", {
        hasFiles: messageFiles.length > 0,
        fileCount: messageFiles.length,
        files: messageFiles.map((f) => ({ name: f.file.name, size: f.file.size, type: f.file.type })),
        textLen: text.length,
        htmlLen: html.length,
      });

      const hasRichFormatting =
        /<(strong|b|em|i|u|s|del|ul|ol|li|a|blockquote|pre|code|span|h[1-6])\b/i.test(html);
      const sendFormat = hasRichFormatting ? "HTML" : "PLAIN";
      const sendMessage = sendFormat === "PLAIN" ? (liveEditor?.getText() ?? "") : html;

      const sentFileCount = messageFiles.length;
      let sentMessageId: number | null = null;
      const resp = messageFiles.length > 0
        ? await (async () => {
          const form = new FormData();
          form.append("format", sendFormat);
          form.append("message", sendMessage);
          messageFiles.forEach((f) => form.append("files", f.file, f.file.name));
          // XHR com progresso e tempo-limite proporcional ao tamanho (fetch não informa progresso de envio).
          const totalBytes = messageFiles.reduce((sum, f) => sum + f.file.size, 0);
          setMessageUploadProgress({ loaded: 0, total: totalBytes, percent: 0 });
          try {
            const created = await uploadFormData<{ id?: number }>({
              url: `/api/tickets/${ticketId}/messages`,
              form,
              totalBytes,
              onProgress: setMessageUploadProgress,
            });
            sentMessageId = typeof created?.id === "number" ? created.id : null;
          } finally {
            setMessageUploadProgress(null);
          }
          debugTicketMessages("send_response", { ok: true, mode: "multipart" });
          return new Response(null, { status: 204 });
        })()
        : await fetchWithTimeout(`/api/tickets/${ticketId}/messages`, {
          method: "POST",
          headers: {
            ...(headers ?? {}),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ format: sendFormat, message: sendMessage }),
        }, 20_000);
      if (messageFiles.length === 0) {
        debugTicketMessages("send_response", { status: resp.status, ok: resp.ok, mode: "json" });
      }
      if (!resp.ok) {
        const raw = await resp.text();
        let data: any = null;
        try { data = raw ? JSON.parse(raw) : null; } catch { data = { raw }; }
        const errorMessage = typeof data?.error === "string"
          ? data.error
          : Array.isArray(data)
            ? JSON.stringify(data, null, 2)
            : "Não foi possível enviar a mensagem.";
        debugTicketMessages("send_error_body", { status: resp.status, body: data ?? raw });
        throw new Error(errorMessage);
      }
      if (sentMessageId === null && resp.status === 201) {
        const created = await resp.clone().json().catch(() => null) as { id?: unknown } | null;
        sentMessageId = typeof created?.id === "number" ? created.id : null;
      }

      await queryClient.invalidateQueries({ queryKey: getListMessagesQueryKey(ticketId) });
      await queryClient.invalidateQueries({ queryKey: getGetTicketQueryKey(ticketId) });
      if (canManageRole) {
        customFetch<TicketAuditLog[]>(`/api/tickets/${ticketId}/audit`)
          .then((data) => setAuditLogs(Array.isArray(data) ? data : []))
          .catch(() => null);
      }

      messageFiles.forEach((f) => URL.revokeObjectURL(f.url));
      setMessageFiles([]);
      setShowEmojiPicker(false);
      if (isEditorAlive(editor)) editor.commands.clearContent(true);
      setDraftHtml("");
      clearTicketDetailDraft();
      if (submitForReview) {
        setSubmitForReview(false);
        if (sentMessageId === null) {
          toast({ title: "Mensagem enviada", description: "Não foi possível enviar a resposta para revisão. Tente de novo pela base de conhecimento.", variant: "destructive" });
        } else {
          submitMessageForReview(sentMessageId)
            .then(() => toast({ title: "Resposta enviada para revisão", description: "Ela entra na base de conhecimento depois da aprovação de um Administrador." }))
            .catch((err) => toast({ title: "Mensagem enviada, mas não foi para revisão", description: qrErrorMessage(err, "Tente novamente."), variant: "destructive" }));
        }
      }
      if (insertedTemplateIdsRef.current.size > 0) {
        sendQuickReplyEvent({ ticketId, event: "SENT", templateIds: [...insertedTemplateIdsRef.current] });
        insertedTemplateIdsRef.current = new Set();
      }
      if (sentFileCount > 0) {
        toast({
          title: "Mensagem enviada",
          description: `${sentFileCount} anexo(s) verificado(s) e enviado(s) com sucesso.`,
        });
      }
    } catch (e: any) {
      debugTicketMessages("send_exception", { message: e?.message, stack: e?.stack });
      toast({
        title: "Falha ao enviar mensagem",
        description: e?.message || "Tente novamente em instantes.",
        variant: "destructive",
      });
    } finally {
      setSendingMessage(false);
      debugTicketMessages("send_end");
    }
  };

  const handleResolve = async () => {
    if (!hasValidAssignee) {
      toast({ title: "Atribua um responsável (Admin/Coordenador/Analista) antes de resolver o chamado.", variant: "destructive" });
      return;
    }
    const text = resolveMessage.trim();
    if (text.length === 0) {
      toast({ title: "Mensagem obrigatória para resolver", variant: "destructive" });
      return;
    }
    if (text.length > 2000) {
      toast({ title: "Mensagem muito longa (máx. 2000)", variant: "destructive" });
      return;
    }
    try {
      const updated = await customFetch<any>(`/api/tickets/${ticketId}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      });
      queryClient.setQueryData(getGetTicketQueryKey(ticketId), updated);
      queryClient.invalidateQueries({ queryKey: getListMessagesQueryKey(ticketId) });
      if (canManageRole) {
        customFetch<TicketAuditLog[]>(`/api/tickets/${ticketId}/audit`)
          .then((rows) => setAuditLogs(Array.isArray(rows) ? rows : []))
          .catch(() => null);
      }
      setResolveConfirmOpen(false);
      setResolveMessage("");
      toast({ title: "Chamado marcado como resolvido" });
    } catch (e: any) {
      toast({
        title: "Falha ao resolver chamado",
        description: e?.data?.error || e?.message || "Não foi possível concluir a operação.",
        variant: "destructive",
      });
    }
  };

  const handleSubmitRating = () => {
    if (!ticket) return;
    const parsed = CreateRatingSchema.safeParse({
      rating,
      reason_low_rating: reasonLowRating,
      comment,
    });
    if (!parsed.success) {
      toast({
        title: "Dados inválidos",
        description: parsed.error.issues[0]?.message ?? "Revise os campos e tente novamente.",
        variant: "destructive",
      });
      return;
    }

    rateMutation.mutate(
      { ticketId, data: parsed.data },
      {
        onSuccess: () => {
          setRatingModalOpen(false);
          toast({ title: "Avaliação enviada com sucesso!" });
        },
        onError: (e: any) => {
          toast({
            title: "Falha ao enviar avaliação",
            description: e?.data?.error || e?.message || "Não foi possível concluir a operação.",
            variant: "destructive",
          });
        },
      },
    );
  };

  const handleAssignToMe = () => {
    if (!user) return;
    assignMutation.mutate(
      { id: ticketId, data: { assignedToId: user.id, reason: "Atribuição manual para o próprio usuário" } },
      {
        onSuccess: (data) => {
          queryClient.setQueryData(getGetTicketQueryKey(ticketId), data);
          if (canManageRole) {
            customFetch<TicketAuditLog[]>(`/api/tickets/${ticketId}/audit`)
              .then((rows) => setAuditLogs(Array.isArray(rows) ? rows : []))
              .catch(() => null);
          }
          toast({ title: "Chamado atribuído a você" });
        }
      }
    );
  };

  const handleReassign = () => {
    const assigneeId = Number(selectedAssigneeId);
    if (!Number.isInteger(assigneeId) || assigneeId <= 0) {
      toast({ title: "Selecione o novo responsável", variant: "destructive" });
      return;
    }
    if (assignReason.trim().length < 3) {
      toast({ title: "Informe o motivo da reatribuição (mínimo 3 caracteres)", variant: "destructive" });
      return;
    }

    assignMutation.mutate(
      { id: ticketId, data: { assignedToId: assigneeId, reason: assignReason.trim() } },
      {
        onSuccess: (data) => {
          queryClient.setQueryData(getGetTicketQueryKey(ticketId), data);
          queryClient.invalidateQueries({ queryKey: getListMessagesQueryKey(ticketId) });
          if (canManageRole) {
            customFetch<TicketAuditLog[]>(`/api/tickets/${ticketId}/audit`)
              .then((rows) => setAuditLogs(Array.isArray(rows) ? rows : []))
              .catch(() => null);
          }
          setAssignReason("");
          setSelectedAssigneeId("");
          toast({ title: "Responsável substituído com sucesso" });
        },
        onError: (error: any) => {
          toast({
            title: "Falha ao reatribuir",
            description: error?.data?.error || "Não foi possível concluir a reatribuição.",
            variant: "destructive",
          });
        },
      },
    );
  };

  if (!Number.isFinite(ticketId) || ticketId <= 0) {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" asChild>
            <Link href="/chamados">
              <ArrowLeft className="w-5 h-5" />
            </Link>
          </Button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Chamado inválido</h1>
            <p className="text-muted-foreground text-sm mt-1">O ID do chamado não é válido.</p>
          </div>
        </div>
      </div>
    );
  }

  if (isError) {
    const message = (error as any)?.message || "Não foi possível carregar o chamado.";
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" asChild>
            <Link href="/chamados">
              <ArrowLeft className="w-5 h-5" />
            </Link>
          </Button>
          <div className="flex-1">
            <h1 className="text-2xl font-bold tracking-tight">Erro ao carregar chamado</h1>
            <p className="text-muted-foreground text-sm mt-1">{message}</p>
          </div>
        </div>
        <Card>
          <CardContent className="pt-6 space-y-3">
            <p className="text-sm">
              Possíveis causas: API fora do ar, falta de permissão, ou banco desatualizado (migrations pendentes).
            </p>
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline">
                <Link href="/chamados">Voltar</Link>
              </Button>
              <Button
                type="button"
                onClick={() => queryClient.invalidateQueries({ queryKey: getGetTicketQueryKey(ticketId) })}
              >
                Tentar novamente
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (isLoading || !ticket) {
    return (
      <div className="flex justify-center py-12">
        <div className="animate-spin w-8 h-8 border-4 border-primary border-t-transparent rounded-full" />
      </div>
    );
  }

  const collaborators = (ticket.collaborators as CollaboratorRef[] | undefined) ?? [];
  const collaboratorIdSet = new Set(collaborators.map((c) => c.id));

  const canManage = canManageRole;
  const isCreator = ticket.createdById === user?.id;
  const isAdminViewer = user?.role === UserRole.ADMIN;
  const isSelfAssigned = isCreator && ticket.assignedToId != null && ticket.assignedToId === user?.id;
  const canRateThisTicket = canRateResolvedTicket({
    userId: user?.id,
    createdById: ticket.createdById,
    assignedToId: ticket.assignedToId,
    status: ticket.status,
    alreadyRated: Boolean(ratingData),
  });
  const ratingReason = (ratingData as { reasonLowRating?: string | null } | undefined)?.reasonLowRating ?? null;
  const isAdminOrAnalyst = user?.role === UserRole.ADMIN || user?.role === UserRole.ANALYST;
  const ownerHasCoordinator = ticket.ownerHasCoordinator !== false;
  const closedAt = new Date(ticket.updatedAt).getTime();
  const withinReopenWindow = Number.isFinite(closedAt) && (Date.now() - closedAt) <= 24 * 60 * 60 * 1000;
  const canReopenClosed = ticket.status !== TicketStatus.CLOSED || (isAdminOrAnalyst && withinReopenWindow);
  const canInteractTicket =
    ticket.createdById === user?.id
    || ticket.assignedToId === user?.id
    || (user?.id != null && collaboratorIdSet.has(user.id))
    || isAdminOrAnalyst;
  const canSendNewMessage = canCreateTicketMessageUI({ canInteract: canInteractTicket, status: ticket.status });
  const canAssignTicket = canManageRole && (isAdminOrAnalyst || ticket.assignedToId == null || ticket.assignedToId === user?.id);
  const hasValidAssignee = Boolean(
    ticket.assignedToId
    && ticket.assignedTo
    && (
      ticket.assignedTo.role === UserRole.ADMIN
      || ticket.assignedTo.role === UserRole.ANALYST
      || ticket.assignedTo.role === UserRole.COORDINATOR
    )
  );

  // Candidatos a colaborador: equipe de suporte ativa, sem quem já colabora nem o responsável atual.
  const availableCollaborators = filterUsersByQuery(
    sortUsersByName(
      assignableUsers.filter((u) => !collaboratorIdSet.has(u.id) && u.id !== ticket.assignedToId),
    ),
    collaboratorQuery,
  );
  const isCurrentUserCollaborator = user?.id != null && collaboratorIdSet.has(user.id);

  const selectedSet = new Set(selectedCollaboratorIds);
  const selectedCollaborators = assignableUsers.filter((u) => selectedSet.has(u.id));

  const addCollaborators = async () => {
    if (!canManageRole) {
      toast({ title: "Sem permissão", variant: "destructive" });
      return;
    }
    if (selectedCollaboratorIds.length === 0) {
      toast({ title: "Selecione ao menos um colaborador", variant: "destructive" });
      return;
    }
    try {
      const rows = await customFetch<CollaboratorRef[]>(`/api/tickets/${ticketId}/collaborators`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userIds: selectedCollaboratorIds }),
      });
      queryClient.setQueryData(getGetTicketQueryKey(ticketId), (prev: any) => prev ? ({ ...prev, collaborators: rows }) : prev);
      if (canManageRole) {
        customFetch<TicketAuditLog[]>(`/api/tickets/${ticketId}/audit`)
          .then((r) => setAuditLogs(Array.isArray(r) ? r : []))
          .catch(() => null);
      }
      setSelectedCollaboratorIds([]);
      setCollaboratorQuery("");
      setCollaboratorOpen(false);
      toast({ title: "Colaboradores adicionados com sucesso" });
    } catch (e: any) {
      toast({
        title: "Falha ao adicionar colaboradores",
        description: e?.data?.error || e?.message || "Não foi possível concluir a operação.",
        variant: "destructive",
      });
    }
  };

  const removeCollaborator = async (collaborator: CollaboratorRef) => {
    if (!canManageRole) {
      toast({ title: "Sem permissão", variant: "destructive" });
      return;
    }
    try {
      await customFetch<{ ok: boolean }>(`/api/tickets/${ticketId}/collaborators/${collaborator.id}`, { method: "DELETE" });
      queryClient.setQueryData(getGetTicketQueryKey(ticketId), (prev: any) => {
        if (!prev) return prev;
        const prevList = Array.isArray(prev.collaborators) ? prev.collaborators : [];
        return { ...prev, collaborators: prevList.filter((c: any) => c?.id !== collaborator.id) };
      });
      if (canManageRole) {
        customFetch<TicketAuditLog[]>(`/api/tickets/${ticketId}/audit`)
          .then((r) => setAuditLogs(Array.isArray(r) ? r : []))
          .catch(() => null);
      }
      toast({ title: "Colaborador removido" });
    } catch (e: any) {
      toast({
        title: "Falha ao remover colaborador",
        description: e?.data?.error || e?.message || "Não foi possível concluir a operação.",
        variant: "destructive",
      });
    }
  };

  const auditTypeLabel = (type: string) => {
    if (type === "MANUAL_ASSIGN") return "Atribuição manual";
    if (type === "AUTO_ASSIGN") return "Atribuição automática";
    if (type === "MESSAGE_SENT") return "Mensagem enviada";
    if (type === "ATTACHMENT_ADDED") return "Anexo adicionado";
    if (type === "ATTACHMENT_REMOVED") return "Anexo removido";
    if (type === "TICKET_UPDATED") return "Ticket atualizado";
    if (type === "COLLABORATOR_ADDED") return "Colaborador adicionado";
    if (type === "COLLABORATOR_REMOVED") return "Colaborador removido";
    return type;
  };

  const auditDetailLabel = (l: TicketAuditLog) => {
    if (l.type !== "COLLABORATOR_ADDED" && l.type !== "COLLABORATOR_REMOVED") return null;
    if (!l.detail) return null;
    try {
      const parsed = JSON.parse(l.detail) as { collaboratorUserId?: number };
      const id = parsed?.collaboratorUserId;
      if (!id) return l.detail;
      const name = collaborators.find((c) => c.id === id)?.name || assignableUsers.find((u) => u.id === id)?.name;
      return name ? `${name} (#${id})` : `#${id}`;
    } catch {
      return l.detail;
    }
  };


  const handleSaveDetails = async () => {
    if (savingDetails) return;
    if (!detailsUf) {
      toast({ title: "Selecione a UF", variant: "destructive" });
      return;
    }
    if (!detailsMunicipality) {
      toast({ title: "Selecione o município", variant: "destructive" });
      return;
    }

    const nextAssigneeId = selectedAssigneeId ? Number(selectedAssigneeId) : null;
    const currentAssigneeId = ticket.assignedToId ?? null;

    if (isEditingDetails && canAssignTicket && nextAssigneeId !== currentAssigneeId) {
      if (!nextAssigneeId || !Number.isInteger(nextAssigneeId)) {
        toast({ title: "Selecione o responsável", variant: "destructive" });
        return;
      }
      if (assignReason.trim().length < 3) {
        toast({ title: "Informe o motivo da alteração do responsável (mínimo 3 caracteres)", variant: "destructive" });
        return;
      }
    }

    const dueAtIso =
      detailsDueAt.trim() === ""
        ? null
        : (() => {
          const d = new Date(detailsDueAt);
          return Number.isFinite(d.getTime()) ? d.toISOString() : null;
        })();
    if (detailsDueAt.trim() !== "" && !dueAtIso) {
      toast({ title: "Prazo inválido", variant: "destructive" });
      return;
    }

    setSavingDetails(true);
    try {
      if (canAssignTicket && nextAssigneeId !== currentAssigneeId && nextAssigneeId) {
        await new Promise<void>((resolve, reject) => {
          assignMutation.mutate(
            { id: ticketId, data: { assignedToId: nextAssigneeId, reason: assignReason.trim() } },
            {
              onSuccess: (data) => {
                queryClient.setQueryData(getGetTicketQueryKey(ticketId), data);
                resolve();
              },
              onError: (err) => reject(err),
            },
          );
        });
      }

      const updated = await customFetch<any>(`/api/tickets/${ticketId}/details`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: detailsType,
          priority: detailsPriority,
          dueAt: dueAtIso,
          uf: detailsUf,
          municipality: detailsMunicipality,
          establishment: detailsEstablishment || null,
          hardwareSubtype: detailsType === "HARDWARE" ? (detailsHardwareSubtype || null) : null,
        }),
      });
      queryClient.setQueryData(getGetTicketQueryKey(ticketId), updated);
      if (canManageRole) {
        const rows = await customFetch<TicketAuditLog[]>(`/api/tickets/${ticketId}/audit`);
        setAuditLogs(Array.isArray(rows) ? rows : []);
      }
      toast({ title: "Detalhes atualizados com sucesso" });
      setIsEditingDetails(false);
      clearTicketDetailDraft();
    } catch (e: any) {
      toast({
        title: "Falha ao atualizar detalhes",
        description: e?.data?.error || e?.message || "Não foi possível salvar as alterações.",
        variant: "destructive",
      });
    } finally {
      setSavingDetails(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <AlertDialog open={resolveConfirmOpen} onOpenChange={setResolveConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Marcar como resolvido</AlertDialogTitle>
            <AlertDialogDescription>
              Para concluir o chamado, informe a solução implementada. Esta mensagem ficará no histórico do chamado.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <Textarea
              value={resolveMessage}
              onChange={(e) => setResolveMessage(e.target.value.slice(0, 2000))}
              placeholder="Descreva a solução aplicada..."
              rows={4}
            />
            <p className="text-xs text-muted-foreground text-right">{resolveMessage.length}/2000</p>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleResolve();
              }}
            >
              Confirmar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" asChild>
          <Link href="/chamados">
            <ArrowLeft className="w-5 h-5" />
          </Link>
        </Button>
        <div className="flex-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight">#{ticket.id} - {ticket.title}</h1>
            <StatusBadge status={ticket.status} />
            {!ownerHasCoordinator ? (
              <Badge variant="outline" className="border-amber-400/60 text-amber-700 bg-amber-50">
                Sem coordenador
              </Badge>
            ) : null}
            {ticket.createdBy?.role === UserRole.GESTOR ? (
              <Badge variant="outline" className="border-indigo-300/60 text-indigo-700 bg-indigo-50">
                Chamado do Gestor associado
              </Badge>
            ) : null}
          </div>
          <p className="text-muted-foreground text-sm mt-1">
            Aberto por {ticket.createdBy.name} em {format(new Date(ticket.createdAt), "dd/MM/yyyy HH:mm", { locale: ptBR })}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => window.open(`/chamados/${ticket.id}/comprovante`, "_blank", "noopener,noreferrer")}
        >
          <Printer className="mr-2 h-4 w-4" />
          Comprovante
        </Button>
        {canManage && (
          <div className="flex gap-2">
            {!ticket.assignedToId && ticket.status !== TicketStatus.CLOSED && (
               <Button variant="secondary" onClick={handleAssignToMe} disabled={assignMutation.isPending}>
                 Atribuir a mim
               </Button>
            )}
            {canInteractTicket ? (
              <Select value={ticket.status} onValueChange={(v) => handleUpdateStatus(v as TicketStatus)} disabled={!hasValidAssignee}>
                <SelectTrigger className="w-[180px]">
                  <SelectValue placeholder="Atualizar status" />
                </SelectTrigger>
                <SelectContent>
                  {canReopenClosed ? <SelectItem value={TicketStatus.OPEN}>Aberto</SelectItem> : null}
                  {canReopenClosed ? <SelectItem value={TicketStatus.IN_PROGRESS}>Em Andamento</SelectItem> : null}
                  {canReopenClosed ? <SelectItem value={TicketStatus.AWAITING_CUSTOMER}>Aguardando Cliente</SelectItem> : null}
                  {canReopenClosed ? <SelectItem value={TicketStatus.IN_DEVELOPMENT}>Em Desenvolvimento</SelectItem> : null}
                  {canReopenClosed ? <SelectItem value={TicketStatus.RESOLVED}>Resolvido</SelectItem> : null}
                  <SelectItem value={TicketStatus.CLOSED}>Cancelado</SelectItem>
                </SelectContent>
              </Select>
            ) : null}
          </div>
        )}
      </div>
      {ticket.status === TicketStatus.CLOSED && !canReopenClosed && canManage ? (
        <p className="text-xs text-muted-foreground">
          Reabertura permitida apenas para Admin/Analista em até 24h após o cancelamento.
        </p>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Descrição do Problema</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="whitespace-pre-wrap text-sm">{ticket.description}</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Interações</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {messages?.length ? (
                <div className="space-y-4">
                  {messages.map((msg) => {
                    const isMe = msg.senderId === user?.id;
                    const avatarName = isMe ? (user?.name ?? "Você") : msg.sender.name;
                    const avatarUserId = msg.sender?.id ?? msg.senderId;
                    const msgFormat = (msg as any).format ?? "PLAIN";
                    const msgAttachments = ((msg as any).attachments ?? []) as MessageAttachment[];
                    return (
                      <div
                        key={msg.id}
                        id={`ticket_msg_${msg.id}`}
                        className={cn("flex gap-3", isMe ? "flex-row-reverse" : "flex-row")}
                        onClick={() => setFocusedMessageId(msg.id)}
                      >
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <div className="shrink-0">
                              <UserAvatar userId={avatarUserId} name={avatarName} />
                            </div>
                          </TooltipTrigger>
                          <TooltipContent>
                            <span>{avatarName}</span>
                          </TooltipContent>
                        </Tooltip>
                        <div className={cn("flex flex-col max-w-[80%]", isMe ? "items-end" : "items-start")}>
                          <div className="flex items-baseline gap-2 mb-1">
                            <span className="text-xs font-medium">{isMe ? "Você" : msg.sender.name}</span>
                            <span className="text-[10px] text-muted-foreground">{format(new Date(msg.createdAt), "dd/MM HH:mm")}</span>
                          </div>
                          <div className={cn(
                            "px-4 py-2 rounded-2xl text-sm whitespace-pre-wrap",
                            focusedMessageId === msg.id ? "ring-2 ring-primary/40 ring-offset-2 ring-offset-background" : null,
                            isMe ? "bg-primary text-primary-foreground rounded-tr-sm" : "bg-muted text-foreground rounded-tl-sm"
                          )}>
                            {msgFormat === "HTML" ? (
                              <div
                                className={cn("prose prose-sm max-w-none prose-a:underline prose-a:underline-offset-2", isMe ? "prose-invert" : null)}
                                dangerouslySetInnerHTML={{ __html: String((msg as any).message || "") }}
                              />
                            ) : (
                              <span className="whitespace-pre-wrap">{msg.message}</span>
                            )}

                            {msgAttachments.length > 0 ? (
                              <div className={cn("mt-2 pt-2 border-t border-border/40 space-y-1", isMe ? "border-primary-foreground/20" : null)}>
                                {msgAttachments.map((att) => (
                                  <div key={att.id} className="flex items-center justify-between gap-2">
                                    <span className="text-[11px] truncate">
                                      {att.filename}
                                    </span>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="h-7 w-7"
                                        onClick={() => viewMessageAttachment(msg.id, att)}
                                      >
                                        <Eye className="h-4 w-4" />
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="h-7 w-7"
                                        onClick={() => downloadMessageAttachment(msg.id, att)}
                                      >
                                        <Download className="h-4 w-4" />
                                      </Button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center py-8 text-muted-foreground text-sm">
                  Nenhuma mensagem registrada.
                </div>
              )}

              {!canInteractTicket ? (
                <p className="text-xs text-muted-foreground">
                  Apenas o criador do ticket, colaboradores, o responsável atual e perfis Administrador/Analista podem enviar mensagens. Você pode visualizar este chamado.
                </p>
              ) : null}

              {canInteractTicket ? (
                <div className="mt-4 pt-4 border-t space-y-2">
                  {!canSendNewMessage ? (
                    <p className="text-xs text-muted-foreground">
                      Este chamado está finalizado e não aceita novas interações.
                    </p>
                  ) : null}
                  {canSendNewMessage && user?.role && QR_STAFF_ROLES.includes(user.role) ? (
                    <TicketQuickReplies
                      ticketId={ticket.id}
                      editor={isEditorAlive(editor) ? editor : null}
                      variables={{
                        solicitante: (ticket.createdBy?.name ?? "").split(" ")[0] ?? "",
                        chamado_id: String(ticket.id),
                        unidade: ticket.establishment ?? "",
                        responsavel: (user?.name ?? "").split(" ")[0] ?? "",
                        municipio: [ticket.municipality, ticket.uf].filter(Boolean).join("/"),
                      }}
                      onTemplateInserted={(id) => insertedTemplateIdsRef.current.add(id)}
                    />
                  ) : null}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-1">
                      <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Negrito" onClick={() => editor?.chain().focus().toggleBold().run()} disabled={!canSendNewMessage || !editor}>
                        <Bold className="h-4 w-4" />
                      </Button>
                      <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Itálico" onClick={() => editor?.chain().focus().toggleItalic().run()} disabled={!canSendNewMessage || !editor}>
                        <Italic className="h-4 w-4" />
                      </Button>
                      <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Sublinhado" onClick={() => editor?.chain().focus().toggleUnderline().run()} disabled={!canSendNewMessage || !editor}>
                        <UnderlineIcon className="h-4 w-4" />
                      </Button>
                      <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Tachado" onClick={() => editor?.chain().focus().toggleStrike().run()} disabled={!canSendNewMessage || !editor}>
                        <Strikethrough className="h-4 w-4" />
                      </Button>
                      <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Lista" onClick={() => editor?.chain().focus().toggleBulletList().run()} disabled={!canSendNewMessage || !editor}>
                        <List className="h-4 w-4" />
                      </Button>
                      <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Lista numerada" onClick={() => editor?.chain().focus().toggleOrderedList().run()} disabled={!canSendNewMessage || !editor}>
                        <ListOrdered className="h-4 w-4" />
                      </Button>
                      <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Citação" onClick={() => editor?.chain().focus().toggleBlockquote().run()} disabled={!canSendNewMessage || !editor}>
                        <Quote className="h-4 w-4" />
                      </Button>
                      <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Código" onClick={() => editor?.chain().focus().toggleCodeBlock().run()} disabled={!canSendNewMessage || !editor}>
                        <Code className="h-4 w-4" />
                      </Button>

                      <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Alinhar à esquerda" onClick={() => editor?.chain().focus().setTextAlign("left").run()} disabled={!canSendNewMessage || !editor}>
                        <AlignLeft className="h-4 w-4" />
                      </Button>
                      <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Centralizar" onClick={() => editor?.chain().focus().setTextAlign("center").run()} disabled={!canSendNewMessage || !editor}>
                        <AlignCenter className="h-4 w-4" />
                      </Button>
                      <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Alinhar à direita" onClick={() => editor?.chain().focus().setTextAlign("right").run()} disabled={!canSendNewMessage || !editor}>
                        <AlignRight className="h-4 w-4" />
                      </Button>
                      <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Justificar" onClick={() => editor?.chain().focus().setTextAlign("justify").run()} disabled={!canSendNewMessage || !editor}>
                        <AlignJustify className="h-4 w-4" />
                      </Button>

                      <Select
                        value=""
                        onValueChange={(v) => {
                          if (!editor) return;
                          if (v === "__unset__") {
                            editor.chain().focus().unsetMark("textStyle").run();
                            return;
                          }
                          editor.chain().focus().setMark("textStyle", { fontSize: v }).run();
                        }}
                        disabled={!canSendNewMessage || !editor}
                      >
                        <SelectTrigger className="h-8 w-[120px]">
                          <SelectValue placeholder="Fonte" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="12px">12px</SelectItem>
                          <SelectItem value="14px">14px</SelectItem>
                          <SelectItem value="16px">16px</SelectItem>
                          <SelectItem value="18px">18px</SelectItem>
                          <SelectItem value="__unset__">Padrão</SelectItem>
                        </SelectContent>
                      </Select>

                      <Select
                        value=""
                        onValueChange={(v) => {
                          if (!editor) return;
                          if (v === "__unset__") {
                            editor.chain().focus().unsetColor().run();
                            return;
                          }
                          editor.chain().focus().setColor(v).run();
                        }}
                        disabled={!canSendNewMessage || !editor}
                      >
                        <SelectTrigger className="h-8 w-[140px]">
                          <SelectValue placeholder="Cor" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="#111827">Preto</SelectItem>
                          <SelectItem value="#1d4ed8">Azul</SelectItem>
                          <SelectItem value="#b91c1c">Vermelho</SelectItem>
                          <SelectItem value="#047857">Verde</SelectItem>
                          <SelectItem value="__unset__">Padrão</SelectItem>
                        </SelectContent>
                      </Select>

                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-8 w-8"
                        aria-label="Inserir link"
                        disabled={!canSendNewMessage || !editor}
                        onClick={() => {
                          if (!editor) return;
                          const url = window.prompt("Informe a URL (http/https):") || "";
                          if (!url.trim()) return;
                          try {
                            const u = new URL(url);
                            if (!(u.protocol === "http:" || u.protocol === "https:")) throw new Error("invalid");
                          } catch {
                            toast({ title: "URL inválida", variant: "destructive" });
                            return;
                          }
                          editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
                        }}
                      >
                        <Link2 className="h-4 w-4" />
                      </Button>

                      <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Desfazer" onClick={() => editor?.chain().focus().undo().run()} disabled={!canSendNewMessage || !editor?.can().undo()}>
                        <Undo2 className="h-4 w-4" />
                      </Button>
                      <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Refazer" onClick={() => editor?.chain().focus().redo().run()} disabled={!canSendNewMessage || !editor?.can().redo()}>
                        <Redo2 className="h-4 w-4" />
                      </Button>

                      <Popover open={showEmojiPicker} onOpenChange={setShowEmojiPicker}>
                        <PopoverTrigger asChild>
                          <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Emojis" disabled={!canSendNewMessage || !editor}>
                            <Smile className="h-4 w-4" />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="p-0 w-[320px]" align="start">
                          <Suspense fallback={<div className="p-3 flex items-center justify-center"><Spinner /></div>}>
                            <EmojiPicker
                              onEmojiClick={(emoji: EmojiClickData) => {
                                editor?.chain().focus().insertContent(emoji.emoji).run();
                              }}
                              searchDisabled={false}
                              skinTonesDisabled={false}
                              lazyLoadEmojis
                            />
                          </Suspense>
                        </PopoverContent>
                      </Popover>

                      <input
                        ref={messageFileInputRef}
                        type="file"
                        className="hidden"
                        multiple
                        accept={ATTACHMENT_ACCEPT}
                        onChange={(e) => {
                          addMessageFiles(e.target.files);
                          e.currentTarget.value = "";
                        }}
                        disabled={!canSendNewMessage}
                      />
                      <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Anexar arquivos" onClick={() => messageFileInputRef.current?.click()} disabled={!canSendNewMessage}>
                        <Paperclip className="h-4 w-4" />
                      </Button>
                    </div>

                    <div>
                      <EditorContent
                        editor={editor}
                        onKeyDown={(e) => {
                          if (!canSendNewMessage) return;
                          if (!editor) return;
                          if (e.ctrlKey && e.altKey) {
                            const map: Record<string, string> = { "1": "👍", "2": "✅", "3": "❗", "4": "🙏", "5": "🎉" };
                            const emoji = map[e.key];
                            if (emoji) {
                              e.preventDefault();
                              editor.chain().focus().insertContent(emoji).run();
                            }
                          }
                          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                            e.preventDefault();
                            void handleSendMessage();
                          }
                        }}
                      />
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Atalhos: Ctrl+B (negrito), Ctrl+I (itálico), Ctrl+Alt+1..5 (emojis), Ctrl+Enter (enviar).
                      </p>
                      {canSendNewMessage ? (
                        <SpellcheckPanel
                          className="mt-2"
                          disabled={sendingMessage}
                          getText={getEditorPlainText}
                          applySuggestion={applyEditorSuggestion}
                        />
                      ) : null}
                    </div>

                    {messageFiles.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {messageFiles.map((row, idx) => {
                          const isImage = row.file.type.startsWith("image/");
                          return (
                            <div key={`${row.file.name}-${idx}`} className="flex items-center gap-2 rounded-md border p-2">
                              <div className="h-10 w-10 rounded bg-muted flex items-center justify-center overflow-hidden">
                                {isImage ? (
                                  <img src={row.url} alt={row.file.name} className="h-full w-full object-cover" />
                                ) : (
                                  <FileText className="h-5 w-5 text-muted-foreground" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-medium truncate">{row.file.name}</p>
                                <p className="text-[11px] text-muted-foreground">{Math.ceil(row.file.size / 1024)} KB</p>
                              </div>
                              <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="Remover anexo" onClick={() => removeMessageFile(idx)}>
                                <X className="h-4 w-4" />
                              </Button>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}

                    <div className="flex flex-wrap items-center justify-end gap-3">
                      {user?.role && QR_STAFF_ROLES.includes(user.role) ? (
                        <label className="mr-auto flex items-center gap-2 text-sm text-muted-foreground cursor-pointer" title="A resposta também vai para aprovação e, se aprovada, entra na base de conhecimento.">
                          <Checkbox
                            checked={submitForReview}
                            onCheckedChange={(v) => setSubmitForReview(v === true)}
                            disabled={!canSendNewMessage || sendingMessage}
                            aria-label="Enviar para revisão"
                          />
                          Enviar para revisão <span className="hidden sm:inline">(base de conhecimento)</span>
                        </label>
                      ) : null}
                      <Button
                        onClick={() => void handleSendMessage()}
                        disabled={
                          !canSendNewMessage
                          || sendingMessage
                          || (!(isEditorAlive(editor) && editor.getText().trim()) && messageFiles.length === 0)
                        }
                      >
                        {sendingMessage ? <Spinner /> : <Send className="mr-2 h-4 w-4" />}
                        {messageUploadProgress
                          ? messageUploadProgress.percent >= 100 ? "Verificando..." : `Enviando... ${messageUploadProgress.percent}%`
                          : "Enviar"}
                      </Button>
                    </div>
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-lg">Detalhes</CardTitle>
              {canManageRole ? (
                <div className="flex items-center gap-2">
                  {!isEditingDetails ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => setIsEditingDetails(true)}>
                      <Pencil className="mr-2 size-4" />
                      Editar
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setIsEditingDetails(false);
                          clearTicketDetailDraft();
                        }}
                        disabled={savingDetails}
                      >
                        <X className="mr-2 size-4" />
                        Cancelar
                      </Button>
                      <Button type="button" size="sm" onClick={handleSaveDetails} disabled={savingDetails}>
                        <Save className="mr-2 size-4" />
                        Salvar
                      </Button>
                    </>
                  )}
                </div>
              ) : null}
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div>
                <span className="text-muted-foreground block mb-1">Tipo</span>
                {!isEditingDetails ? (
                  <TypeBadge type={ticket.type} />
                ) : (
                  <Select value={detailsType} onValueChange={(v) => setDetailsType(v as TicketType)} disabled={savingDetails}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="SOFTWARE">Sistema</SelectItem>
                      <SelectItem value="HARDWARE">Equipamentos</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </div>

              {!isEditingDetails && ticket.hardwareSubtype ? (
                <div>
                  <span className="text-muted-foreground block mb-1">Subcategoria</span>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                    {ticket.hardwareSubtype}
                  </span>
                </div>
              ) : null}

              {isEditingDetails && detailsType === "HARDWARE" ? (
                <div>
                  <span className="text-muted-foreground block mb-1">Subcategoria</span>
                  <Input
                    value={detailsHardwareSubtype}
                    onChange={(e) => setDetailsHardwareSubtype(e.target.value)}
                    placeholder="Ex: Impressora, Notebook..."
                    disabled={savingDetails}
                  />
                </div>
              ) : null}

              <div>
                <span className="text-muted-foreground block mb-1">Prioridade</span>
                {!isEditingDetails ? (
                  <PriorityBadge priority={ticket.priority} />
                ) : (
                  <Select value={detailsPriority} onValueChange={(v) => setDetailsPriority(v as TicketPriority)} disabled={savingDetails}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="LOW">Baixa</SelectItem>
                      <SelectItem value="MEDIUM">Média</SelectItem>
                      <SelectItem value="HIGH">Alta</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </div>

              <div>
                <span className="text-muted-foreground block mb-1">Prazo</span>
                {!isEditingDetails ? (
                  <p className="font-medium">
                    {ticket.dueAt
                      ? format(new Date(ticket.dueAt), "dd/MM/yyyy HH:mm", { locale: ptBR })
                      : "Não definido"}
                  </p>
                ) : (
                  <Input
                    type="datetime-local"
                    value={detailsDueAt}
                    onChange={(e) => setDetailsDueAt(e.target.value)}
                    disabled={savingDetails}
                  />
                )}
              </div>

              <div>
                <span className="text-muted-foreground block mb-1">Localidade</span>
                {!isEditingDetails ? (
                  <p className="font-medium">{ticket.municipality} - {ticket.uf}</p>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Select value={detailsUf} onValueChange={(v) => setDetailsUf(v)} disabled={savingDetails}>
                      <SelectTrigger>
                        <SelectValue placeholder="UF" />
                      </SelectTrigger>
                      <SelectContent>
                        {UFS.map((uf) => (
                          <SelectItem key={uf} value={uf}>{uf}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <MunicipalityCombobox
                      uf={detailsUf}
                      value={detailsMunicipality}
                      options={municipalityOptions}
                      loading={isLoadingMunicipalities}
                      disabled={savingDetails || !detailsUf}
                      onChange={setDetailsMunicipality}
                    />
                  </div>
                )}
              </div>

              <div>
                <span className="text-muted-foreground block mb-1">Estabelecimento / Unidade</span>
                {!isEditingDetails ? (
                  <p className="font-medium">{ticket.establishment || "Não informado"}</p>
                ) : (
                  <Input
                    value={detailsEstablishment}
                    onChange={(e) => setDetailsEstablishment(e.target.value)}
                    placeholder="Ex: Hospital Municipal..."
                    disabled={savingDetails}
                  />
                )}
              </div>

              <div>
                <span className="text-muted-foreground block mb-1">Responsável</span>
                {!isEditingDetails ? (
                  <p className="font-medium">{ticket.assignedTo ? ticket.assignedTo.name : "Não atribuído"}</p>
                ) : (
                  <div className="space-y-2">
                    <AssigneePicker
                      users={assignableUsers}
                      value={selectedAssigneeId}
                      onChange={setSelectedAssigneeId}
                      currentAssigneeId={ticket.assignedToId ?? null}
                      disabled={savingDetails || !canAssignTicket}
                      placeholder={canAssignTicket ? "Selecione o responsável" : "Sem permissão"}
                    />
                    {canAssignTicket ? (
                      <div>
                        <Textarea
                          value={assignReason}
                          onChange={(e) => setAssignReason(e.target.value.slice(0, 500))}
                          placeholder="Motivo da alteração do responsável"
                          rows={3}
                          disabled={savingDetails}
                        />
                        <p className="text-xs text-muted-foreground text-right">{assignReason.length}/500</p>
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Para alterar o responsável, o chamado precisa estar sem responsável ou atribuído a você.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {canManageRole || collaborators.length > 0 ? (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-lg">Colaboradores</CardTitle>
                {canManageRole ? (
                  <>
                  <Popover open={collaboratorOpen} onOpenChange={setCollaboratorOpen}>
                    <PopoverTrigger asChild>
                      <Button type="button" variant="outline" size="sm" disabled={savingDetails}>
                        <UserPlus className="mr-2 size-4" />
                        Adicionar
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent
                      align="end"
                      className="w-[360px] p-0"
                      onOpenAutoFocus={(e) => {
                        // Foca a busca sem rolar a página (evita o "pulo" da tela ao abrir).
                        e.preventDefault();
                        (e.target as HTMLElement | null)?.querySelector?.("input")?.focus({ preventScroll: true });
                      }}
                    >
                      <Command shouldFilter={false}>
                        <CommandInput
                          value={collaboratorQuery}
                          onValueChange={setCollaboratorQuery}
                          placeholder="Buscar usuário..."
                          inputMode="search"
                          enterKeyHint="search"
                          autoCorrect="off"
                          autoCapitalize="words"
                          spellCheck={false}
                          className="h-11 text-base sm:h-10 sm:text-sm"
                        />
                        <CommandList className="max-h-[45vh] touch-pan-y overscroll-contain sm:max-h-72">
                          <CommandEmpty>Nenhum usuário encontrado.</CommandEmpty>
                          <CommandGroup>
                            {availableCollaborators.map((u) => {
                              const selected = selectedCollaboratorIds.includes(u.id);
                              return (
                                <CommandItem
                                  key={u.id}
                                  value={`${u.name} ${u.email}`}
                                  onSelect={() => {
                                    setSelectedCollaboratorIds((prev) => {
                                      if (prev.includes(u.id)) return prev.filter((id) => id !== u.id);
                                      return [...prev, u.id];
                                    });
                                  }}
                                  className="min-h-11 text-sm sm:min-h-9"
                                >
                                  <Check className={cn("mr-2 size-4", selected ? "opacity-100" : "opacity-0")} />
                                  <span className="min-w-0 flex-1">
                                    <span className="block truncate">{u.name}</span>
                                    <span className="block truncate text-xs text-muted-foreground">
                                      {getRoleLabel(u.role)} • {u.assignedOpenTickets} em aberto
                                    </span>
                                  </span>
                                </CommandItem>
                              );
                            })}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                      <div className="border-t p-3 space-y-2">
                        {selectedCollaborators.length > 0 ? (
                          <div className="flex flex-wrap gap-2">
                            {selectedCollaborators.map((u) => (
                              <Badge key={u.id} variant="secondary">
                                {u.name}
                              </Badge>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">Selecione usuários para adicionar como colaboradores.</p>
                        )}
                        <Button
                          type="button"
                          className="w-full"
                          disabled={selectedCollaboratorIds.length === 0}
                          onClick={() => {
                            // Fecha a lista e abre a confirmação. A confirmação fica FORA do Popover:
                            // antes ela era filha do Popover e sumia junto com ele ao fechar (o clique "piscava").
                            setCollaboratorOpen(false);
                            setConfirmAddCollaboratorsOpen(true);
                          }}
                        >
                          Confirmar adição ({selectedCollaboratorIds.length})
                        </Button>
                      </div>
                    </PopoverContent>
                  </Popover>
                  <AlertDialog open={confirmAddCollaboratorsOpen} onOpenChange={setConfirmAddCollaboratorsOpen}>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Adicionar colaboradores</AlertDialogTitle>
                        <AlertDialogDescription>
                          Esta ação adiciona {selectedCollaboratorIds.length} colaborador(es) ao chamado #{ticket.id}.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      {selectedCollaborators.length > 0 ? (
                        <div className="text-sm space-y-1">
                          {selectedCollaborators.map((u) => (
                            <div key={u.id} className="flex items-center justify-between gap-2">
                              <span className="truncate">{u.name}</span>
                              <span className="text-xs text-muted-foreground shrink-0">{getRoleLabel(u.role)}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction
                          onClick={() => {
                            void addCollaborators();
                          }}
                        >
                          Adicionar
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                  </>
                ) : null}
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {isCurrentUserCollaborator ? (
                  <p className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
                    Você é colaborador deste chamado: pode enviar mensagens e anexos, acompanhar o atendimento
                    e receber os avisos por e-mail.
                  </p>
                ) : null}
                {collaborators.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Nenhum colaborador adicionado.
                    {canManageRole ? " Adicione alguém da equipe para ajudar na resolução; a pessoa poderá interagir no chamado e receberá os avisos por e-mail." : ""}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {collaborators.map((c) => (
                      <div key={c.id} className="flex items-center justify-between gap-2 rounded-md border p-2">
                        <div className="min-w-0">
                          <p className="font-medium truncate">{c.name}</p>
                          <p className="text-xs text-muted-foreground truncate">{c.email} • {getRoleLabel(c.role)}</p>
                        </div>
                        {canManageRole ? (
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            onClick={() => setPendingRemoveCollaborator(c)}
                            aria-label="Remover colaborador"
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}

                <AlertDialog open={!!pendingRemoveCollaborator} onOpenChange={(open) => { if (!open) setPendingRemoveCollaborator(null); }}>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Remover colaborador</AlertDialogTitle>
                      <AlertDialogDescription>
                        Remover {pendingRemoveCollaborator?.name ?? "o colaborador"} do chamado #{ticket.id}?
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel onClick={() => setPendingRemoveCollaborator(null)}>Cancelar</AlertDialogCancel>
                      <AlertDialogAction
                        onClick={() => {
                          if (!pendingRemoveCollaborator) return;
                          const target = pendingRemoveCollaborator;
                          setPendingRemoveCollaborator(null);
                          void removeCollaborator(target);
                        }}
                      >
                        Remover
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </CardContent>
            </Card>
          ) : null}

          {canAssignTicket ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Substituir Atribuição</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="rounded-md border p-3 text-sm">
                  <p className="text-xs text-muted-foreground">Ticket</p>
                  <p className="font-medium">#{ticket.id} — {ticket.title}</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Responsável atual: {ticket.assignedTo?.name ?? "Não atribuído"}
                  </p>
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="ticket_new_assignee">Novo responsável</label>
                  <AssigneePicker
                    id="ticket_new_assignee"
                    users={assignableUsers}
                    value={selectedAssigneeId}
                    onChange={setSelectedAssigneeId}
                    currentAssigneeId={ticket.assignedToId ?? null}
                    placeholder="Selecione o novo responsável"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">Motivo da reatribuição</label>
                  <Textarea
                    value={assignReason}
                    onChange={(e) => setAssignReason(e.target.value)}
                    placeholder="Descreva o motivo da reatribuição"
                    maxLength={500}
                    rows={3}
                  />
                  <p className="text-xs text-muted-foreground text-right">{assignReason.length}/500</p>
                </div>
                <AlertDialog open={reassignConfirmOpen} onOpenChange={setReassignConfirmOpen}>
                  <AlertDialogTrigger asChild>
                    <Button
                      type="button"
                      disabled={assignMutation.isPending || ticket.status === TicketStatus.CLOSED}
                      className="w-full"
                    >
                      {assignMutation.isPending ? "Salvando..." : "Confirmar substituição"}
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Confirmar reatribuição</AlertDialogTitle>
                      <AlertDialogDescription>
                        Esta ação altera o responsável do chamado #{ticket.id}.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancelar</AlertDialogCancel>
                      <AlertDialogAction
                        onClick={() => {
                          handleReassign();
                        }}
                      >
                        Confirmar
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
                {ticket.status === TicketStatus.CLOSED ? (
                  <p className="text-xs text-muted-foreground">Tickets cancelados não podem ser reatribuídos.</p>
                ) : null}
              </CardContent>
            </Card>
          ) : null}


          {/* Attachments */}
          {(((ticket.attachments?.length ?? 0) > 0) || canInteractTicket) && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <Paperclip className="h-4 w-4" />
                  Anexos ({ticket.attachments?.length ?? 0})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {canInteractTicket ? (
                  <div className="rounded-lg border bg-muted/20 p-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-sm font-semibold">Adicionar anexos</p>
                        <p className="text-xs text-muted-foreground">Máx. 3 arquivos • {ATTACHMENT_MAX_FILE_SIZE / (1024 * 1024)} MB cada</p>
                        <p className="text-[11px] text-muted-foreground">Aceitos: {ATTACHMENT_TYPES_LABEL}</p>
                      </div>
                      <Input
                        type="file"
                        multiple
                        accept={ATTACHMENT_ACCEPT}
                        disabled={uploadingAttachments}
                        onChange={(e) => {
                          void uploadTicketAttachments(e.target.files);
                          e.currentTarget.value = "";
                        }}
                      />
                    </div>
                    {uploadingAttachments ? (
                      <div className="mt-2 space-y-1" role="status" aria-live="polite">
                        <div className="flex justify-between text-xs text-muted-foreground">
                          <span>{(attachmentsProgress?.percent ?? 0) >= 100 ? "Verificando anexos no servidor..." : "Enviando anexos..."}</span>
                          <span className="tabular-nums">{attachmentsProgress?.percent ?? 0}%</span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                          <div className="h-full bg-primary transition-[width] duration-300" style={{ width: `${attachmentsProgress?.percent ?? 0}%` }} />
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {(ticket.attachments?.length ?? 0) === 0 ? (
                  <p className="text-sm text-muted-foreground">Nenhum anexo.</p>
                ) : (
                  <div className="space-y-2">
                    {(ticket.attachments ?? []).map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center gap-3 rounded-lg border bg-muted/30 p-3 hover:bg-muted/60 transition-colors group"
                      >
                        <div className="h-10 w-10 rounded bg-primary/10 flex items-center justify-center shrink-0">
                          {att.mimeType.startsWith("image/")
                            ? <span className="text-lg">🖼️</span>
                            : att.mimeType === "application/pdf"
                              ? <FileText className="h-5 w-5 text-red-500" />
                              : <Paperclip className="h-5 w-5 text-primary" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium truncate">{att.filename}</p>
                          <p className="text-xs text-muted-foreground">{formatBytes(att.size)}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Button type="button" variant="outline" size="icon" onClick={() => openPreview(att)} aria-label="Visualizar anexo">
                            <Eye className="h-4 w-4" />
                          </Button>
                          <button
                            type="button"
                            onClick={() => downloadAttachment(att)}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-input bg-background shadow-sm hover:bg-muted/50 tap-target"
                            aria-label="Baixar anexo"
                          >
                            <Download className="h-4 w-4 text-muted-foreground group-hover:text-primary" />
                          </button>
                          {canInteractTicket ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              disabled={deletingAttachmentId === att.id}
                              onClick={() => setPendingRemoveAttachment(att)}
                              aria-label="Remover anexo"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          <AlertDialog open={pendingRemoveAttachment != null} onOpenChange={(open) => { if (!open) setPendingRemoveAttachment(null); }}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Remover anexo</AlertDialogTitle>
                <AlertDialogDescription>
                  Remover o anexo {pendingRemoveAttachment?.filename ?? "selecionado"} do chamado #{ticket.id}?
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel onClick={() => setPendingRemoveAttachment(null)}>Cancelar</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    if (!pendingRemoveAttachment) return;
                    const att = pendingRemoveAttachment;
                    setPendingRemoveAttachment(null);
                    void deleteTicketAttachment(att);
                  }}
                >
                  Remover
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          {canManage ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Auditoria</CardTitle>
              </CardHeader>
              <CardContent>
                <Accordion type="single" collapsible className="w-full">
                  <AccordionItem value="audit" className="border-b-0">
                    <AccordionTrigger className="py-2 hover:no-underline">
                      <div className="text-left">
                        <p className="text-sm font-semibold">Histórico de interações e mudanças</p>
                        <p className="text-xs text-muted-foreground">Mensagens, atribuições, reatribuições e colaboradores</p>
                      </div>
                    </AccordionTrigger>
                    <AccordionContent className="pt-2">
                      {auditLoading ? (
                        <div className="flex justify-center py-6">
                          <div className="animate-spin w-6 h-6 border-2 border-primary border-t-transparent rounded-full" />
                        </div>
                      ) : auditError ? (
                        <p className="text-sm text-muted-foreground">{auditError}</p>
                      ) : auditLogs.length === 0 ? (
                        <p className="text-sm text-muted-foreground">Nenhum registro de auditoria.</p>
                      ) : (
                        <div className="space-y-3">
                          {auditLogs.map((l) => (
                            <div key={l.id} className="rounded-lg border p-3 text-sm">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="font-medium">{auditTypeLabel(l.type)}</p>
                                <p className="text-xs text-muted-foreground">
                                  {format(new Date(l.createdAt), "dd/MM/yyyy HH:mm", { locale: ptBR })}
                                </p>
                              </div>
                              <p className="text-xs text-muted-foreground mt-1">
                                {l.actor ? `${l.actor.name} (${l.actor.role})` : "—"}
                              </p>
                              {l.fromAssignedTo || l.toAssignedTo ? (
                                <p className="text-xs mt-2">
                                  Atribuição: {l.fromAssignedTo ? l.fromAssignedTo.name : "—"} → {l.toAssignedTo ? l.toAssignedTo.name : "—"}
                                </p>
                              ) : null}
                              {((l.type === "COLLABORATOR_ADDED" || l.type === "COLLABORATOR_REMOVED") && auditDetailLabel(l)) ? (
                                <p className="text-xs mt-2">
                                  Colaborador: {auditDetailLabel(l)}
                                </p>
                              ) : null}
                              {l.detail && l.type !== "COLLABORATOR_ADDED" && l.type !== "COLLABORATOR_REMOVED" ? (
                                <p className="text-xs text-muted-foreground mt-2 whitespace-pre-wrap break-words">
                                  {l.detail}
                                </p>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      )}
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              </CardContent>
            </Card>
          ) : null}

          {ticket.status === TicketStatus.RESOLVED && (isCreator || isAdminViewer) ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Avaliação</CardTitle>
              </CardHeader>
              <CardContent>
                {ratingData ? (
                  <div className="space-y-2">
                    <div className="flex gap-1">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <Star
                          key={s}
                          className={cn(
                            "w-5 h-5 rounded-sm ring-2 ring-[#87CEEB] ring-offset-1 ring-offset-background",
                            s <= ratingData.score ? "fill-amber-400 text-amber-400" : "text-muted",
                          )}
                        />
                      ))}
                    </div>
                    <p className="text-xs text-muted-foreground">Nota {ratingData.score}/5</p>
                    {ratingReason ? (
                      <p className="text-sm"><span className="font-medium">Motivo:</span> {ratingReason}</p>
                    ) : null}
                    {ratingData.feedback ? (
                      <p className="text-sm italic text-muted-foreground">"{ratingData.feedback}"</p>
                    ) : null}
                    <p className="text-[11px] text-muted-foreground">
                      Avaliação confidencial: visível apenas para quem abriu o chamado e para administradores.
                    </p>
                  </div>
                ) : canRateThisTicket ? (
                  <div className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                      Sua avaliação é confidencial e ajuda a melhorar o atendimento.
                    </p>
                    <Button type="button" className="w-full" onClick={() => setRatingModalOpen(true)} disabled={isLoadingRating}>
                      Avaliar agora
                    </Button>
                  </div>
                ) : isSelfAssigned ? (
                  <p className="text-sm text-muted-foreground">
                    Este atendimento foi feito por você; a autoavaliação não é permitida.
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {isLoadingRating ? "Carregando..." : "Ainda não avaliado por quem abriu o chamado."}
                  </p>
                )}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
      <Dialog
        open={ratingModalOpen && canRateThisTicket}
        onOpenChange={(open) => {
          setRatingModalOpen(open);
          if (!open) {
            setRating(0);
            setReasonLowRating("");
            setComment("");
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Avalie o Atendimento</DialogTitle>
            <p className="text-xs text-muted-foreground">
              Sua avaliação é confidencial: só você e os administradores a veem.
            </p>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex gap-2 justify-center">
              {[1, 2, 3, 4, 5].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setRating(s);
                    if (s > 3) setReasonLowRating("");
                  }}
                  className="hover:scale-110 transition-transform"
                  aria-label={`Dar nota ${s}`}
                >
                  <Star
                    className={cn(
                      "w-9 h-9 rounded-sm ring-2 ring-[#87CEEB] ring-offset-1 ring-offset-background",
                      s <= rating ? "fill-amber-400 text-amber-400" : "text-muted",
                    )}
                  />
                </button>
              ))}
            </div>

            {rating > 0 && rating <= 3 ? (
              <Textarea
                placeholder="Motivo da nota (obrigatório)"
                className="resize-none text-sm"
                value={reasonLowRating}
                onChange={(e) => setReasonLowRating(e.target.value)}
              />
            ) : null}

            <Textarea
              placeholder="Comentário adicional (opcional)"
              className="resize-none text-sm"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />

            <div className="flex gap-2 justify-end">
              <Button type="button" variant="outline" onClick={() => setRatingModalOpen(false)}>
                Cancelar
              </Button>
              <Button
                type="button"
                onClick={handleSubmitRating}
                disabled={
                  rateMutation.isPending
                  || rating <= 0
                  || (rating <= 3 && reasonLowRating.trim().length === 0)
                }
              >
                Enviar
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-w-4xl w-[95vw] p-0 overflow-hidden">
          <div className="p-4 border-b">
            <DialogHeader>
              <DialogTitle className="text-base">{previewAtt?.filename ?? "Pré-visualização"}</DialogTitle>
            </DialogHeader>
          </div>
          <div className="bg-muted/20 p-4">
            {previewAtt ? (
              previewAtt.mimeType.startsWith("image/") ? (
                <img
                  src={previewUrl}
                  alt={previewAtt.filename}
                  className="max-h-[70vh] w-full object-contain rounded-md bg-background"
                />
              ) : previewAtt.mimeType === "application/pdf" ? (
                <iframe
                  title={previewAtt.filename}
                  src={previewUrl}
                  className="w-full h-[70vh] rounded-md bg-background"
                />
              ) : previewAtt.mimeType === "text/plain" ? (
                <pre className="whitespace-pre-wrap break-words text-sm rounded-md bg-background p-4 max-h-[70vh] overflow-auto">
                  {textPreview || "Carregando..."}
                </pre>
              ) : (
                <div className="rounded-md bg-background p-4 text-sm">
                  <p className="text-muted-foreground">
                    Pré-visualização não disponível para este tipo de arquivo. Faça o download para abrir no seu dispositivo.
                  </p>
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={() => previewAtt && downloadAttachment(previewAtt)}
                      className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-muted/50 tap-target"
                    >
                      <Download className="mr-2 h-4 w-4" />
                      Baixar arquivo
                    </button>
                  </div>
                </div>
              )
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
