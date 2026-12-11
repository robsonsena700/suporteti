import { Router, type IRouter } from "express";
import { requireActive, requireAuth } from "../middlewares/auth";
import { createInMemoryRateLimiter } from "../lib/rate-limit";
import { logger } from "../lib/logger";
import { SPELLCHECK_MAX_CHARS, SpellcheckUnavailableError, checkText, languageToolUrl } from "../lib/spellcheck";

const router: IRouter = Router();
const limiter = createInMemoryRateLimiter({ windowMs: 60_000, max: 60 }); // 60 revisões/min/usuário

router.get("/spellcheck/status", requireAuth, requireActive, (_req, res): void => {
  res.json({ available: Boolean(languageToolUrl()), language: "pt-BR", maxChars: SPELLCHECK_MAX_CHARS });
});

router.post("/spellcheck", requireAuth, requireActive, async (req, res): Promise<void> => {
  const u = req.user!;
  const lim = limiter.check(String(u.userId));
  if (!lim.allowed) {
    res.setHeader("Retry-After", String(lim.retryAfterSeconds));
    res.status(429).json({ error: "Muitas revisões em pouco tempo. Aguarde alguns segundos." });
    return;
  }
  const text = typeof req.body?.text === "string" ? req.body.text : "";
  if (!text.trim()) { res.json({ issues: [] }); return; }
  if (text.length > SPELLCHECK_MAX_CHARS) {
    res.status(413).json({ error: `Texto muito longo para revisar (máx. ${SPELLCHECK_MAX_CHARS} caracteres).` });
    return;
  }
  const t0 = Date.now();
  try {
    const issues = await checkText(text);
    res.json({ issues, ms: Date.now() - t0 });
  } catch (err) {
    if (err instanceof SpellcheckUnavailableError) {
      // Sem conteúdo do texto no log (privacidade).
      logger.warn({ reason: err.message, chars: text.length }, "spellcheck.unavailable");
      res.status(503).json({ error: "Corretor indisponível no momento.", available: false });
      return;
    }
    throw err;
  }
});

export default router;
