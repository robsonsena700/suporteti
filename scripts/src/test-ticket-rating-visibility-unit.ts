import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "../..");
const utils = await import(pathToFileURL(path.join(root, "artifacts/suporte-ti/src/lib/tickets-utils.ts")).href);
const policy = await import(pathToFileURL(path.join(root, "artifacts/api-server/src/lib/ticket-rating-policy.ts")).href);
const email = await import(pathToFileURL(path.join(root, "artifacts/api-server/src/lib/ticket-notification-email.ts")).href);

const { canViewResolvedTicketRating, canCreateTicketMessage, canRateResolvedTicket } = utils as any;
const { canViewTicketRating, canRateTicket, isRatingPending } = policy as any;
const { shouldInviteRating, eventsResolveTicket, buildTicketNotificationEmail } = email as any;

// ── Tela: quem vê a avaliação individual (só quem abriu e o ADMIN) ──
assert.equal(canViewResolvedTicketRating({ isAuthenticated: false, role: "ADMIN", status: "RESOLVED" }), false);
assert.equal(canViewResolvedTicketRating({ isAuthenticated: true, role: "ADMIN", status: "RESOLVED" }), true);
assert.equal(canViewResolvedTicketRating({ isAuthenticated: true, role: "USER", status: "RESOLVED", isCreator: true }), true);
assert.equal(canViewResolvedTicketRating({ isAuthenticated: true, role: "GESTOR", status: "RESOLVED", isCreator: true }), true);
for (const role of ["USER", "ANALYST", "COORDINATOR", "GESTOR"]) {
  assert.equal(canViewResolvedTicketRating({ isAuthenticated: true, role, status: "RESOLVED", isCreator: false }), false, role);
}
assert.equal(canViewResolvedTicketRating({ isAuthenticated: true, role: "ADMIN", status: "OPEN" }), false);
assert.equal(canViewResolvedTicketRating({ isAuthenticated: true, role: null, status: "RESOLVED" }), false);

// ── Tela: quem pode avaliar ──
const base = { createdById: 10, assignedToId: 20, status: "RESOLVED", alreadyRated: false };
assert.equal(canRateResolvedTicket({ ...base, userId: 10 }), true);
assert.equal(canRateResolvedTicket({ ...base, userId: 20 }), false); // responsável não avalia
assert.equal(canRateResolvedTicket({ ...base, userId: 10, alreadyRated: true }), false);
assert.equal(canRateResolvedTicket({ ...base, userId: 10, status: "CLOSED" }), false);
assert.equal(canRateResolvedTicket({ ...base, userId: 10, assignedToId: 10 }), false); // autoavaliação
assert.equal(canRateResolvedTicket({ ...base, userId: null }), false);

assert.equal(canCreateTicketMessage({ canInteract: true, status: "OPEN" }), true);
assert.equal(canCreateTicketMessage({ canInteract: true, status: "CLOSED" }), false);
assert.equal(canCreateTicketMessage({ canInteract: true, status: "RESOLVED" }), false);
assert.equal(canCreateTicketMessage({ canInteract: false, status: "OPEN" }), false);

// ── API: mesmas regras ──
const t = { status: "RESOLVED", createdById: 10, assignedToId: 20 };
assert.equal(canViewTicketRating(t, { userId: 10, role: "USER" }), true);
assert.equal(canViewTicketRating(t, { userId: 1, role: "ADMIN" }), true);
assert.equal(canViewTicketRating(t, { userId: 20, role: "ANALYST" }), false); // quem resolveu não vê
assert.equal(canViewTicketRating(t, { userId: 30, role: "COORDINATOR" }), false);
assert.deepEqual(canRateTicket(t, { userId: 10, role: "GESTOR" }, false), { ok: true }); // qualquer perfil que abriu
assert.equal(canRateTicket(t, { userId: 1, role: "ADMIN" }, false).status, 403); // admin não avalia chamado de outro
assert.equal(canRateTicket({ ...t, assignedToId: 10 }, { userId: 10, role: "ANALYST" }, false).status, 403);
assert.equal(canRateTicket({ ...t, status: "IN_PROGRESS" }, { userId: 10, role: "USER" }, false).status, 400);
assert.equal(canRateTicket(t, { userId: 10, role: "USER" }, true).status, 409);
assert.equal(isRatingPending(t, { userId: 10, role: "USER" }, false), true);
assert.equal(isRatingPending(t, { userId: 20, role: "ANALYST" }, false), false);

// ── E-mail: convite para avaliar ──
const ev = (detail: string, type = "TICKET_UPDATED") => ({ id: 1, ticketId: 5, type, actorUserId: 20, actorName: "Ana", detail, toAssignedToName: null, createdAt: new Date("2026-12-03T12:00:00Z") });
const ticket = { id: 5, title: "Impressora", type: "HARDWARE", priority: "HIGH", status: "RESOLVED", createdById: 10, assignedToId: 20 };
assert.equal(eventsResolveTicket([ev("status: IN_PROGRESS -> RESOLVED")]), true);
assert.equal(eventsResolveTicket([ev("priority: LOW -> HIGH\nstatus: OPEN -> RESOLVED")]), true);
assert.equal(eventsResolveTicket([ev("status: RESOLVED -> IN_PROGRESS")]), false);
assert.equal(eventsResolveTicket([ev("x", "MESSAGE_SENT")]), false);
const resolved = [ev("status: IN_PROGRESS -> RESOLVED")];
assert.equal(shouldInviteRating({ ticket, recipientId: 10, events: resolved, alreadyRated: false }), true);
assert.equal(shouldInviteRating({ ticket, recipientId: 20, events: resolved, alreadyRated: false }), false); // responsável
assert.equal(shouldInviteRating({ ticket, recipientId: 10, events: resolved, alreadyRated: true }), false);
assert.equal(shouldInviteRating({ ticket: { ...ticket, assignedToId: 10 }, recipientId: 10, events: resolved, alreadyRated: false }), false);
assert.equal(shouldInviteRating({ ticket: { ...ticket, status: "IN_PROGRESS" }, recipientId: 10, events: resolved, alreadyRated: false }), false);

const recipient = { id: 10, name: "Maria Souza", email: "maria@x.com", role: "USER", status: "ACTIVE" };
const withInvite = buildTicketNotificationEmail({ recipient, isRequester: true, ticket, events: resolved, ticketUrl: "https://s/chamados/5", ratingUrl: "https://s/chamados/5?avaliar=1" });
assert.ok(withInvite.html.includes("Avaliar atendimento") && withInvite.html.includes("https://s/chamados/5?avaliar=1"));
assert.ok(withInvite.text.includes("https://s/chamados/5?avaliar=1"));
const noInvite = buildTicketNotificationEmail({ recipient, isRequester: true, ticket, events: resolved, ticketUrl: "https://s/chamados/5" });
assert.ok(!noInvite.html.includes("Avaliar atendimento"));

console.log("Teste unitário de avaliação (visibilidade, permissão e convite) concluído com sucesso.");
