import { Link, useLocation } from "wouter";
import { FlaskConical } from "lucide-react";
import { cn } from "@/lib/utils";

const SCREENS = [
  { href: "/preview/respostas-rapidas/chamado", label: "1. Chamado com Respostas Rápidas" },
  { href: "/preview/respostas-rapidas/modelos", label: "2. Modelos de Resposta" },
  { href: "/preview/respostas-rapidas/painel", label: "3. Monitoramento & RAG" },
];

export function PrototypeNav() {
  const [location] = useLocation();
  return (
    <div className="rounded-lg border border-dashed border-primary/30 bg-primary/5 px-4 py-3 space-y-2">
      <p className="text-xs text-primary flex items-center gap-2 font-medium">
        <FlaskConical className="h-3.5 w-3.5" />
        Protótipo — dados de exemplo, nada é salvo. Use para aprovar o layout antes da implementação.
      </p>
      <nav className="flex flex-wrap gap-2">
        {SCREENS.map((s) => (
          <Link
            key={s.href}
            href={s.href}
            className={cn(
              "rounded-md px-3 py-1.5 text-xs font-medium border transition-colors",
              location === s.href ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted",
            )}
          >
            {s.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
