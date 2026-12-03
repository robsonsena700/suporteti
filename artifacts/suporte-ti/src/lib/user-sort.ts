// Ordenação e busca de usuários usadas nos seletores de responsável e colaboradores.

function normalize(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** Ordem alfabética (pt-BR), sem diferenciar acentos e maiúsculas. */
export function sortUsersByName<T extends { name: string }>(users: T[]): T[] {
  return [...users].sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }));
}

export function filterUsersByQuery<T extends { name: string; email: string }>(users: T[], query: string): T[] {
  const q = normalize(query.trim());
  if (!q) return users;
  return users.filter((u) => normalize(`${u.name} ${u.email}`).includes(q));
}
