import { useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getRoleLabel } from "@/lib/role-labels";
import { cn } from "@/lib/utils";
import { filterUsersByQuery, sortUsersByName } from "@/lib/user-sort";

export { filterUsersByQuery, sortUsersByName };

export type AssigneeOption = {
  id: number;
  name: string;
  email: string;
  role: string;
  assignedOpenTickets?: number;
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

/**
 * Seletor de responsável com busca: lista em ordem alfabética, mostra perfil e carga de chamados
 * em aberto e destaca o responsável atual.
 */
export function AssigneePicker({
  users,
  value,
  onChange,
  currentAssigneeId,
  disabled,
  placeholder = "Selecione o responsável",
  id,
}: {
  users: AssigneeOption[];
  value: string;
  onChange: (value: string) => void;
  currentAssigneeId?: number | null;
  disabled?: boolean;
  placeholder?: string;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const sorted = useMemo(() => sortUsersByName(users), [users]);
  const visible = useMemo(() => filterUsersByQuery(sorted, query), [sorted, query]);
  const selected = sorted.find((u) => String(u.id) === value) ?? null;

  return (
    <Popover
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (!v) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="h-auto min-h-10 w-full justify-between px-3 py-2 font-normal"
        >
          {selected ? (
            <span className="flex min-w-0 items-center gap-2 text-left">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
                {initials(selected.name)}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{selected.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {getRoleLabel(selected.role)}
                  {selected.assignedOpenTickets != null ? ` • ${selected.assignedOpenTickets} em aberto` : ""}
                </span>
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[--radix-popover-trigger-width] min-w-[300px] p-0"
        onOpenAutoFocus={(e) => {
          // Foca a busca sem rolar a página (evita o "pulo" da tela ao abrir).
          e.preventDefault();
          (e.target as HTMLElement | null)?.querySelector?.("input")?.focus({ preventScroll: true });
        }}
      >
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder="Buscar por nome ou e-mail..."
            autoCorrect="off"
            spellCheck={false}
            className="h-11 text-base sm:h-10 sm:text-sm"
          />
          <CommandList className="max-h-[45vh] sm:max-h-72">
            <CommandEmpty>Nenhum usuário encontrado.</CommandEmpty>
            <CommandGroup heading={`${visible.length} ${visible.length === 1 ? "usuário" : "usuários"} em ordem alfabética`}>
              {visible.map((u) => {
                const isSelected = String(u.id) === value;
                const isCurrent = currentAssigneeId != null && u.id === currentAssigneeId;
                return (
                  <CommandItem
                    key={u.id}
                    value={String(u.id)}
                    onSelect={() => {
                      onChange(String(u.id));
                      setOpen(false);
                      setQuery("");
                    }}
                    className="min-h-11 gap-2 sm:min-h-10"
                  >
                    <Check className={cn("h-4 w-4 shrink-0", isSelected ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">
                        {u.name}
                        {isCurrent ? <span className="ml-1.5 text-xs font-medium text-primary">(atual)</span> : null}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">{getRoleLabel(u.role)} • {u.email}</span>
                    </span>
                    {u.assignedOpenTickets != null ? (
                      <span
                        className="shrink-0 rounded-full border px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground"
                        title="Chamados em aberto sob responsabilidade"
                      >
                        {u.assignedOpenTickets} em aberto
                      </span>
                    ) : null}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
