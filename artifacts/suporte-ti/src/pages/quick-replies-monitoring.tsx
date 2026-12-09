import { useEffect, useState } from "react";
import { Link } from "wouter";
import { format } from "date-fns";
import { Activity, BookOpen, Bot, ChevronRight, PlugZap, ShieldCheck, Star, Target, Timer, Zap } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  RAG_STATUS_LABEL, qrErrorMessage, useQuickReplyMetrics, useQuickReplySettings, useSaveQuickReplySettings, useTestRagConnection,
} from "@/lib/quick-replies";

const ENDPOINTS = [
  { method: "GET", path: "/rag/v1/health", desc: "Status do servidor RAG" },
  { method: "POST", path: "/rag/v1/suggest", desc: "Sugestão quando nenhum modelo é confiável" },
  { method: "POST", path: "/rag/v1/feedback", desc: "Aceita / editada / descartada" },
  { method: "POST", path: "/rag/v1/index", desc: "Sincroniza modelos e trechos aprovados" },
];

const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);
const secs = (ms: number | null) => (ms == null ? "—" : `${(ms / 1000).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} s`);

function Kpi({ icon: Icon, label, value, hint, extra }: { icon: typeof Timer; label: string; value: string; hint: string; extra?: React.ReactNode }) {
  return (
    <Card>
      <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0 gap-2">
        <CardTitle className="text-sm font-medium text-muted-foreground leading-snug">{label}</CardTitle>
        <Icon className="h-4 w-4 text-muted-foreground shrink-0" />
      </CardHeader>
      <CardContent className="space-y-1">
        <div className="text-2xl font-bold tabular-nums">{value}</div>
        {extra}
        <p className="text-[11px] text-muted-foreground leading-snug">{hint}</p>
      </CardContent>
    </Card>
  );
}

