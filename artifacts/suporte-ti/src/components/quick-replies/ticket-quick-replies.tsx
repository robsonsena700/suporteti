import { useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { BookOpen, Bot, ChevronDown, ChevronUp, Gauge, RefreshCw, Search, Sparkles, ThumbsDown, ThumbsUp, Zap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  QR_CONTEXT_LABEL, getKnowledgeSection, qrErrorMessage, searchKnowledge, sendQuickReplyEvent, useQuickReplyTemplates, useTicketSuggestions,
  type KnowledgeHit,
} from "@/lib/quick-replies";

const COLLAPSE_KEY = "suporteti_qr_panel_collapsed";

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Texto puro -> parágrafos do editor (sem HTML vindo do modelo). */
export function textToEditorHtml(text: string): string {
  return text.trim().split(/\n{2,}/).map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("");
}

function ConfidenceBar({ value, min }: { value: number; min: number }) {
  const tone = value >= 85 ? "bg-emerald-600" : value >= min ? "bg-primary" : "bg-amber-500";
  return (
    <div className="flex items-center gap-2 min-w-[110px]" title={`Confiança ${value}%`}>
      <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden"><div className={cn("h-full rounded-full", tone)} style={{ width: `${value}%` }} /></div>
      <span className="text-xs tabular-nums font-semibold w-9 text-right">{value}%</span>
    </div>
  );
}

function fillVariables(body: string, vars: Record<string, string>): string {
  return body.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (m, k: string) => vars[k.toLowerCase()] || m);
}

