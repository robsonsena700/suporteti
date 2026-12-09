import { useEffect, useRef, useState } from "react";
import { Copy, FileText, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  QR_CONTEXT_LABEL, QR_SUGGESTED_SUBJECTS, QR_TYPE_LABEL, QR_VARIABLES, fillExample, previewMatch, qrErrorMessage,
  useDeleteTemplate, useSaveTemplate, type QrContext, type QrTicketType, type TemplateDraft,
} from "@/lib/quick-replies";

export const EMPTY_TEMPLATE: TemplateDraft = {
  title: "", ticketType: "GERAL", subject: QR_SUGGESTED_SUBJECTS[0], context: "PRIMEIRO_CONTATO", keywords: [], body: "", active: true, sourceSectionId: null,
};

export function TemplateEditorSheet({ draft, onClose, subjects }: { draft: TemplateDraft | null; onClose: () => void; subjects: string[] }) {
  const { toast } = useToast();
  const save = useSaveTemplate();
  const del = useDeleteTemplate();
  const [editing, setEditing] = useState<TemplateDraft | null>(draft);
  const [kwInput, setKwInput] = useState("");
  const [testText, setTestText] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [customSubject, setCustomSubject] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setEditing(draft);
    setKwInput("");
    setTestText("");
    setCustomSubject(Boolean(draft && !subjects.includes(draft.subject)));
  }, [draft, subjects]);

  const set = (patch: Partial<TemplateDraft>) => setEditing((e) => (e ? { ...e, ...patch } : e));
  const addKeyword = () => {
    const k = kwInput.trim().toLowerCase().replace(/,$/, "");
    if (editing && k.length >= 2 && !editing.keywords.includes(k)) set({ keywords: [...editing.keywords, k].slice(0, 30) });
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

  const test = editing && testText.trim() ? previewMatch(testText, editing.keywords) : null;
  const problems: string[] = [];
  if (editing) {
    if (editing.title.trim().length < 3) problems.push("título");
    if (editing.subject.trim().length < 2) problems.push("assunto");
    if (editing.keywords.length === 0) problems.push("palavras-chave");
    if (editing.body.trim().length < 10) problems.push("texto (10+ caracteres)");
  }

  const onSave = async () => {
    if (!editing) return;
    try {
      await save.mutateAsync({ ...editing, title: editing.title.trim(), subject: editing.subject.trim() });
      toast({ title: editing.id ? "Modelo atualizado" : "Modelo criado", description: editing.active ? "Já vale para as próximas sugestões." : "Salvo como inativo." });
      onClose();
    } catch (err) {
      toast({ title: "Não foi possível salvar", description: qrErrorMessage(err, "Tente novamente."), variant: "destructive" });
    }
  };
  const onDelete = async () => {
    if (!editing?.id) return;
    try {
      await del.mutateAsync(editing.id);
      toast({ title: "Modelo excluído", description: "O histórico de uso continua nas métricas." });
      setConfirmDelete(false);
      onClose();
    } catch (err) {
      toast({ title: "Não foi possível excluir", description: qrErrorMessage(err, "Tente novamente."), variant: "destructive" });
    }
  };

  return (
    <Sheet open={!!editing} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
        {editing ? (
          <>
            <SheetHeader>
              <SheetTitle className="flex items-center gap-2"><FileText className="h-4 w-4" />{editing.id ? "Editar modelo" : "Novo modelo"}</SheetTitle>
              <SheetDescription>
                {editing.sourceSectionId ? "Criado a partir de um trecho aprovado da base de conhecimento. " : ""}
                As alterações valem para as próximas sugestões; cada mudança fica registrada na auditoria.
              </SheetDescription>
            </SheetHeader>

            <div className="space-y-4 py-4 px-4">
              <div className="space-y-1.5">
                <Label htmlFor="qr-title">Título</Label>
                <Input id="qr-title" value={editing.title} maxLength={160} onChange={(e) => set({ title: e.target.value })} placeholder="Ex.: Impressora de etiquetas — reinstalar driver" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label>Tipo</Label>
                  <Select value={editing.ticketType} onValueChange={(v) => set({ ticketType: v as QrTicketType })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(QR_TYPE_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Assunto</Label>
                  {customSubject ? (
                    <Input value={editing.subject} maxLength={80} autoFocus onChange={(e) => set({ subject: e.target.value })} placeholder="Novo assunto" />
                  ) : (
                    <Select value={editing.subject} onValueChange={(v) => { if (v === "__novo") { setCustomSubject(true); set({ subject: "" }); } else set({ subject: v }); }}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {subjects.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                        <SelectItem value="__novo">+ Novo assunto...</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label>Contexto de uso</Label>
                  <Select value={editing.context} onValueChange={(v) => set({ context: v as QrContext })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(QR_CONTEXT_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="qr-kw">Palavras-chave de intenção</Label>
                <div className="flex flex-wrap gap-1.5 rounded-md border p-2 min-h-10">
                  {editing.keywords.map((k) => (
                    <Badge key={k} variant="secondary" className="gap-1">
                      {k}
                      <button type="button" aria-label={`Remover ${k}`} onClick={() => set({ keywords: editing.keywords.filter((x) => x !== k) })}><X className="h-3 w-3" /></button>
                    </Badge>
                  ))}
                  <input
                    id="qr-kw"
                    className="flex-1 min-w-[140px] bg-transparent text-sm outline-none"
                    value={kwInput}
                    onChange={(e) => setKwInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addKeyword(); } }}
                    onBlur={addKeyword}
                    placeholder="Digite e tecle Enter"
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">Termos que o solicitante costuma escrever. Acentos, maiúsculas e plural são ignorados.</p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="qr-body">Texto da resposta</Label>
                <div className="flex flex-wrap gap-1.5">
                  {QR_VARIABLES.map((v) => (
                    <Button key={v.key} type="button" size="sm" variant="outline" className="h-7 text-xs font-mono" title={v.label} onClick={() => insertVar(v.key)}>
                      {`{{${v.key}}}`}
                    </Button>
                  ))}
                </div>
                <Textarea id="qr-body" ref={bodyRef} rows={7} maxLength={5000} value={editing.body} onChange={(e) => set({ body: e.target.value })} />
                <p className="text-[11px] text-muted-foreground text-right">{editing.body.length}/5000</p>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">Pré-visualização com dados de exemplo</Label>
                <p className="whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-xs min-h-12">{fillExample(editing.body) || "—"}</p>
              </div>

              <div className="space-y-1.5 rounded-md border p-3">
                <Label htmlFor="qr-test">Testar correspondência</Label>
                <Input id="qr-test" value={testText} onChange={(e) => setTestText(e.target.value)} placeholder="Cole a descrição de um chamado..." />
                {testText.trim() ? (
                  <p className={cn("text-xs", test ? "text-emerald-700" : "text-amber-700")}>
                    {test
                      ? `Seria sugerido com cerca de ${test.confidence}% de confiança (termos: ${test.matched.join(", ")}).`
                      : "Nenhuma palavra-chave encontrada — este modelo não seria sugerido."}
                  </p>
                ) : null}
              </div>

              <div className="flex items-center justify-between rounded-md border p-3">
                <div>
                  <p className="text-sm font-medium">Modelo ativo</p>
                  <p className="text-[11px] text-muted-foreground">Inativos não aparecem nas sugestões, mas mantêm o histórico.</p>
                </div>
                <Switch checked={editing.active} onCheckedChange={(v) => set({ active: v })} aria-label="Modelo ativo" />
              </div>
            </div>

            <SheetFooter className="flex-row flex-wrap gap-2 px-4 pb-4">
              {editing.id ? (
                <>
                  <Button variant="ghost" className="text-destructive" onClick={() => setConfirmDelete(true)}><Trash2 className="mr-2 h-4 w-4" />Excluir</Button>
                  <Button variant="outline" onClick={() => setEditing({ ...editing, id: undefined, title: `${editing.title} (cópia)`.slice(0, 160) })}><Copy className="mr-2 h-4 w-4" />Duplicar</Button>
                </>
              ) : null}
              <div className="flex-1" />
              <Button variant="outline" onClick={onClose}>Cancelar</Button>
              <Button disabled={problems.length > 0 || save.isPending} onClick={() => void onSave()} title={problems.length ? `Falta: ${problems.join(", ")}` : undefined}>
                {save.isPending ? "Salvando..." : "Salvar"}
              </Button>
            </SheetFooter>
          </>
        ) : null}
      </SheetContent>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir modelo?</AlertDialogTitle>
            <AlertDialogDescription>
              "{editing?.title}" deixará de ser sugerido. Para apenas pausar, desative o modelo em vez de excluir.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); void onDelete(); }}>Excluir</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sheet>
  );
}
