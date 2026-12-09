import { useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import {
  AlertTriangle, BookOpen, CheckCircle2, Download, FilePlus2, FileText, Pencil, ShieldAlert, Trash2, Upload, Wand2, XCircle,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react/custom-fetch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { uploadFormData, type UploadProgress } from "@/lib/upload-with-progress";
import {
  KB_ACCEPT, KB_MAX_FILE_SIZE, KB_SOURCE_LABEL, KB_STATUS_LABEL, formatBytes, qrErrorMessage, useKnowledgeAction, useKnowledgeDocument, useKnowledgeDocuments,
  type KnowledgeDocument, type KnowledgeSection, type KnowledgeStatus, type TemplateDraft,
} from "@/lib/quick-replies";

const PII_LABEL: Record<string, string> = { cpf: "CPF", cns: "CNS", email: "e-mail", telefone: "telefone", cnpj: "CNPJ" };

export function KnowledgeStatusBadge({ status }: { status: KnowledgeStatus }) {
  const cls = status === "APROVADO"
    ? "border-emerald-300/70 bg-emerald-50 text-emerald-700"
    : status === "REJEITADO" ? "border-red-300/70 bg-red-50 text-red-700" : "border-amber-300/70 bg-amber-50 text-amber-800";
  return <Badge variant="outline" className={cls}>{KB_STATUS_LABEL[status]}</Badge>;
}

function ImportCard({ onImported }: { onImported: (doc: KnowledgeDocument) => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [dragging, setDragging] = useState(false);

  const send = async (file: File | undefined) => {
    if (!file || progress) return;
    const ext = file.name.toLowerCase().split(".").pop() ?? "";
    if (!["md", "markdown", "pdf"].includes(ext)) { toast({ title: "Formato não aceito", description: "Envie um arquivo .md ou .pdf.", variant: "destructive" }); return; }
    if (file.size > KB_MAX_FILE_SIZE) { toast({ title: "Arquivo muito grande", description: "O limite é 10 MB.", variant: "destructive" }); return; }
    const form = new FormData();
    form.append("file", file, file.name);
    if (title.trim()) form.append("title", title.trim());
    setProgress({ loaded: 0, total: file.size, percent: 0 });
    try {
      const doc = await uploadFormData<KnowledgeDocument>({ url: "/api/knowledge/documents", form, totalBytes: file.size, onProgress: setProgress });
      setTitle("");
      await qc.invalidateQueries({ queryKey: ["knowledge"] });
      toast({ title: "Documento importado e analisado", description: `${doc.sectionCount} trecho(s). Ele fica pendente até um Administrador aprovar.` });
      onImported(doc);
    } catch (err) {
      toast({ title: "Não foi possível importar", description: qrErrorMessage(err, "Tente novamente."), variant: "destructive" });
    } finally {
      setProgress(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2"><FilePlus2 className="h-4 w-4" />Importar documento</CardTitle>
        <CardDescription>Manuais, procedimentos e FAQs em .md ou .pdf (até 10 MB). O arquivo é verificado, dividido em trechos e analisado; só entra na base depois de aprovado por um Administrador.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1.5 max-w-md">
          <Label htmlFor="kb-title">Título (opcional)</Label>
          <Input id="kb-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="Se vazio, usa o nome do arquivo" />
        </div>
        <div
          className={cn("rounded-lg border-2 border-dashed p-6 text-center transition-colors", dragging ? "border-primary bg-primary/5" : "border-muted-foreground/25")}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); void send(e.dataTransfer.files?.[0]); }}
        >
          <Upload className="mx-auto h-6 w-6 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">Arraste o arquivo aqui ou</p>
          <Button type="button" variant="outline" size="sm" className="mt-2" disabled={!!progress} onClick={() => inputRef.current?.click()}>Selecionar arquivo</Button>
          <input ref={inputRef} type="file" accept={KB_ACCEPT} className="hidden" onChange={(e) => { void send(e.target.files?.[0]); e.currentTarget.value = ""; }} />
          {progress ? (
            <div className="mx-auto mt-4 max-w-sm space-y-1" role="status" aria-live="polite">
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>{progress.percent >= 100 ? "Verificando e analisando..." : "Enviando..."}</span>
                <span className="tabular-nums">{progress.percent}%</span>
              </div>
              <div className="h-2 rounded-full bg-muted overflow-hidden"><div className="h-full bg-primary transition-[width]" style={{ width: `${progress.percent}%` }} /></div>
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

function AnalysisSummary({ doc }: { doc: KnowledgeDocument }) {
  const a = doc.analysis;
  const pii = Object.entries(a.personalData ?? {}).filter(([, n]) => (n ?? 0) > 0);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
        {[
          { label: "Trechos", value: doc.sectionCount },
          { label: "Palavras", value: a.words?.toLocaleString("pt-BR") ?? "—" },
          { label: doc.sourceType === "PDF" ? "Páginas" : "Origem", value: doc.sourceType === "PDF" ? doc.pageCount ?? "—" : KB_SOURCE_LABEL[doc.sourceType] },
          { label: "Tamanho", value: formatBytes(doc.sizeBytes) },
        ].map((k) => (
          <div key={k.label} className="rounded-md border p-2">
            <p className="text-[11px] text-muted-foreground">{k.label}</p>
            <p className="text-sm font-semibold">{k.value}</p>
          </div>
        ))}
      </div>
      {pii.length ? (
        <div className="rounded-md border border-amber-300/70 bg-amber-50 p-3 text-xs text-amber-900 flex gap-2">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <div>
            <p className="font-medium">Possíveis dados pessoais (LGPD): {pii.map(([k, n]) => `${n} ${PII_LABEL[k] ?? k}`).join(", ")}</p>
            <p>Na aprovação eles são substituídos por marcadores como [CPF] e [e-mail] (recomendado).</p>
          </div>
        </div>
      ) : (
        <p className="text-xs text-emerald-700 flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" />Nenhum dado pessoal encontrado.</p>
      )}
      {a.aiInstructions?.length ? (
        <div className="rounded-md border border-red-300/70 bg-red-50 p-3 text-xs text-red-900 flex gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <div>
            <p className="font-medium">Frases que tentam dar ordens a uma IA (risco para o RAG):</p>
            <ul className="list-disc pl-4">{a.aiInstructions.map((t) => <li key={t}>"{t}"</li>)}</ul>
            <p className="mt-1">Edite ou remova os trechos antes de aprovar.</p>
          </div>
        </div>
      ) : null}
      {a.warnings?.filter((w) => !w.startsWith("Foram encontrados") && !w.startsWith("O texto contém")).map((w) => (
        <p key={w} className="text-xs text-muted-foreground flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5" />{w}</p>
      ))}
      {a.suggestedKeywords?.length ? (
        <div className="flex flex-wrap gap-1 items-center">
          <span className="text-xs text-muted-foreground mr-1">Termos mais frequentes:</span>
          {a.suggestedKeywords.map((k) => <Badge key={k} variant="secondary" className="font-normal">{k}</Badge>)}
        </div>
      ) : null}
    </div>
  );
}

function SectionItem({ docId, section, editable, approved, onCreateTemplate }: {
  docId: number; section: KnowledgeSection; editable: boolean; approved: boolean; onCreateTemplate: (d: TemplateDraft) => void;
}) {
  const { toast } = useToast();
  const action = useKnowledgeAction();
  const [editing, setEditing] = useState(false);
  const [heading, setHeading] = useState(section.heading);
  const [content, setContent] = useState(section.content);
  const [open, setOpen] = useState(false);

  const save = async () => {
    try {
      await action.mutateAsync({ kind: "saveSection", id: docId, sectionId: section.id, heading, content, keywords: section.keywords });
      setEditing(false);
      toast({ title: "Trecho atualizado" });
    } catch (err) {
      toast({ title: "Não foi possível salvar", description: qrErrorMessage(err, "Tente novamente."), variant: "destructive" });
    }
  };

  return (
    <div className="rounded-md border p-3 space-y-2">
      {editing ? (
        <>
          <Input value={heading} maxLength={200} onChange={(e) => setHeading(e.target.value)} aria-label="Título do trecho" />
          <Textarea rows={8} value={content} maxLength={8000} onChange={(e) => setContent(e.target.value)} aria-label="Conteúdo do trecho" />
          <div className="flex gap-2 justify-end">
            <Button size="sm" variant="outline" onClick={() => { setEditing(false); setHeading(section.heading); setContent(section.content); }}>Cancelar</Button>
            <Button size="sm" disabled={action.isPending} onClick={() => void save()}>Salvar trecho</Button>
          </div>
        </>
      ) : (
        <>
          <div className="flex items-start gap-2">
            <button type="button" className="flex-1 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
              <p className="text-sm font-medium">{section.position}. {section.heading}</p>
              <p className="text-[11px] text-muted-foreground">{section.content.length.toLocaleString("pt-BR")} caracteres · {section.keywords.slice(0, 5).join(", ")}</p>
            </button>
            {editable ? (
              <>
                <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Editar trecho" onClick={() => setEditing(true)}><Pencil className="h-3.5 w-3.5" /></Button>
                <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" aria-label="Remover trecho" disabled={action.isPending}
                  onClick={() => action.mutate({ kind: "deleteSection", id: docId, sectionId: section.id }, { onError: (e) => toast({ title: "Não foi possível remover", description: qrErrorMessage(e, ""), variant: "destructive" }) })}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </>
            ) : null}
            {approved ? (
              <Button size="sm" variant="outline" className="h-8" onClick={() => onCreateTemplate({
                title: section.heading.slice(0, 160), ticketType: "GERAL", subject: "", context: "SOLUCAO",
                keywords: section.keywords.slice(0, 6), body: section.content.slice(0, 5000), active: true, sourceSectionId: section.id,
              })}>
                <Wand2 className="mr-1 h-3.5 w-3.5" />Gerar modelo{section.templateCount ? ` (${section.templateCount})` : ""}
              </Button>
            ) : null}
          </div>
          {open ? <p className="whitespace-pre-wrap rounded bg-muted/40 p-3 text-xs max-h-72 overflow-auto">{section.content}</p> : null}
        </>
      )}
    </div>
  );
}

function DocumentSheet({ id, onClose, onCreateTemplate }: { id: number | null; onClose: () => void; onCreateTemplate: (d: TemplateDraft) => void }) {
  const { toast } = useToast();
  const { user } = useAuth();
  const { data: doc, isLoading } = useKnowledgeDocument(id);
  const action = useKnowledgeAction();
  const [mask, setMask] = useState(true);
  const [note, setNote] = useState("");
  const [confirm, setConfirm] = useState<null | "reject" | "delete">(null);

  const download = async () => {
    if (!doc) return;
    try {
      const blob = await customFetch<Blob>(`/api/knowledge/documents/${doc.id}/file`, { responseType: "blob" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = doc.filename; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      toast({ title: "Falha no download", description: qrErrorMessage(err, ""), variant: "destructive" });
    }
  };
  const run = async (a: Parameters<typeof action.mutateAsync>[0], ok: string) => {
    try {
      const r = await action.mutateAsync(a);
      const masked = (r as { maskedPersonalData?: number } | undefined)?.maskedPersonalData;
      toast({ title: ok, description: masked ? `${masked} dado(s) pessoal(is) mascarado(s).` : undefined });
      setConfirm(null);
      setNote("");
      if (a.kind === "delete") onClose();
    } catch (err) {
      toast({ title: "Não foi possível concluir", description: qrErrorMessage(err, "Tente novamente."), variant: "destructive" });
    }
  };

  const selfUploadedAdmin = doc?.status === "PENDENTE" && user?.role === "ADMIN" && doc.uploadedById === user.id;

  return (
    <Sheet open={id !== null} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent className="w-full sm:max-w-3xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2 pr-6"><BookOpen className="h-4 w-4 shrink-0" /><span className="truncate">{doc?.title ?? "Documento"}</span></SheetTitle>
          <SheetDescription>
            {doc ? `${doc.filename} · enviado por ${doc.uploadedByName ?? "—"} em ${format(new Date(doc.createdAt), "dd/MM/yyyy HH:mm", { locale: ptBR })}` : "Carregando..."}
          </SheetDescription>
        </SheetHeader>
        {isLoading || !doc ? <p className="p-4 text-sm text-muted-foreground">Carregando...</p> : (
          <div className="space-y-5 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <KnowledgeStatusBadge status={doc.status} />
              {doc.reviewedByName ? <span className="text-xs text-muted-foreground">por {doc.reviewedByName} em {format(new Date(doc.reviewedAt!), "dd/MM/yyyy HH:mm")}</span> : null}
              <div className="flex-1" />
              <Button size="sm" variant="outline" onClick={() => void download()}><Download className="mr-1 h-3.5 w-3.5" />Arquivo original</Button>
              {doc.canDelete ? <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setConfirm("delete")}><Trash2 className="mr-1 h-3.5 w-3.5" />Excluir</Button> : null}
            </div>
            {doc.sourceType === "INTERACAO" && doc.sourceTicketId ? (
              <p className="rounded-md border border-primary/20 bg-primary/5 p-3 text-xs">
                Resposta de atendimento enviada para revisão a partir do{" "}
                <Link href={`/chamados/${doc.sourceTicketId}`} className="font-medium underline">chamado #{doc.sourceTicketId}</Link>.
                Ajuste o texto para que sirva a outros casos (sem nomes ou detalhes do solicitante) antes de aprovar.
              </p>
            ) : null}
            {doc.reviewNote ? <p className="rounded-md bg-muted/50 p-3 text-xs"><span className="font-medium">Observação da revisão:</span> {doc.reviewNote}</p> : null}

            <AnalysisSummary doc={doc} />

            {doc.status === "PENDENTE" ? (
              <div className="rounded-md border p-3 space-y-3 bg-muted/20">
                <p className="text-sm font-medium">Revisão</p>
                {doc.canApprove ? (
                  <>
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox checked={mask} onCheckedChange={(v) => setMask(v === true)} />
                      Mascarar dados pessoais ao aprovar (recomendado)
                    </label>
                    <Textarea rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="Observação (obrigatória para rejeitar)" />
                    <div className="flex gap-2 justify-end">
                      <Button variant="outline" disabled={action.isPending} onClick={() => setConfirm("reject")}><XCircle className="mr-1 h-4 w-4" />Rejeitar</Button>
                      <Button disabled={action.isPending} onClick={() => void run({ kind: "approve", id: doc.id, maskPersonalData: mask, note: note.trim() || undefined }, "Documento aprovado e incluído na base")}>
                        <CheckCircle2 className="mr-1 h-4 w-4" />Aprovar
                      </Button>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {selfUploadedAdmin
                      ? "Você importou este documento: outro Administrador precisa revisar e aprovar."
                      : "Aguardando aprovação de um Administrador. Enquanto isso, você pode corrigir ou remover trechos abaixo."}
                  </p>
                )}
              </div>
            ) : null}

            <div className="space-y-2">
              <p className="text-sm font-medium flex items-center gap-2"><FileText className="h-4 w-4" />Trechos ({doc.sections.length})</p>
              {doc.status === "APROVADO" ? <p className="text-xs text-muted-foreground">Use "Gerar modelo" para transformar um trecho em resposta rápida.</p> : null}
              {doc.sections.map((s) => (
                <SectionItem key={s.id} docId={doc.id} section={s} editable={doc.canEdit} approved={doc.status === "APROVADO"} onCreateTemplate={onCreateTemplate} />
              ))}
            </div>
          </div>
        )}

        <AlertDialog open={confirm !== null} onOpenChange={(o) => { if (!o) setConfirm(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{confirm === "delete" ? "Excluir documento?" : "Rejeitar documento?"}</AlertDialogTitle>
              <AlertDialogDescription>
                {confirm === "delete"
                  ? "O documento e todos os trechos saem da base. Modelos já gerados continuam, sem o vínculo com a origem. Não dá para desfazer."
                  : note.trim().length < 5 ? "Escreva o motivo (mínimo 5 caracteres) no campo de observação antes de rejeitar." : `Motivo: "${note.trim()}"`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction
                disabled={confirm === "reject" && note.trim().length < 5}
                onClick={(e) => {
                  e.preventDefault();
                  if (!doc) return;
                  if (confirm === "delete") void run({ kind: "delete", id: doc.id }, "Documento excluído");
                  else void run({ kind: "reject", id: doc.id, note: note.trim() }, "Documento rejeitado");
                }}
              >
                {confirm === "delete" ? "Excluir" : "Rejeitar"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SheetContent>
    </Sheet>
  );
}

export function KnowledgeBaseTab({ onCreateTemplate }: { onCreateTemplate: (d: TemplateDraft) => void }) {
  const [status, setStatus] = useState<string>("PENDENTE");
  const [openId, setOpenId] = useState<number | null>(null);
  const { data, isLoading, isError } = useKnowledgeDocuments(status === "TODOS" ? "" : status);
  const docs = useMemo(() => data ?? [], [data]);

  return (
    <div className="space-y-6">
      <ImportCard onImported={(d) => { setStatus("PENDENTE"); setOpenId(d.id); }} />
      <Card>
        <CardContent className="pt-6 space-y-4">
          <Tabs value={status} onValueChange={setStatus}>
            <TabsList>
              <TabsTrigger value="PENDENTE">Pendentes</TabsTrigger>
              <TabsTrigger value="APROVADO">Aprovados</TabsTrigger>
              <TabsTrigger value="REJEITADO">Rejeitados</TabsTrigger>
              <TabsTrigger value="TODOS">Todos</TabsTrigger>
            </TabsList>
          </Tabs>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Documento</TableHead>
                <TableHead>Origem</TableHead>
                <TableHead className="text-right">Trechos</TableHead>
                <TableHead>Alertas</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {docs.map((d) => (
                <TableRow key={d.id} className="cursor-pointer" onClick={() => setOpenId(d.id)}>
                  <TableCell>
                    <p className="font-medium">{d.title}</p>
                    <p className="text-[11px] text-muted-foreground">{d.uploadedByName ?? "—"} · {format(new Date(d.createdAt), "dd/MM/yyyy HH:mm")}</p>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={cn("text-[10px]", d.sourceType === "INTERACAO" ? "border-primary/30 bg-primary/5 text-primary" : "bg-muted font-mono")}>
                      {d.sourceType === "INTERACAO" ? `Interação${d.sourceTicketId ? ` #${d.sourceTicketId}` : ""}` : d.sourceType}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{d.sectionCount}</TableCell>
                  <TableCell className="text-xs">
                    {d.analysis.personalDataTotal > 0 ? <span className="text-amber-700 mr-2">{d.analysis.personalDataTotal} dado(s) pessoal(is)</span> : null}
                    {d.analysis.aiInstructions?.length ? <span className="text-red-700">instruções p/ IA</span> : null}
                    {!d.analysis.personalDataTotal && !d.analysis.aiInstructions?.length ? <span className="text-muted-foreground">—</span> : null}
                  </TableCell>
                  <TableCell><KnowledgeStatusBadge status={d.status} /></TableCell>
                </TableRow>
              ))}
              {!isLoading && docs.length === 0 ? (
                <TableRow><TableCell colSpan={5} className="text-center text-sm text-muted-foreground py-8">{isError ? "Não foi possível carregar." : "Nenhum documento aqui."}</TableCell></TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <DocumentSheet id={openId} onClose={() => setOpenId(null)} onCreateTemplate={(d) => { setOpenId(null); onCreateTemplate(d); }} />
    </div>
  );
}