export function TicketQuickReplies({ ticketId, editor, variables, onTemplateInserted }: {
  ticketId: number;
  editor: Editor | null;
  /** Dados do chamado para preencher {{variáveis}} de modelos escolhidos na busca. */
  variables: Record<string, string>;
  onTemplateInserted: (templateId: number) => void;
}) {
  const { toast } = useToast();
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(COLLAPSE_KEY) === "1"; } catch { return false; }
  });
  const { data, isLoading, isError, refetch, isFetching } = useTicketSuggestions(ticketId, !collapsed);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<Record<number, "up" | "down">>({});
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [kbHits, setKbHits] = useState<KnowledgeHit[]>([]);
  const templatesQuery = useQuickReplyTemplates(pickerOpen);
  const editorRef = useRef(editor);
  editorRef.current = editor;

  const toggle = () => {
    setCollapsed((c) => {
      try { localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1"); } catch { /* sem armazenamento: só nesta tela */ }
      return !c;
    });
  };

  const insertText = (text: string) => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed) return false;
    const html = textToEditorHtml(text);
    if (!ed.getText().trim()) ed.chain().focus().setContent(html).run();
    else ed.chain().focus("end").insertContent(html).run();
    return true;
  };

  const insertTemplate = (templateId: number, body: string) => {
    if (!insertText(body)) return;
    onTemplateInserted(templateId);
    sendQuickReplyEvent({ ticketId, event: "INSERTED", templateIds: [templateId] });
    toast({ title: "Modelo inserido", description: "Revise e ajuste o texto antes de enviar." });
  };

  const insertSection = async (sectionId: number) => {
    try {
      const s = await getKnowledgeSection(sectionId);
      if (!insertText(s.content)) return;
      sendQuickReplyEvent({ ticketId, event: "INSERTED", sectionId });
      toast({ title: "Trecho da base inserido", description: `Fonte: ${s.documentTitle}. Revise antes de enviar.` });
    } catch (err) {
      toast({ title: "Não foi possível inserir", description: qrErrorMessage(err, ""), variant: "destructive" });
    }
  };

  const suggestions = data?.suggestions ?? [];

  // Atalhos: Alt+1..3 insere a sugestão; "/" no editor vazio abre a busca de modelos.
  useEffect(() => {
    if (collapsed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && ["1", "2", "3"].includes(e.key)) {
        const s = suggestions[Number(e.key) - 1];
        if (s) { e.preventDefault(); insertTemplate(s.templateId, s.body); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => {
    const dom = editor && !editor.isDestroyed ? editor.view.dom : null;
    if (!dom) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && editorRef.current && !editorRef.current.getText().trim()) {
        e.preventDefault();
        setPickerOpen(true);
      }
    };
    dom.addEventListener("keydown", onKey);
    return () => dom.removeEventListener("keydown", onKey);
  }, [editor]);

  useEffect(() => {
    if (!pickerOpen || query.trim().length < 3) { setKbHits([]); return; }
    const ctrl = new AbortController();
    const t = setTimeout(() => { searchKnowledge(query, ctrl.signal).then(setKbHits).catch(() => undefined); }, 300);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [query, pickerOpen]);

  const pickerTemplates = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (templatesQuery.data ?? [])
      .filter((t) => t.active && (!needle || `${t.title} ${t.subject} ${t.keywords.join(" ")}`.toLowerCase().includes(needle)))
      .slice(0, 12);
  }, [templatesQuery.data, query]);

  const rag = data?.rag;
  return (
    <div className="rounded-lg border bg-muted/20" data-testid="quick-replies-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b">
        <button type="button" className="flex items-center gap-2" onClick={toggle} aria-expanded={!collapsed}>
          <Sparkles className="h-4 w-4 text-primary" />
          <span className="text-sm font-semibold">Respostas rápidas</span>
          <span className="text-xs text-muted-foreground hidden sm:inline">sugeridas pela intenção do chamado</span>
          {collapsed ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronUp className="h-4 w-4 text-muted-foreground" />}
        </button>
        {!collapsed && data ? (
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="gap-1 font-normal bg-card" title="Tempo do servidor para calcular as sugestões">
              <Gauge className="h-3 w-3" /> {data.latencyMs < 1000 ? `${data.latencyMs} ms` : `${(data.latencyMs / 1000).toFixed(1)} s`} · meta &lt; 2 s
            </Badge>
            <Badge variant="outline" className={cn("gap-1 font-normal", data.fallback ? "border-amber-400/60 bg-amber-50 text-amber-800" : "bg-card")}>
              <Bot className="h-3 w-3" /> RAG: {rag?.enabled ? (data.fallback ? "consultado" : "standby") : "aguardando integração"}
            </Badge>
            <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Atualizar sugestões" disabled={isFetching} onClick={() => void refetch()}>
              <RefreshCw className={cn("h-3.5 w-3.5", isFetching && "animate-spin")} />
            </Button>
          </div>
        ) : null}
      </div>

      {collapsed ? null : (
        <div className="p-3 space-y-2">
          {isLoading ? <p className="text-xs text-muted-foreground">Analisando o chamado...</p> : null}
          {isError ? <p className="text-xs text-muted-foreground">Sugestões indisponíveis agora. Você pode buscar um modelo abaixo.</p> : null}

          {suggestions.map((s, i) => (
            <div key={s.templateId} className="rounded-md border bg-card p-3">
              <div className="flex flex-wrap items-center gap-3">
                <Kbd className="hidden sm:inline-flex">Alt+{i + 1}</Kbd>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium line-clamp-2">{s.title}</p>
                  <p className="text-[11px] text-muted-foreground">{s.subject} · {QR_CONTEXT_LABEL[s.context]} · intenção: {s.matched.slice(0, 3).join(", ")}</p>
                </div>
                <ConfidenceBar value={s.confidence} min={data?.minConfidence ?? 60} />
                <Button size="sm" onClick={() => insertTemplate(s.templateId, s.body)}><Zap className="mr-1 h-3.5 w-3.5" />Inserir</Button>
                <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Pré-visualizar" aria-expanded={expanded === s.templateId} onClick={() => setExpanded(expanded === s.templateId ? null : s.templateId)}>
                  <ChevronDown className={cn("h-4 w-4 transition-transform", expanded === s.templateId && "rotate-180")} />
                </Button>
              </div>
              {expanded === s.templateId ? (
                <div className="mt-3 space-y-2">
                  <p className="whitespace-pre-wrap rounded bg-muted/50 p-3 text-xs">{s.body}</p>
                  <div className="flex items-center gap-1 text-xs text-muted-foreground">
                    Esta sugestão ajudou?
                    {(["up", "down"] as const).map((v) => (
                      <Button key={v} size="icon" variant={feedback[s.templateId] === v ? "secondary" : "ghost"} className="h-7 w-7" aria-label={v === "up" ? "Útil" : "Não útil"}
                        disabled={!!feedback[s.templateId]}
                        onClick={() => { setFeedback({ ...feedback, [s.templateId]: v }); sendQuickReplyEvent({ ticketId, event: v === "up" ? "FEEDBACK_UP" : "FEEDBACK_DOWN", templateIds: [s.templateId] }); }}>
                        {v === "up" ? <ThumbsUp className="h-3.5 w-3.5" /> : <ThumbsDown className="h-3.5 w-3.5" />}
                      </Button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ))}

          {data?.fallback && rag?.suggestion ? (
            <div className="rounded-md border border-primary/30 bg-primary/5 p-3 space-y-2">
              <div className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-primary" />
                <p className="text-sm font-medium flex-1">Sugestão da IA (RAG) · {Math.round(rag.suggestion.confidence * 100)}%</p>
                <Button size="sm" variant="outline" onClick={() => { if (insertText(rag.suggestion!.answer)) toast({ title: "Sugestão da IA inserida", description: "Confira as informações antes de enviar." }); }}>
                  <Zap className="mr-1 h-3.5 w-3.5" />Inserir
                </Button>
              </div>
              <p className="whitespace-pre-wrap text-xs">{rag.suggestion.answer}</p>
              {rag.suggestion.sources.length ? <p className="text-[11px] text-muted-foreground">Fontes: {rag.suggestion.sources.map((x) => x.title).join("; ")}</p> : null}
            </div>
          ) : null}

          {data?.fallback && !rag?.suggestion ? (
            <div className="rounded-md border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-900 flex gap-3">
              <Bot className="h-5 w-5 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium">Nenhum modelo com confiança ≥ {data.minConfidence}%{data.bestConfidence ? ` (melhor: ${data.bestConfidence}%)` : ""}</p>
                <p className="text-xs mt-0.5">
                  {rag?.enabled
                    ? "O servidor RAG não trouxe resposta a tempo. Responda manualmente ou busque um modelo."
                    : "Quando o servidor RAG estiver ativo, uma resposta gerada por IA aparecerá aqui para revisão. Por enquanto, responda manualmente, use um trecho da base ou busque um modelo."}
                </p>
              </div>
            </div>
          ) : null}

          {data?.knowledge.length ? (
            <div className="rounded-md border bg-card p-3 space-y-1.5">
              <p className="text-xs font-medium flex items-center gap-1"><BookOpen className="h-3.5 w-3.5" />Da base de conhecimento</p>
              {data.knowledge.map((k) => (
                <div key={k.sectionId} className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium truncate">{k.heading}</p>
                    <p className="text-[11px] text-muted-foreground line-clamp-2">{k.documentTitle} — {k.excerpt}</p>
                  </div>
                  <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => void insertSection(k.sectionId)}>Inserir</Button>
                </div>
              ))}
            </div>
          ) : null}

          <Popover open={pickerOpen} onOpenChange={(o) => { setPickerOpen(o); if (!o) setQuery(""); }}>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="w-full justify-start text-muted-foreground font-normal">
                <Search className="mr-2 h-3.5 w-3.5" /> Buscar modelo ou trecho da base... <Kbd className="ml-auto">/</Kbd>
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[--radix-popover-trigger-width] p-2" align="start">
              <Input autoFocus placeholder="Título, assunto ou palavra-chave" value={query} onChange={(e) => setQuery(e.target.value)} className="h-8 mb-2" aria-label="Buscar modelo" />
              <div className="max-h-72 overflow-auto space-y-1">
                {templatesQuery.isLoading ? <p className="text-xs text-muted-foreground p-2">Carregando...</p> : null}
                {pickerTemplates.map((t) => (
                  <button key={t.id} type="button" className="w-full text-left rounded px-2 py-1.5 hover:bg-muted"
                    onClick={() => {
                      setPickerOpen(false);
                      setQuery("");
                      const ready = suggestions.find((s) => s.templateId === t.id);
                      insertTemplate(t.id, ready ? ready.body : fillVariables(t.body, variables));
                    }}>
                    <p className="text-sm">{t.title}</p>
                    <p className="text-[11px] text-muted-foreground">{t.subject} · {QR_CONTEXT_LABEL[t.context]}</p>
                  </button>
                ))}
                {kbHits.length ? <p className="px-2 pt-2 text-[11px] font-medium text-muted-foreground">Base de conhecimento</p> : null}
                {kbHits.map((k) => (
                  <button key={k.sectionId} type="button" className="w-full text-left rounded px-2 py-1.5 hover:bg-muted"
                    onClick={() => { setPickerOpen(false); setQuery(""); void insertSection(k.sectionId); }}>
                    <p className="text-sm">{k.heading}</p>
                    <p className="text-[11px] text-muted-foreground line-clamp-1">{k.documentTitle}</p>
                  </button>
                ))}
                {!templatesQuery.isLoading && pickerTemplates.length === 0 && kbHits.length === 0 ? (
                  <p className="text-xs text-muted-foreground p-2">Nada encontrado{query.trim().length > 0 && query.trim().length < 3 ? " (digite 3+ letras para buscar na base)" : ""}.</p>
                ) : null}
              </div>
            </PopoverContent>
          </Popover>
        </div>
      )}
    </div>
  );
}
