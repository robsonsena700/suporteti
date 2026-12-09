import { useMemo, useRef, useState } from "react";
import { Copy, FileText, Lock, Plus, Search, Trash2, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { PrototypeNav } from "./prototype-nav";
import {
  CONTEXT_LABEL, SUBJECTS, TEMPLATES, TYPE_LABEL, VARIABLES, fillTemplate, rankSuggestions,
  type QuickReplyContext, type QuickReplyTemplate, type QuickReplyType,
} from "./data";

const ALL = "__all";
const EMPTY: QuickReplyTemplate = {
  id: 0, title: "", type: "GERAL", subject: SUBJECTS[0], context: "PRIMEIRO_CONTATO", keywords: [], body: "",
  active: true, uses30d: 0, acceptRate: 0, updatedBy: "Você", updatedAt: "2026-12-09",
};
const EXAMPLE_VARS = Object.fromEntries(VARIABLES.map((v) => [v.key, v.example]));

export default function QuickReplyTemplatesPreview() {
  const { toast } = useToast();
  const [rows, setRows] = useState<QuickReplyTemplate[]>(TEMPLATES);
  const [q, setQ] = useState("");
  const [type, setType] = useState<string>(ALL);
  const [subject, setSubject] = useState<string>(ALL);
  const [context, setContext] = useState<string>(ALL);
  const [onlyActive, setOnlyActive] = useState(false);
  const [editing, setEditing] = useState<QuickReplyTemplate | null>(null);
  const [kwInput, setKwInput] = useState("");
  const [testText, setTestText] = useState("");
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const filtered = useMemo(() => rows.filter((r) =>
    (type === ALL || r.type === type)
    && (subject === ALL || r.subject === subject)
    && (context === ALL || r.context === context)
    && (!onlyActive || r.active)
    && `${r.title} ${r.body} ${r.keywords.join(" ")}`.toLowerCase().includes(q.toLowerCase()),
  ), [rows, q, type, subject, context, onlyActive]);

  const set = (patch: Partial<QuickReplyTemplate>) => setEditing((e) => (e ? { ...e, ...patch } : e));
  const addKeyword = () => {
    const k = kwInput.trim().toLowerCase();
    if (editing && k && !editing.keywords.includes(k)) set({ keywords: [...editing.keywords, k] });
    setKwInput("");
  };
  const insertVar = (key: string) => {
    if (!editing) return;
    const el = bodyRef.current;
    const pos = el?.selectionStart ?? editing.body.length;
    const token = `{{${key}}}`;
    set({ body: editing.body.slice(0, pos) + token + editing.body.slice(pos) });
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(pos + token.length, pos + token.length); });
  };
  const testResult = editing && testText.trim()
    ? rankSuggestions(testText, [{ ...editing, active: true }], editing.type === "GERAL" ? "SOFTWARE" : editing.type)[0]
    : null;
  const canSave = !!editing && editing.title.trim().length >= 5 && editing.body.trim().length >= 10 && editing.keywords.length > 0;

  const save = () => {
    if (!editing) return;
    setRows((rs) => editing.id ? rs.map((r) => (r.id === editing.id ? editing : r)) : [{ ...editing, id: Math.max(...rs.map((r) => r.id)) + 1 }, ...rs]);
    toast({ title: editing.id ? "Modelo atualizado (simulação)" : "Modelo criado (simulação)" });
    setEditing(null);
  };

  return (
    <div className="space-y-6">
      <PrototypeNav />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Modelos de Resposta</h1>
          <p className="text-muted-foreground mt-1">Respostas pré-definidas usadas nas sugestões dos chamados e, no futuro, como base de conhecimento do RAG.</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground flex items-center gap-1"><Lock className="h-3 w-3" /> Edição: Administrador e Analista</span>
          <Button onClick={() => { setEditing({ ...EMPTY }); setTestText(""); }}><Plus className="mr-2 h-4 w-4" />Novo modelo</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: "Modelos ativos", value: rows.filter((r) => r.active).length },
          { label: "Usos (30 dias)", value: rows.reduce((s, r) => s + r.uses30d, 0) },
          { label: "Aceitação média", value: `${Math.round((rows.reduce((s, r) => s + r.acceptRate, 0) / rows.length) * 100)}%` },
          { label: "Sem uso há 30 dias", value: rows.filter((r) => r.uses30d < 5).length },
        ].map((k) => (
          <Card key={k.label}>
            <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{k.label}</CardTitle></CardHeader>
            <CardContent><div className="text-2xl font-bold">{k.value}</div></CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardContent className="pt-6 space-y-4">
          <div className="flex flex-wrap gap-3 items-center">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por título, texto ou palavra-chave" className="pl-9" />
            </div>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Todos os tipos</SelectItem>
                {Object.entries(TYPE_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={subject} onValueChange={setSubject}>
              <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Todos os assuntos</SelectItem>
                {SUBJECTS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={context} onValueChange={setContext}>
              <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Todos os contextos</SelectItem>
                {Object.entries(CONTEXT_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
              </SelectContent>
            </Select>
            <div className="flex items-center gap-2">
              <Switch id="ativos" checked={onlyActive} onCheckedChange={setOnlyActive} />
              <Label htmlFor="ativos" className="text-sm">Só ativos</Label>
            </div>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Modelo</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Assunto</TableHead>
                <TableHead>Contexto</TableHead>
                <TableHead className="text-right">Usos 30d</TableHead>
                <TableHead className="text-right">Aceitação</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((r) => (
                <TableRow key={r.id} className="cursor-pointer" onClick={() => { setEditing({ ...r }); setTestText(""); }}>
                  <TableCell>
                    <p className="font-medium">{r.title}</p>
                    <p className="text-[11px] text-muted-foreground">Atualizado por {r.updatedBy} em {r.updatedAt.split("-").reverse().join("/")}</p>
                  </TableCell>
                  <TableCell><Badge variant="outline" className="bg-muted font-medium">{TYPE_LABEL[r.type]}</Badge></TableCell>
                  <TableCell className="text-sm">{r.subject}</TableCell>
                  <TableCell className="text-sm">{CONTEXT_LABEL[r.context]}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.uses30d}</TableCell>
                  <TableCell className="text-right tabular-nums">{Math.round(r.acceptRate * 100)}%</TableCell>
                  <TableCell>
                    {r.active
                      ? <Badge variant="outline" className="border-emerald-300/70 bg-emerald-50 text-emerald-700">Ativo</Badge>
                      : <Badge variant="outline" className="text-muted-foreground">Inativo</Badge>}
                  </TableCell>
                </TableRow>
              ))}
              {filtered.length === 0 ? (
                <TableRow><TableCell colSpan={7} className="text-center text-sm text-muted-foreground py-8">Nenhum modelo com esses filtros.</TableCell></TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Sheet open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
          {editing ? (
            <>
              <SheetHeader>
                <SheetTitle className="flex items-center gap-2"><FileText className="h-4 w-4" />{editing.id ? "Editar modelo" : "Novo modelo"}</SheetTitle>
                <SheetDescription>As alterações valem para as próximas sugestões. O histórico de versões fica na auditoria.</SheetDescription>
              </SheetHeader>

              <div className="space-y-4 py-4 px-4">
                <div className="space-y-1.5">
                  <Label>Título</Label>
                  <Input value={editing.title} onChange={(e) => set({ title: e.target.value })} placeholder="Ex.: Impressora de etiquetas — reinstalar driver" />
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <Label>Tipo</Label>
                    <Select value={editing.type} onValueChange={(v) => set({ type: v as QuickReplyType })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{Object.entries(TYPE_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Assunto</Label>
                    <Select value={editing.subject} onValueChange={(v) => set({ subject: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{SUBJECTS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Contexto de uso</Label>
                    <Select value={editing.context} onValueChange={(v) => set({ context: v as QuickReplyContext })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{Object.entries(CONTEXT_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label>Palavras-chave de intenção</Label>
                  <div className="flex flex-wrap gap-1.5 rounded-md border p-2 min-h-10">
                    {editing.keywords.map((k) => (
                      <Badge key={k} variant="secondary" className="gap-1">
                        {k}
                        <button type="button" aria-label={`Remover ${k}`} onClick={() => set({ keywords: editing.keywords.filter((x) => x !== k) })}><X className="h-3 w-3" /></button>
                      </Badge>
                    ))}
                    <input
                      className="flex-1 min-w-[140px] bg-transparent text-sm outline-none"
                      value={kwInput}
                      onChange={(e) => setKwInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addKeyword(); } }}
                      onBlur={addKeyword}
                      placeholder="Digite e tecle Enter"
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground">Termos que o solicitante costuma usar. Acentos e maiúsculas são ignorados.</p>
                </div>

                <div className="space-y-1.5">
                  <Label>Texto da resposta</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {VARIABLES.map((v) => (
                      <Button key={v.key} type="button" size="sm" variant="outline" className="h-7 text-xs font-mono" title={v.label} onClick={() => insertVar(v.key)}>
                        {`{{${v.key}}}`}
                      </Button>
                    ))}
                  </div>
                  <Textarea ref={bodyRef} rows={7} value={editing.body} onChange={(e) => set({ body: e.target.value })} />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Pré-visualização com dados de exemplo</Label>
                  <p className="whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-xs min-h-12">{fillTemplate(editing.body, EXAMPLE_VARS) || "—"}</p>
                </div>

                <div className="space-y-1.5 rounded-md border p-3">
                  <Label>Testar correspondência</Label>
                  <Input value={testText} onChange={(e) => setTestText(e.target.value)} placeholder="Cole a descrição de um chamado real..." />
                  {testText.trim() ? (
                    <p className={cn("text-xs", testResult ? "text-emerald-700" : "text-amber-700")}>
                      {testResult
                        ? `Seria sugerido com ${Math.round(testResult.confidence * 100)}% de confiança (termos: ${testResult.matched.join(", ")}).`
                        : "Nenhuma palavra-chave encontrada — este modelo não seria sugerido."}
                    </p>
                  ) : null}
                </div>

                <div className="flex items-center justify-between rounded-md border p-3">
                  <div>
                    <p className="text-sm font-medium">Modelo ativo</p>
                    <p className="text-[11px] text-muted-foreground">Inativos não aparecem nas sugestões, mas mantêm o histórico.</p>
                  </div>
                  <Switch checked={editing.active} onCheckedChange={(v) => set({ active: v })} />
                </div>
              </div>

              <SheetFooter className="flex-row gap-2 px-4 pb-4">
                {editing.id ? (
                  <>
                    <Button variant="ghost" className="text-destructive" onClick={() => { setRows((rs) => rs.filter((r) => r.id !== editing.id)); setEditing(null); toast({ title: "Modelo excluído (simulação)" }); }}>
                      <Trash2 className="mr-2 h-4 w-4" />Excluir
                    </Button>
                    <Button variant="outline" onClick={() => setEditing({ ...editing, id: 0, title: `${editing.title} (cópia)` })}><Copy className="mr-2 h-4 w-4" />Duplicar</Button>
                  </>
                ) : null}
                <div className="flex-1" />
                <Button variant="outline" onClick={() => setEditing(null)}>Cancelar</Button>
                <Button disabled={!canSave} onClick={save}>Salvar</Button>
              </SheetFooter>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}
