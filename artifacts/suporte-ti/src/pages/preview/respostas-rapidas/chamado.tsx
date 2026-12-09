import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import {
  ArrowLeft, Bot, Check, ChevronDown, Clock, Gauge, Search, Send, Sparkles, ThumbsDown, ThumbsUp, Zap,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PriorityBadge, StatusBadge, TypeBadge } from "@/components/ui/status-badge";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { PrototypeNav } from "./prototype-nav";
import {
  CONFIDENCE_HIGH, CONFIDENCE_MIN, CONTEXT_LABEL, TEMPLATES, fillTemplate, rankSuggestions, type Suggestion,
} from "./data";

const TICKET = {
  id: 1797,
  title: "Impressora de etiquetas não imprime",
  description:
    "Desde ontem a impressora de etiquetas da recepção não imprime. O documento fica na fila e nada sai. Já desliguei e liguei novamente.",
  requester: "Maria Souza",
  unit: "UBS Centro",
  city: "Fortaleza/CE",
};
const NO_MATCH_TEXT = "O sistema fecha sozinho quando tento anexar o laudo do paciente no prontuário.";

const VARS = { solicitante: TICKET.requester, chamado_id: String(TICKET.id), unidade: TICKET.unit, responsavel: "Robson", municipio: TICKET.city };

