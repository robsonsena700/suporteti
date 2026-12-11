import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, Loader2, SpellCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SPELL_TYPE_LABEL, checkSpelling, useSpellcheckStatus, type SpellIssue } from "@/lib/spellcheck";

const TYPE_TONE: Record<SpellIssue["type"], string> = {
  ortografia: "border-red-300/70 bg-red-50 text-red-700",
  gramatica: "border-amber-300/70 bg-amber-50 text-amber-800",
  estilo: "border-sky-300/70 bg-sky-50 text-sky-800",
  pontuacao: "border-violet-300/70 bg-violet-50 text-violet-800",
};

/**
 * Revisão pt-BR com o LanguageTool do servidor. Revisa sozinho após uma pausa na digitação
 * e mostra os problemas com sugestões de um clique. Não aparece se o corretor não estiver
 * configurado no servidor (o corretor do navegador continua ativo nos campos).
 */
export function SpellcheckPanel({ getText, applySuggestion, disabled, className }: {
  /** Lê o texto atual do campo (para o editor rico, texto puro com quebras de linha). */
  getText: () => string;
  /** Aplica a sugestão no campo; deve devolver false se não for possível (ex.: texto mudou). */
  applySuggestion: (issue: SpellIssue, value: string) => boolean;
  disabled?: boolean;
  className?: string;
}) {
  const status = useSpellcheckStatus();
  const [issues, setIssues] = useState<SpellIssue[]>([]);
  const [checkedText, setCheckedText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [ignored, setIgnored] = useState<Set<string>>(() => new Set());
  const ctrlRef = useRef<AbortController | null>(null);

  const run = useCallback(async () => {
    const text = getText();
    ctrlRef.current?.abort();
    if (text.trim().length < 3) { setIssues([]); setCheckedText(text); return; }
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    setLoading(true);
    setError(null);
    try {
      const r = await checkSpelling(text, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setIssues(r.issues);
      setCheckedText(text);
    } catch (err) {
      if (ctrl.signal.aborted) return;
      setError("Corretor indisponível agora.");
      setIssues([]);
      setCheckedText(text); // não tenta de novo em loop; "Revisar agora" força outra tentativa
      void err;
    } finally {
      if (ctrlRef.current === ctrl) setLoading(false);
    }
  }, [getText]);

  // Revisão automática: 1,2 s depois de parar de digitar.
  const lastSeenRef = useRef("");
  const lastChangeRef = useRef(0);
  useEffect(() => {
    if (!status.data?.available || disabled) return;
    const id = window.setInterval(() => {
      const t = getText();
      const now = Date.now();
      if (t !== lastSeenRef.current) { lastSeenRef.current = t; lastChangeRef.current = now; return; }
      if (t !== checkedText && !loading && now - lastChangeRef.current > 1200) void run();
    }, 500);
    return () => window.clearInterval(id);
  }, [status.data?.available, disabled, getText, checkedText, loading, run]);

  useEffect(() => () => ctrlRef.current?.abort(), []);

  if (!status.data?.available) return null;

  const word = (i: SpellIssue) => checkedText.slice(i.offset, i.offset + i.length);
  const visible = issues.filter((i) => !ignored.has(`${i.ruleId}|${word(i).toLowerCase()}`));
  const stale = getText() !== checkedText;

  const apply = (i: SpellIssue, value: string) => {
    if (getText() !== checkedText) { void run(); return; }
    if (applySuggestion(i, value)) {
      // As posições mudaram: revisa de novo o texto corrigido.
      setIssues([]);
      setTimeout(() => void run(), 50);
    }
  };

  const context = (i: SpellIssue) => {
    const s = Math.max(0, i.offset - 30);
    const e = Math.min(checkedText.length, i.offset + i.length + 30);
    return (
      <span className="text-muted-foreground">
        {s > 0 ? "…" : ""}{checkedText.slice(s, i.offset)}
        <mark className="rounded bg-red-100 px-0.5 text-red-800 underline decoration-wavy decoration-red-500">{word(i)}</mark>
        {checkedText.slice(i.offset + i.length, e)}{e < checkedText.length ? "…" : ""}
      </span>
    );
  };

  return (
    <div className={cn("rounded-md border bg-card", className)} data-testid="spellcheck-panel">
      <div className="flex items-center gap-2 px-3 py-1.5">
        <button type="button" className="flex items-center gap-2 text-left flex-1 min-w-0" onClick={() => setOpen(!open)} aria-expanded={open} disabled={visible.length === 0}>
          <SpellCheck className="h-4 w-4 text-primary shrink-0" />
          <span className="text-xs font-medium">Revisão pt-BR</span>
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" /> : null}
          {!loading && error ? <span className="text-xs text-muted-foreground">{error}</span> : null}
          {!loading && !error && checkedText.trim() && !stale ? (
            visible.length === 0
              ? <span className="text-xs text-emerald-700 flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" />Nenhum erro encontrado</span>
              : <span className="text-xs text-amber-800">{visible.length} sugest{visible.length === 1 ? "ão" : "ões"} de correção</span>
          ) : null}
          {visible.length > 0 ? (open ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />) : null}
        </button>
        <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" disabled={loading || disabled} onClick={() => { setOpen(true); void run(); }}>
          Revisar agora
        </Button>
      </div>
      {open && visible.length > 0 ? (
        <ul className="border-t divide-y max-h-64 overflow-auto">
          {visible.map((i) => (
            <li key={`${i.offset}-${i.ruleId}`} className="px-3 py-2 space-y-1">
              <div className="flex items-start gap-2">
                <Badge variant="outline" className={cn("text-[10px] shrink-0", TYPE_TONE[i.type])}>{SPELL_TYPE_LABEL[i.type]}</Badge>
                <p className="text-xs flex-1">{context(i)}</p>
              </div>
              <p className="text-[11px] text-muted-foreground">{i.message}</p>
              <div className="flex flex-wrap gap-1.5">
                {i.replacements.map((r) => (
                  <Button key={r} type="button" size="sm" variant="secondary" className="h-6 px-2 text-xs" onClick={() => apply(i, r)}>{r}</Button>
                ))}
                <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs text-muted-foreground"
                  onClick={() => setIgnored((s) => new Set(s).add(`${i.ruleId}|${word(i).toLowerCase()}`))}>
                  Ignorar
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
