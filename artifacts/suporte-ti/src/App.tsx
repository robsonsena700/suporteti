import { Switch, Route, Router as WouterRouter, useLocation } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/lib/auth";
import { ChatNotificationProvider } from "@/lib/chat-notifications";
import { AppLayout } from "@/components/layout/app-layout";
import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorBoundary } from "@/components/error-boundary";

// Pages
const Login = lazy(() => import("@/pages/login"));
const ForgotPassword = lazy(() => import("@/pages/forgot-password"));
const ResetPassword = lazy(() => import("@/pages/reset-password"));
const Register = lazy(() => import("@/pages/register"));
const Pending = lazy(() => import("@/pages/pending"));
const Dashboard = lazy(() => import("@/pages/dashboard"));
const Tickets = lazy(() => import("@/pages/tickets"));
const NewTicket = lazy(() => import("@/pages/new-ticket"));
const TicketDetail = lazy(() => import("@/pages/ticket-detail"));
const TicketReceipt = lazy(() => import("@/pages/ticket-receipt"));
const Reports = lazy(() => import("@/pages/reports"));
const Settings = lazy(() => import("@/pages/settings"));
const Profile = lazy(() => import("@/pages/profile"));
const Chat = lazy(() => import("@/pages/chat"));
const PriorityPreview = lazy(() => import("@/pages/priority-preview"));
const QuickRepliesTicketPreview = lazy(() => import("@/pages/preview/respostas-rapidas/chamado"));
const QuickReplyTemplatesPreview = lazy(() => import("@/pages/preview/respostas-rapidas/modelos"));
const QuickRepliesMonitoringPreview = lazy(() => import("@/pages/preview/respostas-rapidas/painel"));
const NotFound = lazy(() => import("@/pages/not-found"));
const PrivacyPolicyPage = lazy(() => import("@/pages/privacy-document").then((m) => ({ default: m.PrivacyPolicyPage })));
const TermsOfUsePage = lazy(() => import("@/pages/privacy-document").then((m) => ({ default: m.TermsOfUsePage })));
const PrivacyCenter = lazy(() => import("@/pages/privacy-center"));

const queryClient = new QueryClient();

function dbg(event: Record<string, unknown>) {
  const reporter = (window as any).__ti_dbg as undefined | ((payload: Record<string, unknown>) => Promise<void> | void);
  if (typeof reporter !== "function") return;
  try {
    void reporter(event);
  } catch {}
}

function Redirect({ to }: { to: string }) {
  const [, setLocation] = useLocation();
  useEffect(() => {
    dbg({
      level: "info",
      source: "router.redirect",
      from: window.location.pathname,
      to,
    });
    setLocation(to);
  }, [setLocation, to]);
  return null;
}

function RouteLoadingState() {
  return (
    <div className="min-h-[50vh] flex items-center justify-center">
      <div className="animate-spin w-8 h-8 border-4 border-primary border-t-transparent rounded-full" />
    </div>
  );
}

function RouteConnectionErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="min-h-[50vh] flex flex-col items-center justify-center gap-4 px-4 text-center">
      <p className="text-sm text-muted-foreground max-w-sm">
        Não foi possível confirmar sua sessão. Verifique sua conexão com a internet e tente novamente.
      </p>
      <Button type="button" onClick={onRetry}>
        Tentar novamente
      </Button>
    </div>
  );
}

function ProtectedRoute({ component: Component, ...rest }: any) {
  const { user, isLoading, isConnectionError, retry } = useAuth();

  if (isLoading) {
    dbg({
      level: "info",
      source: "router.protected_loading",
      path: window.location.pathname,
    });
    // Antes isso retornava `null`: nada era renderizado enquanto a sessão
    // carregava. Em conexões lentas (tipicamente mobile) isso aparecia como
    // uma tela em branco — às vezes por tempo suficiente para parecer travado.
    return <RouteLoadingState />;
  }

  if (isConnectionError) {
    dbg({
      level: "warn",
      source: "router.protected_connection_error",
      path: window.location.pathname,
    });
    // A sessão não pôde ser confirmada por falha de rede/timeout (não por
    // token inválido). Oferece retry em vez de redirecionar para o login,
    // o que derrubaria uma sessão válida por uma falha passageira.
    return <RouteConnectionErrorState onRetry={retry} />;
  }

  return (
    <Route
      {...rest}
      component={(props) => {
        // Redirections logic handled in AppLayout slightly, but let's be strict here
        if (!user) {
          return <Redirect to="/" />;
        }
        // A Central de Privacidade fica disponível a qualquer titular, inclusive com cadastro pendente.
        const isPrivacyCenter = window.location.pathname === "/privacidade";
        if (user.status === "PENDING" && window.location.pathname !== "/pendente" && !isPrivacyCenter) {
          return <Redirect to="/pendente" />;
        }
        if (!user.birthDate && window.location.pathname !== "/perfil" && !isPrivacyCenter) {
          return <Redirect to="/perfil" />;
        }
        if (rest.adminOnly && user.role !== "ADMIN") {
          return <Redirect to="/dashboard" />;
        }
        if (Array.isArray(rest.roles) && rest.roles.length > 0 && !rest.roles.includes(user.role)) {
          return <Redirect to="/dashboard" />;
        }
        return <Component {...props} />;
      }}
    />
  );
}

