import { useMemo, useState } from "react";
import { Link, useSearch } from "wouter";
import { BarChart3, Lock, Plus, Search } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EMPTY_TEMPLATE, TemplateEditorSheet } from "@/components/quick-replies/template-editor-sheet";
import { KnowledgeBaseTab } from "@/components/quick-replies/knowledge-base-tab";
import {
  QR_CONTEXT_LABEL, QR_SUGGESTED_SUBJECTS, QR_TYPE_LABEL, useQuickReplyTemplates, type QuickReplyTemplate, type TemplateDraft,
} from "@/lib/quick-replies";

const ALL = "__all";

function toDraft(t: QuickReplyTemplate): TemplateDraft {
  return { id: t.id, title: t.title, ticketType: t.ticketType, subject: t.subject, context: t.context, keywords: t.keywords, body: t.body, active: t.active, sourceSectionId: t.sourceSectionId };
}

export default function QuickRepliesPage() {
  const search = useSearch();
  const [tab, setTab] = useState(new URLSearchParams(search).get("aba") === "base" ? "base" : "modelos");
  const { data, isLoading, isError } = useQuickReplyTemplates();
  const rows = useMemo(() => data ?? [], [data]);
  const [q, setQ] = useState("");
  const [type, setType] = useState(ALL);
  const [subject, setSubject] = useState(ALL);
  const [context, setContext] = useState(ALL);
  const [onlyActive, setOnlyActive] = useState(false);
  const [editing, setEditing] = useState<TemplateDraft | null>(null);

  const subjects = useMemo(() => [...new Set([...QR_SUGGESTED_SUBJECTS, ...rows.map((r) => r.subject)])].sort((a, b) => a.localeCompare(b, "pt-BR")), [rows]);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) =>
      (type === ALL || r.ticketType === type)
      && (subject === ALL || r.subject === subject)
      && (context === ALL || r.context === context)
      && (!onlyActive || r.active)
      && (!needle || `${r.title} ${r.body} ${r.keywords.join(" ")}`.toLowerCase().includes(needle)));
  }, [rows, q, type, subject, context, onlyActive]);

  const totals = useMemo(() => {
    const shown = rows.reduce((s, r) => s + r.stats.shown30d, 0);
    const inserted = rows.reduce((s, r) => s + r.stats.inserted30d, 0);
    return {
      active: rows.filter((r) => r.active).length,
      inserted,
      accept: shown > 0 ? `${Math.round((inserted / shown) * 100)}%` : "—",
      unused: rows.filter((r) => r.active && r.stats.inserted30d === 0).length,
    };
  }, [rows]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Respostas Rápidas</h1>
          <p className="text-muted-foreground mt-1">Modelos sugeridos nos chamados e a base de conhecimento que alimentará o RAG.</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground flex items-center gap-1"><Lock className="h-3 w-3" /> Administrador e Analista</span>
          <Button variant="outline" asChild><Link href="/relatorios/respostas-rapidas"><BarChart3 className="mr-2 h-4 w-4" />Monitoramento</Link></Button>
          {tab === "modelos" ? <Button onClick={() => setEditing({ ...EMPTY_TEMPLATE })}><Plus className="mr-2 h-4 w-4" />Novo modelo</Button> : null}
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="modelos">Modelos de resposta</TabsTrigger>
          <TabsTrigger value="base">Base de conhecimento</TabsTrigger>
        </TabsList>

        <TabsContent value="modelos" className="space-y-6 mt-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[
              { label: "Modelos ativos", value: totals.active },
              { label: "Inserções (30 dias)", value: totals.inserted },
              { label: "Aceitação (30 dias)", value: totals.accept },
              { label: "Ativos sem uso (30 dias)", value: totals.unused },
            ].map((k) => (
              <Card key={k.label}>
                <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{k.label}</CardTitle></CardHeader>
                <CardContent><div className="text-2xl font-bold">{isLoading ? "…" : k.value}</div></CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardContent className="pt-6 space-y-4">
              <div className="flex flex-wrap gap-3 items-center">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por título, texto ou palavra-chave" className="pl-9" aria-label="Buscar modelos" />
                </div>
                <Select value={type} onValueChange={setType}>
                  <SelectTrigger className="w-[150px]" aria-label="Tipo"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todos os tipos</SelectItem>
                    {Object.entries(QR_TYPE_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={subject} onValueChange={setSubject}>
                  <SelectTrigger className="w-[180px]" aria-label="Assunto"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todos os assuntos</SelectItem>
                    {subjects.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={context} onValueChange={setContext}>
                  <SelectTrigger className="w-[180px]" aria-label="Contexto"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Todos os contextos</SelectItem>
                    {Object.entries(QR_CONTEXT_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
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
                    <TableRow key={r.id} className="cursor-pointer" onClick={() => setEditing(toDraft(r))}>
                      <TableCell>
                        <p className="font-medium">{r.title}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {r.updatedByName ? `Atualizado por ${r.updatedByName} em ${new Date(r.updatedAt).toLocaleDateString("pt-BR")}` : ""}
                          {r.sourceSectionId ? " · da base de conhecimento" : ""}
                        </p>
                      </TableCell>
                      <TableCell><Badge variant="outline" className="bg-muted font-medium">{QR_TYPE_LABEL[r.ticketType]}</Badge></TableCell>
                      <TableCell className="text-sm">{r.subject}</TableCell>
                      <TableCell className="text-sm">{QR_CONTEXT_LABEL[r.context]}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.stats.inserted30d}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.stats.acceptRate == null ? "—" : `${Math.round(r.stats.acceptRate * 100)}%`}</TableCell>
                      <TableCell>
                        {r.active
                          ? <Badge variant="outline" className="border-emerald-300/70 bg-emerald-50 text-emerald-700">Ativo</Badge>
                          : <Badge variant="outline" className="text-muted-foreground">Inativo</Badge>}
                      </TableCell>
                    </TableRow>
                  ))}
                  {!isLoading && filtered.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center text-sm text-muted-foreground py-8">
                        {isError ? "Não foi possível carregar os modelos." : rows.length === 0 ? "Nenhum modelo ainda. Crie o primeiro ou gere a partir da base de conhecimento." : "Nenhum modelo com esses filtros."}
                      </TableCell>
                    </TableRow>
                  ) : null}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="base" className="mt-6">
          <KnowledgeBaseTab onCreateTemplate={(d) => { setTab("modelos"); setEditing({ ...d, subject: d.subject || subjects[0] }); }} />
        </TabsContent>
      </Tabs>

      <TemplateEditorSheet draft={editing} onClose={() => setEditing(null)} subjects={subjects} />
    </div>
  );
}