function ConfidenceBar({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  const tone = value >= CONFIDENCE_HIGH ? "bg-emerald-600" : value >= CONFIDENCE_MIN ? "bg-primary" : "bg-amber-500";
  return (
    <div className="flex items-center gap-2 min-w-[120px]">
      <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden">
        <div className={cn("h-full rounded-full", tone)} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs tabular-nums font-semibold w-9 text-right">{pct}%</span>
    </div>
  );
}

export default function QuickRepliesTicketPreview() {
  const { toast } = useToast();
  const [simulateNoMatch, setSimulateNoMatch] = useState(false);
  const [draft, setDraft] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<Record<number, "up" | "down">>({});
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const editorRef = useRef<HTMLTextAreaElement>(null);

  const sourceText = simulateNoMatch ? NO_MATCH_TEXT : `${TICKET.title} ${TICKET.description}`;
  const { suggestions, latencyMs } = useMemo(() => {
    const t0 = performance.now();
    const list = rankSuggestions(sourceText, TEMPLATES, simulateNoMatch ? "SOFTWARE" : "HARDWARE").slice(0, 3);
    return { suggestions: list, latencyMs: performance.now() - t0 };
  }, [sourceText, simulateNoMatch]);
  const confident = suggestions.filter((s) => s.confidence >= CONFIDENCE_MIN);
  const fallback = confident.length === 0;

  const insert = (s: Suggestion) => {
    const text = fillTemplate(s.template.body, VARS);
    setDraft((d) => (d.trim() ? `${d}\n\n${text}` : text));
    toast({ title: "Modelo inserido", description: "Revise o texto antes de enviar — você pode editar à vontade." });
    requestAnimationFrame(() => editorRef.current?.focus());
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && ["1", "2", "3"].includes(e.key)) {
        const s = confident[Number(e.key) - 1];
        if (s) { e.preventDefault(); insert(s); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const pickerResults = TEMPLATES.filter((t) => t.active && `${t.title} ${t.subject} ${t.keywords.join(" ")}`.toLowerCase().includes(pickerQuery.toLowerCase()));

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <PrototypeNav />

      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" asChild>
          <Link href="/chamados"><ArrowLeft className="w-5 h-5" /></Link>
        </Button>
        <div className="flex-1">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl font-bold tracking-tight">#{TICKET.id} - {TICKET.title}</h1>
            <StatusBadge status="IN_PROGRESS" />
          </div>
          <p className="text-muted-foreground text-sm mt-1">Aberto por {TICKET.requester} em 08/12/2026 09:14</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader><CardTitle className="text-lg">Descrição do Problema</CardTitle></CardHeader>
            <CardContent><p className="whitespace-pre-wrap text-sm">{simulateNoMatch ? NO_MATCH_TEXT : TICKET.description}</p></CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-lg">Interações</CardTitle>
              <div className="flex items-center gap-2">
                <Switch id="sim" checked={simulateNoMatch} onCheckedChange={setSimulateNoMatch} />
                <Label htmlFor="sim" className="text-xs text-muted-foreground">Simular chamado sem correspondência</Label>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-3">
                <div className="h-8 w-8 shrink-0 rounded-full bg-muted flex items-center justify-center text-xs font-semibold">MS</div>
                <div className="flex flex-col items-start max-w-[80%]">
                  <div className="flex items-baseline gap-2 mb-1">
                    <span className="text-xs font-medium">{TICKET.requester}</span>
                    <span className="text-[10px] text-muted-foreground">08/12 09:20</span>
                  </div>
                  <div className="px-4 py-2 rounded-2xl rounded-tl-sm text-sm bg-muted">Continua sem imprimir, as etiquetas dos pacientes estão sendo escritas à mão.</div>
                </div>
              </div>

              {/* ── Respostas Rápidas ─────────────────────────────────────── */}
              <div className="rounded-lg border bg-muted/20">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-primary" />
                    <span className="text-sm font-semibold">Respostas rápidas</span>
                    <span className="text-xs text-muted-foreground">sugeridas pela intenção do chamado</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="gap-1 font-normal bg-card">
                      <Gauge className="h-3 w-3" /> {latencyMs < 1 ? "< 1 ms" : `${latencyMs.toFixed(0)} ms`} · meta &lt; 2 s
                    </Badge>
                    <Badge variant="outline" className={cn("gap-1 font-normal", fallback ? "border-amber-400/60 bg-amber-50 text-amber-800" : "bg-card")}>
                      <Bot className="h-3 w-3" /> RAG: {fallback ? "acionaria agora · aguardando integração" : "standby"}
                    </Badge>
                  </div>
                </div>

                <div className="p-3 space-y-2">
                  {confident.map((s, i) => (
                    <div key={s.template.id} className="rounded-md border bg-card p-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <Kbd className="hidden sm:inline-flex">Alt+{i + 1}</Kbd>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium line-clamp-2">{s.template.title}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {s.template.subject} · {CONTEXT_LABEL[s.template.context]} · intenção: {s.matched.slice(0, 3).join(", ")}
                          </p>
                        </div>
                        <ConfidenceBar value={s.confidence} />
                        <Button size="sm" onClick={() => insert(s)}><Zap className="mr-1 h-3.5 w-3.5" />Inserir</Button>
                        <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Pré-visualizar" onClick={() => setExpanded(expanded === s.template.id ? null : s.template.id)}>
                          <ChevronDown className={cn("h-4 w-4 transition-transform", expanded === s.template.id && "rotate-180")} />
                        </Button>
                      </div>
                      {expanded === s.template.id ? (
                        <div className="mt-3 space-y-2">
                          <p className="whitespace-pre-wrap rounded bg-muted/50 p-3 text-xs">{fillTemplate(s.template.body, VARS)}</p>
                          <div className="flex items-center gap-1 text-xs text-muted-foreground">
                            Esta sugestão ajudou?
                            <Button size="icon" variant={feedback[s.template.id] === "up" ? "secondary" : "ghost"} className="h-7 w-7" onClick={() => setFeedback({ ...feedback, [s.template.id]: "up" })} aria-label="Útil"><ThumbsUp className="h-3.5 w-3.5" /></Button>
                            <Button size="icon" variant={feedback[s.template.id] === "down" ? "secondary" : "ghost"} className="h-7 w-7" onClick={() => setFeedback({ ...feedback, [s.template.id]: "down" })} aria-label="Não útil"><ThumbsDown className="h-3.5 w-3.5" /></Button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ))}

                  {fallback ? (
                    <div className="rounded-md border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-900 flex gap-3">
                      <Bot className="h-5 w-5 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-medium">Nenhum modelo com confiança ≥ {Math.round(CONFIDENCE_MIN * 100)}%</p>
                        <p className="text-xs mt-0.5">
                          Quando o servidor RAG estiver configurado, uma resposta gerada por IA aparecerá aqui para revisão.
                          Por enquanto, responda manualmente ou busque um modelo.
                        </p>
                      </div>
                    </div>
                  ) : null}

                  <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                    <PopoverTrigger asChild>
                      <Button variant="outline" size="sm" className="w-full justify-start text-muted-foreground font-normal">
                        <Search className="mr-2 h-3.5 w-3.5" /> Buscar outro modelo... <Kbd className="ml-auto">/</Kbd>
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-[--radix-popover-trigger-width] p-2" align="start">
                      <Input autoFocus placeholder="Título, assunto ou palavra-chave" value={pickerQuery} onChange={(e) => setPickerQuery(e.target.value)} className="h-8 mb-2" />
                      <div className="max-h-56 overflow-auto space-y-1">
                        {pickerResults.map((t) => (
                          <button key={t.id} type="button" className="w-full text-left rounded px-2 py-1.5 hover:bg-muted"
                            onClick={() => { insert({ template: t, confidence: 1, matched: [] }); setPickerOpen(false); }}>
                            <p className="text-sm">{t.title}</p>
                            <p className="text-[11px] text-muted-foreground">{t.subject} · {CONTEXT_LABEL[t.context]}</p>
                          </button>
                        ))}
                        {pickerResults.length === 0 ? <p className="text-xs text-muted-foreground p-2">Nenhum modelo encontrado.</p> : null}
                      </div>
                    </PopoverContent>
                  </Popover>
                </div>
              </div>

              <div className="space-y-2">
                <Textarea
                  ref={editorRef}
                  rows={6}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "/" && !draft) { e.preventDefault(); setPickerOpen(true); } }}
                  placeholder="Escreva uma resposta... (digite / para buscar um modelo)"
                />
                <div className="flex items-center justify-between">
                  <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                    <Clock className="h-3 w-3" /> Variáveis como {"{{solicitante}}"} são preenchidas com os dados do chamado.
                  </p>
                  <Button disabled={!draft.trim()} onClick={() => { setDraft(""); toast({ title: "Mensagem enviada (simulação)" }); }}>
                    <Send className="mr-2 h-4 w-4" /> Enviar
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle className="text-lg">Detalhes</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Tipo</span><TypeBadge type={simulateNoMatch ? "SOFTWARE" : "HARDWARE"} /></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Prioridade</span><PriorityBadge priority="HIGH" /></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Unidade</span><span>{TICKET.unit}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Município</span><span>{TICKET.city}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Responsável</span><span>Robson Sena</span></div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-sm">Como as sugestões funcionam</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-xs text-muted-foreground">
              <p className="flex gap-2"><Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" /> Só atendentes (Admin, Coordenador, Analista) veem este painel; o solicitante nunca vê.</p>
              <p className="flex gap-2"><Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" /> Nada é enviado automaticamente: o modelo entra no editor para revisão.</p>
              <p className="flex gap-2"><Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" /> Abaixo de {Math.round(CONFIDENCE_MIN * 100)}% de confiança o chamado vai para o RAG (futuro) ou resposta manual.</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
