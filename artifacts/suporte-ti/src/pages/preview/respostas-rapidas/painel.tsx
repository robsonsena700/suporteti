import { useState } from "react";
import { Link } from "wouter";
import { Activity, Bot, CheckCircle2, ChevronRight, Gauge, PlugZap, ShieldCheck, Star, Target, Timer, Zap } from "lucide-react";
import {
  Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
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
import { PrototypeNav } from "./prototype-nav";
import { TEMPLATES } from "./data";

const LATENCY = ["01/12", "02/12", "03/12", "04/12", "05/12", "06/12", "07/12", "08/12", "09/12"].map((d, i) => ({
  dia: d, p95: [0.42, 0.38, 0.51, 0.35, 0.33, 0.36, 0.31, 0.29, 0.31][i],
}));
const TOP = [...TEMPLATES].sort((a, b) => b.uses30d - a.uses30d).slice(0, 6).map((t) => ({ nome: t.title.length > 30 ? `${t.title.slice(0, 28)}…` : t.title, usos: t.uses30d }));
const FALLBACK = [
  { id: 1802, title: "Sistema fecha ao anexar laudo no prontuário", best: 0.34, age: "2 h" },
  { id: 1799, title: "Erro 503 ao gerar relatório de produção", best: 0.41, age: "5 h" },
  { id: 1794, title: "Leitor biométrico não reconhece digital", best: 0.22, age: "1 d" },
];
const ENDPOINTS = [
  { method: "GET", path: "/rag/v1/health", desc: "Status e versão do servidor RAG" },
  { method: "POST", path: "/rag/v1/suggest", desc: "Sugestão para um chamado sem modelo confiável" },
  { method: "POST", path: "/rag/v1/feedback", desc: "Aceita/editada/descartada — melhora o ranking" },
  { method: "POST", path: "/rag/v1/index", desc: "Sincroniza modelos e soluções de chamados resolvidos" },
];

function Kpi({ icon: Icon, label, value, hint, target, ok }: { icon: typeof Gauge; label: string; value: string; hint: string; target?: string; ok?: boolean }) {
  return (
    <Card>
      <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-sm font-medium text-muted-foreground leading-snug">{label}</CardTitle>
        <Icon className="h-4 w-4 text-muted-foreground" />
      </CardHeader>
      <CardContent className="space-y-1">
        <div className="text-2xl font-bold tabular-nums">{value}</div>
        {target ? (
          <p className={cn("text-xs font-medium", ok ? "text-emerald-700" : "text-amber-700")}>{ok ? "Dentro da meta" : "Fora da meta"} · {target}</p>
        ) : null}
        <p className="text-[11px] text-muted-foreground leading-snug">{hint}</p>
      </CardContent>
    </Card>
  );
}

export default function QuickRepliesMonitoringPreview() {
  const { toast } = useToast();
  const [period, setPeriod] = useState("30");
  const [endpoint, setEndpoint] = useState("");
  const [timeoutMs, setTimeoutMs] = useState("1500");
  const [minConf, setMinConf] = useState([60]);
  const [ragEnabled, setRagEnabled] = useState(false);
  const [testing, setTesting] = useState(false);

  const testConnection = () => {
    setTesting(true);
    setTimeout(() => {
      setTesting(false);
      toast({
        title: endpoint ? "Servidor RAG não respondeu" : "Informe o endereço do servidor RAG",
        description: endpoint ? "GET /rag/v1/health sem resposta em 1,5 s (simulação — ainda não existe servidor)." : undefined,
        variant: "destructive",
      });
    }, 700);
  };

  return (
    <div className="space-y-6">
      <PrototypeNav />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs text-muted-foreground flex items-center gap-1">
            <Link href="/relatorios" className="hover:underline">Relatórios</Link><ChevronRight className="h-3 w-3" />Respostas Rápidas & RAG
          </p>
          <h1 className="text-3xl font-bold tracking-tight">Monitoramento de Respostas Rápidas</h1>
          <p className="text-muted-foreground mt-1">Desempenho das sugestões e preparação da integração com o servidor RAG.</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground flex items-center gap-1"><ShieldCheck className="h-3.5 w-3.5" /> Administrador e Analista</span>
          <Select value={period} onValueChange={setPeriod}>
            <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="7">Últimos 7 dias</SelectItem>
              <SelectItem value="30">Últimos 30 dias</SelectItem>
              <SelectItem value="90">Últimos 90 dias</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <Kpi icon={Timer} label="Tempo da sugestão (p95)" value="0,31 s" target="meta < 2 s" ok hint="Medido no servidor a cada sugestão exibida." />
        <Kpi icon={Target} label="Precisão de intenção" value="81%" hint="Sugestões inseridas ÷ sugestões exibidas." />
        <Kpi icon={Zap} label="Respostas com modelo" value="37%" hint="Mensagens de atendentes que partiram de um modelo." />
        <Kpi icon={Star} label="Satisfação (CSAT)" value="4,6 / 5" hint="Avaliações dos chamados resolvidos no período." />
        <Card className="border-dashed">
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm font-medium text-muted-foreground leading-snug">Respostas por IA (RAG)</CardTitle>
            <Bot className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent className="space-y-1">
            <div className="text-2xl font-bold text-muted-foreground">—</div>
            <Badge variant="outline" className="font-normal">Aguardando integração</Badge>
            <p className="text-[11px] text-muted-foreground leading-snug">Taxa de uso automático aparece quando o RAG estiver ativo.</p>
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
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={LATENCY} margin={{ top: 10, right: 16, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                <XAxis dataKey="dia" tickLine={false} axisLine={false} fontSize={12} />
                <YAxis domain={[0, 2.2]} ticks={[0, 0.5, 1, 1.5, 2]} tickLine={false} axisLine={false} fontSize={12} />
                <Tooltip formatter={(v: number) => [`${v.toFixed(2)} s`, "p95"]} />
                <ReferenceLine y={2} stroke="#b45309" strokeDasharray="4 4" label={{ value: "meta 2 s", position: "insideTopRight", fontSize: 11, fill: "#b45309" }} />
                <Line type="monotone" dataKey="p95" stroke="#1B3B6E" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Modelos mais usados</CardTitle>
            <CardDescription>Inserções nos últimos {period} dias</CardDescription>
          </CardHeader>
          <CardContent className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={TOP} layout="vertical" margin={{ top: 0, right: 16, left: 8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="hsl(var(--border))" />
                <XAxis type="number" tickLine={false} axisLine={false} fontSize={12} />
                <YAxis type="category" dataKey="nome" width={210} tickLine={false} axisLine={false} fontSize={11} />
                <Tooltip />
                <Bar dataKey="usos" fill="#2B5B9E" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2"><Activity className="h-4 w-4" />Fila de fallback humano</CardTitle>
            <CardDescription>Chamados abertos sem modelo com confiança suficiente — candidatos a novos modelos.</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow><TableHead>Chamado</TableHead><TableHead className="text-right">Melhor</TableHead><TableHead className="text-right">Há</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {FALLBACK.map((f) => (
                  <TableRow key={f.id}>
                    <TableCell><p className="font-medium text-sm">#{f.id}</p><p className="text-[11px] text-muted-foreground">{f.title}</p></TableCell>
                    <TableCell className="text-right tabular-nums text-amber-700">{Math.round(f.best * 100)}%</TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground">{f.age}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Button variant="outline" size="sm" className="w-full mt-3" asChild>
              <Link href="/preview/respostas-rapidas/modelos">Criar modelo a partir de um chamado</Link>
            </Button>
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader className="flex flex-row items-start justify-between space-y-0 gap-4">
            <div>
              <CardTitle className="text-lg flex items-center gap-2"><PlugZap className="h-4 w-4" />Integração com servidor RAG</CardTitle>
              <CardDescription>API modular: o SuporteTI chama o RAG só quando nenhum modelo atinge a confiança mínima.</CardDescription>
            </div>
            <Badge variant="outline" className="border-amber-400/60 bg-amber-50 text-amber-800 whitespace-nowrap">Não configurado</Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Endereço base</Label>
                <Input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="https://rag.interno.whsbrasil.com" />
              </div>
              <div className="space-y-1.5">
                <Label>Tempo-limite (ms)</Label>
                <Input type="number" value={timeoutMs} onChange={(e) => setTimeoutMs(e.target.value)} />
              </div>
            </div>
            <div className="space-y-2">
              <div className="flex justify-between text-sm"><Label>Confiança mínima dos modelos antes do RAG</Label><span className="tabular-nums font-medium">{minConf[0]}%</span></div>
              <Slider value={minConf} onValueChange={setMinConf} min={40} max={95} step={5} />
            </div>
            <div className="rounded-md bg-muted/40 p-3 text-xs space-y-1 text-muted-foreground">
              <p className="flex items-center gap-2"><ShieldCheck className="h-3.5 w-3.5" />Token de acesso fica só no servidor (variável <code>RAG_API_TOKEN</code>), nunca no banco ou na tela.</p>
              <p className="flex items-center gap-2"><ShieldCheck className="h-3.5 w-3.5" />Nome, CPF, e-mail e telefone são removidos do texto antes de enviar ao RAG (LGPD).</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" onClick={testConnection} disabled={testing}>{testing ? "Testando..." : "Testar conexão"}</Button>
              <div className="flex items-center gap-2">
                <Switch id="rag" checked={ragEnabled} onCheckedChange={setRagEnabled} disabled />
                <Label htmlFor="rag" className="text-sm text-muted-foreground">Ativar fallback (libera após teste OK)</Label>
              </div>
            </div>

            <div>
              <p className="text-sm font-medium mb-2">Contrato da API</p>
              <div className="rounded-md border divide-y">
                {ENDPOINTS.map((e) => (
                  <div key={e.path} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <Badge variant="outline" className={cn("w-12 justify-center font-mono text-[10px]", e.method === "GET" ? "bg-emerald-50 text-emerald-700" : "bg-primary/5 text-primary")}>{e.method}</Badge>
                    <code className="text-xs">{e.path}</code>
                    <span className="text-xs text-muted-foreground ml-auto text-right">{e.desc}</span>
                    <CheckCircle2 className="h-3.5 w-3.5 text-muted-foreground/40" />
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