function RagCard() {
  const { toast } = useToast();
  const { data: s } = useQuickReplySettings();
  const save = useSaveQuickReplySettings();
  const test = useTestRagConnection();
  const [url, setUrl] = useState("");
  const [timeoutMs, setTimeoutMs] = useState("1500");
  const [minConf, setMinConf] = useState([60]);

  useEffect(() => {
    if (!s) return;
    setUrl(s.ragBaseUrl ?? "");
    setTimeoutMs(String(s.ragTimeoutMs));
    setMinConf([s.minConfidence]);
  }, [s]);

  const dirty = !!s && (url.trim() !== (s.ragBaseUrl ?? "") || Number(timeoutMs) !== s.ragTimeoutMs || minConf[0] !== s.minConfidence);
  const submit = async (ragEnabled: boolean) => {
    try {
      await save.mutateAsync({ ragBaseUrl: url.trim() || null, ragTimeoutMs: Number(timeoutMs), minConfidence: minConf[0], ragEnabled });
      toast({ title: "Configuração salva" });
    } catch (err) {
      toast({ title: "Não foi possível salvar", description: qrErrorMessage(err, "Tente novamente."), variant: "destructive" });
    }
  };
  const runTest = async () => {
    try {
      const r = await test.mutateAsync();
      toast(r.ok
        ? { title: "Servidor RAG respondeu", description: `Tempo: ${r.ms} ms. Agora você pode ativar o fallback.` }
        : { title: "Servidor RAG não respondeu", description: RAG_STATUS_LABEL[r.status] ?? r.status, variant: "destructive" });
    } catch (err) {
      toast({ title: "Falha no teste", description: qrErrorMessage(err, ""), variant: "destructive" });
    }
  };

  const status = !s?.ragBaseUrl ? "NAO_CONFIGURADO" : s.lastHealthStatus;
  const healthy = s?.lastHealthStatus === "OK";
  return (
    <Card className="lg:col-span-3">
      <CardHeader className="flex flex-row items-start justify-between space-y-0 gap-4">
        <div>
          <CardTitle className="text-lg flex items-center gap-2"><PlugZap className="h-4 w-4" />Integração com servidor RAG</CardTitle>
          <CardDescription>O SuporteTI só consulta o RAG quando nenhum modelo atinge a confiança mínima.</CardDescription>
        </div>
        <Badge variant="outline" className={cn("whitespace-nowrap", s?.ragEnabled ? "border-emerald-300/70 bg-emerald-50 text-emerald-700" : "border-amber-400/60 bg-amber-50 text-amber-800")}>
          {s?.ragEnabled ? "Ativo" : status ? RAG_STATUS_LABEL[status] ?? status : "Não testado"}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="rag-url">Endereço base</Label>
            <Input id="rag-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://rag.interno.exemplo.com" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rag-timeout">Tempo-limite (ms)</Label>
            <Input id="rag-timeout" type="number" min={200} max={5000} step={100} value={timeoutMs} onChange={(e) => setTimeoutMs(e.target.value)} />
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex justify-between text-sm"><Label>Confiança mínima dos modelos (abaixo disso: RAG ou resposta manual)</Label><span className="tabular-nums font-medium">{minConf[0]}%</span></div>
          <Slider value={minConf} onValueChange={setMinConf} min={30} max={95} step={5} aria-label="Confiança mínima" />
        </div>
        <div className="rounded-md bg-muted/40 p-3 text-xs space-y-1 text-muted-foreground">
          <p className="flex items-center gap-2"><ShieldCheck className="h-3.5 w-3.5 shrink-0" />Token: variável <code>RAG_API_TOKEN</code> no servidor ({s?.tokenConfigured ? "definida" : "não definida"}); nunca fica no banco nem na tela.</p>
          <p className="flex items-center gap-2"><ShieldCheck className="h-3.5 w-3.5 shrink-0" />CPF, CNS, e-mail e telefone são retirados do texto antes de enviar ao RAG (LGPD).</p>
          {s?.lastHealthAt ? <p>Último teste: {format(new Date(s.lastHealthAt), "dd/MM/yyyy HH:mm")} — {RAG_STATUS_LABEL[s.lastHealthStatus ?? ""] ?? s.lastHealthStatus}{s.lastHealthMs != null ? ` (${s.lastHealthMs} ms)` : ""}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={!dirty || save.isPending} onClick={() => void submit(false)}>Salvar</Button>
          <Button variant="outline" disabled={dirty || !s?.ragBaseUrl || test.isPending} onClick={() => void runTest()} title={dirty ? "Salve antes de testar" : undefined}>
            {test.isPending ? "Testando..." : "Testar conexão"}
          </Button>
          <div className="flex items-center gap-2">
            <Switch id="rag-on" checked={!!s?.ragEnabled} disabled={dirty || save.isPending || (!s?.ragEnabled && !healthy)} onCheckedChange={(v) => void submit(v)} />
            <Label htmlFor="rag-on" className="text-sm text-muted-foreground">Ativar fallback para RAG {healthy ? "" : "(libera após teste OK)"}</Label>
          </div>
        </div>
        <div>
          <p className="text-sm font-medium mb-2">Contrato da API (v1)</p>
          <div className="rounded-md border divide-y">
            {ENDPOINTS.map((e) => (
              <div key={e.path} className="flex items-center gap-3 px-3 py-2 text-sm">
                <Badge variant="outline" className={cn("w-12 justify-center font-mono text-[10px]", e.method === "GET" ? "bg-emerald-50 text-emerald-700" : "bg-primary/5 text-primary")}>{e.method}</Badge>
                <code className="text-xs">{e.path}</code>
                <span className="text-xs text-muted-foreground ml-auto text-right">{e.desc}</span>
              </div>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default function QuickRepliesMonitoringPage() {
  const [days, setDays] = useState("30");
  const { data: m, isLoading, isError } = useQuickReplyMetrics(Number(days));
  const latencyOk = m?.latency.p95Ms != null && m.latency.p95Ms < m.latency.targetMs;
  const daily = (m?.latency.daily ?? []).map((d) => ({ dia: d.day.slice(8, 10) + "/" + d.day.slice(5, 7), p95: d.p95Ms / 1000 }));
  const top = (m?.topTemplates ?? []).map((t) => ({ nome: t.title.length > 30 ? `${t.title.slice(0, 28)}…` : t.title, usos: t.inserted }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs text-muted-foreground flex items-center gap-1">
            <Link href="/relatorios" className="hover:underline">Relatórios</Link><ChevronRight className="h-3 w-3" />Respostas Rápidas & RAG
          </p>
          <h1 className="text-3xl font-bold tracking-tight">Monitoramento de Respostas Rápidas</h1>
          <p className="text-muted-foreground mt-1">Desempenho real das sugestões e preparação da integração com o servidor RAG.</p>
        </div>
        <div className="flex items-center gap-3">
          <Button variant="outline" asChild><Link href="/respostas-rapidas"><BookOpen className="mr-2 h-4 w-4" />Modelos e base</Link></Button>
          <Select value={days} onValueChange={setDays}>
            <SelectTrigger className="w-[150px]" aria-label="Período"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="7">Últimos 7 dias</SelectItem>
              <SelectItem value="30">Últimos 30 dias</SelectItem>
              <SelectItem value="90">Últimos 90 dias</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {isError ? <p className="text-sm text-destructive">Não foi possível carregar as métricas.</p> : null}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <Kpi icon={Timer} label="Tempo da sugestão (p95)" value={isLoading ? "…" : secs(m?.latency.p95Ms ?? null)}
          extra={m?.latency.p95Ms != null ? <p className={cn("text-xs font-medium", latencyOk ? "text-emerald-700" : "text-amber-700")}>{latencyOk ? "Dentro da meta" : "Fora da meta"} (&lt; 2 s)</p> : null}
          hint={`${m?.latency.samples ?? 0} medições no servidor.`} />
        <Kpi icon={Target} label="Precisão de intenção" value={isLoading ? "…" : pct(m?.precision.rate ?? null)} hint={`${m?.precision.inserted ?? 0} inseridas de ${m?.precision.shown ?? 0} exibidas.`} />
        <Kpi icon={Zap} label="Respostas com modelo" value={isLoading ? "…" : pct(m?.templateUsage.rate ?? null)} hint={`${m?.templateUsage.messagesWithTemplate ?? 0} de ${m?.templateUsage.staffMessages ?? 0} mensagens de atendentes.`} />
        <Kpi icon={Star} label="Satisfação (CSAT)" value={isLoading ? "…" : m?.csat.average == null ? "—" : `${m.csat.average.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} / 5`} hint={`${m?.csat.count ?? 0} avaliação(ões) de chamados no período.`} />
        <Card className={cn(!m?.rag.enabled && "border-dashed")}>
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0 gap-2">
            <CardTitle className="text-sm font-medium text-muted-foreground leading-snug">Respostas por IA (RAG)</CardTitle>
            <Bot className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent className="space-y-1">
            <div className="text-2xl font-bold text-muted-foreground">{m?.rag.enabled ? "Ativo" : "—"}</div>
            {!m?.rag.enabled ? <Badge variant="outline" className="font-normal">Aguardando integração</Badge> : null}
            <p className="text-[11px] text-muted-foreground leading-snug">{m?.fallbackCount ?? 0} chamado(s) sem modelo confiável no período.</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Tempo de resposta da sugestão</CardTitle>
            <CardDescription>Percentil 95 por dia, em segundos</CardDescription>
          </CardHeader>
          <CardContent className="h-[260px]">
            {daily.length === 0 ? <p className="text-sm text-muted-foreground">Sem medições no período.</p> : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={daily} margin={{ top: 10, right: 16, left: -10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                  <XAxis dataKey="dia" tickLine={false} axisLine={false} fontSize={12} />
                  <YAxis domain={[0, (max: number) => Math.max(2.2, Math.ceil(max * 2) / 2)]} ticks={daily.some((d) => d.p95 > 2) ? undefined : [0, 0.5, 1, 1.5, 2]} tickLine={false} axisLine={false} fontSize={12} />
                  <Tooltip formatter={(v: number) => [`${v.toFixed(2)} s`, "p95"]} />
                  <ReferenceLine y={2} stroke="#b45309" strokeDasharray="4 4" label={{ value: "meta 2 s", position: "insideTopRight", fontSize: 11, fill: "#b45309" }} />
                  <Line type="monotone" dataKey="p95" stroke="#1B3B6E" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Modelos mais usados</CardTitle>
            <CardDescription>Inserções nos últimos {days} dias</CardDescription>
          </CardHeader>
          <CardContent className="h-[260px]">
            {top.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum modelo inserido no período.</p> : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={top} layout="vertical" margin={{ top: 0, right: 16, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="hsl(var(--border))" />
                  <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} fontSize={12} />
                  <YAxis type="category" dataKey="nome" width={210} tickLine={false} axisLine={false} fontSize={11} />
                  <Tooltip />
                  <Bar dataKey="usos" fill="#2B5B9E" radius={[0, 4, 4, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2"><Activity className="h-4 w-4" />Fila de fallback humano</CardTitle>
            <CardDescription>Chamados abertos sem modelo confiável e ainda sem resposta com modelo — candidatos a novos modelos.</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow><TableHead>Chamado</TableHead><TableHead className="text-right">Melhor</TableHead><TableHead className="text-right">Quando</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {(m?.fallbackQueue ?? []).map((f) => (
                  <TableRow key={f.ticketId}>
                    <TableCell>
                      <Link href={`/chamados/${f.ticketId}`} className="font-medium text-sm hover:underline">#{f.ticketId}</Link>
                      <p className="text-[11px] text-muted-foreground">{f.title}</p>
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-amber-700">{f.bestConfidence}%</TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground">{format(new Date(f.at), "dd/MM HH:mm")}</TableCell>
                  </TableRow>
                ))}
                {!isLoading && (m?.fallbackQueue.length ?? 0) === 0 ? <TableRow><TableCell colSpan={3} className="text-center text-sm text-muted-foreground py-6">Fila vazia.</TableCell></TableRow> : null}
              </TableBody>
            </Table>
            <div className="mt-3 grid grid-cols-2 gap-2 text-center text-xs">
              <div className="rounded-md border p-2"><p className="text-muted-foreground">Modelos ativos</p><p className="text-base font-semibold">{m?.knowledge.activeTemplates ?? "—"}</p></div>
              <div className="rounded-md border p-2"><p className="text-muted-foreground">Trechos aprovados</p><p className="text-base font-semibold">{m?.knowledge.sections ?? "—"}</p></div>
            </div>
            {m?.knowledge.pending ? (
              <Button variant="outline" size="sm" className="w-full mt-3" asChild>
                <Link href="/respostas-rapidas?aba=base">{m.knowledge.pending} documento(s) aguardando aprovação</Link>
              </Button>
            ) : null}
          </CardContent>
        </Card>
        <RagCard />
      </div>
    </div>
  );
}