function Router() {
  return (
    <AppLayout>
      <Suspense
        fallback={
          <div className="min-h-[50vh] flex items-center justify-center">
            <div className="animate-spin w-8 h-8 border-4 border-primary border-t-transparent rounded-full" />
          </div>
        }
      >
        <Switch>
          <Route path="/" component={Login} />
          <Route path="/esqueci-senha" component={ForgotPassword} />
          <Route path="/redefinir-senha" component={ResetPassword} />
          <Route path="/registro" component={Register} />
          <Route path="/politica-de-privacidade" component={PrivacyPolicyPage} />
          <Route path="/termos-de-uso" component={TermsOfUsePage} />
          <ProtectedRoute path="/privacidade" component={PrivacyCenter} />
          
          <ProtectedRoute path="/pendente" component={Pending} />
          <ProtectedRoute path="/dashboard" component={Dashboard} />
          <ProtectedRoute path="/chamados" component={Tickets} />
          <ProtectedRoute path="/chamados/novo" component={NewTicket} roles={["ADMIN", "COORDINATOR", "ANALYST", "GESTOR", "USER"]} />
          <ProtectedRoute path="/chamados/:id/comprovante" component={TicketReceipt} />
          <ProtectedRoute path="/chamados/:id" component={TicketDetail} />
          <ProtectedRoute path="/chat" component={Chat} roles={["ADMIN", "COORDINATOR", "ANALYST"]} />
          <ProtectedRoute path="/relatorios" component={Reports} roles={["ADMIN", "COORDINATOR", "ANALYST", "GESTOR"]} />
          <ProtectedRoute path="/configuracoes" component={Settings} />
          <ProtectedRoute path="/perfil" component={Profile} />
          <Route path="/preview/prioridades" component={PriorityPreview} />
          <ProtectedRoute path="/preview/respostas-rapidas/chamado" component={QuickRepliesTicketPreview} roles={["ADMIN", "COORDINATOR", "ANALYST"]} />
          <ProtectedRoute path="/preview/respostas-rapidas/modelos" component={QuickReplyTemplatesPreview} roles={["ADMIN", "ANALYST"]} />
          <ProtectedRoute path="/preview/respostas-rapidas/painel" component={QuickRepliesMonitoringPreview} roles={["ADMIN", "ANALYST"]} />
  
          <Route component={NotFound} />
        </Switch>
      </Suspense>
    </AppLayout>
  );
}

function DebugOverlay() {
  const enabled = useMemo(() => {
    try {
      return new URLSearchParams(window.location.search).get("dbgview") === "1";
    } catch {
      return false;
    }
  }, []);

  const [events, setEvents] = useState<Array<Record<string, unknown>>>([]);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => {
      try {
        const dump = (window as any).__ti_dbg_dump as undefined | (() => Array<Record<string, unknown>>);
        const next = typeof dump === "function" ? dump() : [];
        setEvents(next);
      } catch {}
    }, 500);
    return () => window.clearInterval(id);
  }, [enabled]);

  if (!enabled) return null;

  const text = JSON.stringify(events.slice(-80), null, 2);

  return (
    <div className="fixed bottom-3 right-3 z-[9999] w-[92vw] max-w-[520px] rounded-md border bg-background shadow-lg">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold truncate">Diagnóstico (dbgview=1)</p>
          <p className="text-[11px] text-muted-foreground truncate">mobile-white-screen</p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setCollapsed((v) => !v)}>
            {collapsed ? "Expandir" : "Recolher"}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(text);
              } catch {}
            }}
          >
            Copiar logs
          </Button>
        </div>
      </div>
      {collapsed ? null : (
        <pre className="max-h-[45vh] overflow-auto p-3 text-[10px] leading-relaxed">
          {text}
        </pre>
      )}
    </div>
  );
}

function App() {
  useEffect(() => {
    dbg({
      level: "info",
      source: "app.mount",
      baseUrl: import.meta.env.BASE_URL,
    });
  }, []);
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
            <AuthProvider>
              <ChatNotificationProvider>
                <Router />
              </ChatNotificationProvider>
            </AuthProvider>
          </WouterRouter>
          <DebugOverlay />
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;
