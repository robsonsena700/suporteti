// Regras de avaliação do atendimento (puras, testadas em scripts/src/test-ticket-rating-policy-unit.ts).
//
// - Avalia: somente quem ABRIU o chamado (qualquer perfil), com o chamado Resolvido, uma única vez.
// - Autoavaliação bloqueada: quem abriu e também era o responsável não avalia.
// - Vê a nota/motivo/comentário de um chamado: somente quem abriu (quem deu a nota) e o ADMIN.
//   O responsável e a equipe não veem a avaliação individual (evita constrangimento e
//   questionamentos posteriores ao usuário). Indicadores agregados (dashboard/relatórios) seguem
//   as regras próprias desses relatórios.

export type RatingTicket = {
  status: string;
  createdById: number;
  assignedToId: number | null;
};

export type RatingActor = { userId: number; role: string };

export function canViewTicketRating(ticket: Pick<RatingTicket, "createdById">, actor: RatingActor): boolean {
  return actor.role === "ADMIN" || ticket.createdById === actor.userId;
}

export type RateDecision = { ok: true } | { ok: false; status: number; error: string };

export function canRateTicket(ticket: RatingTicket, actor: RatingActor, alreadyRated: boolean): RateDecision {
  if (ticket.createdById !== actor.userId) {
    return { ok: false, status: 403, error: "Apenas quem abriu o chamado pode avaliá-lo." };
  }
  if (ticket.assignedToId != null && ticket.assignedToId === actor.userId) {
    return { ok: false, status: 403, error: "Você não pode avaliar um atendimento feito por você mesmo." };
  }
  if (ticket.status !== "RESOLVED") {
    return { ok: false, status: 400, error: "O chamado precisa estar resolvido para ser avaliado." };
  }
  if (alreadyRated) {
    return { ok: false, status: 409, error: "Este chamado já foi avaliado." };
  }
  return { ok: true };
}

/** Pode ser convidado a avaliar (lista, tela do chamado e e-mail). */
export function isRatingPending(ticket: RatingTicket, actor: RatingActor, alreadyRated: boolean): boolean {
  return canRateTicket(ticket, actor, alreadyRated).ok;
}
