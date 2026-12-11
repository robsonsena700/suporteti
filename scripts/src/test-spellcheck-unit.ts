import assert from "node:assert/strict";
import path from "node:path";
import http from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sc = (await import(pathToFileURL(path.resolve(__dirname, "../../artifacts/api-server/src/lib/spellcheck.ts")).href)) as any;

// Normalização da resposta do LanguageTool
const text = "Eu nao consigo imprimi as etiqueta.";
const issues = sc.normalizeMatches(text.length, [
  { offset: 3, length: 3, message: "Possível erro ortográfico.", replacements: [{ value: "não" }, { value: "nau" }], rule: { id: "HUNSPELL_RULE", issueType: "misspelling", category: { id: "TYPOS", name: "Erros ortográficos" } } },
  { offset: 4, length: 2, message: "sobreposto", replacements: [], rule: { id: "X" } },
  { offset: 15, length: 7, message: "Verbo", replacements: [{ value: "imprimir" }], rule: { id: "VERB", issueType: "grammar", category: { id: "GRAMMAR" } } },
  { offset: 26, length: 8, message: "Concordância", replacements: [{ value: "etiquetas" }], rule: { id: "AGREEMENT", issueType: "grammar", category: { id: "GRAMMAR" } } },
  { offset: 30, length: 50, message: "fora do texto", rule: { id: "Y" } },
  { offset: 0, length: 2, message: "estilo", rule: { id: "S", issueType: "style", category: { id: "STYLE" } } },
]);
assert.deepEqual(issues.map((i: any) => [i.offset, i.type]), [[0, "estilo"], [3, "ortografia"], [15, "gramatica"], [26, "gramatica"]]);
assert.deepEqual(issues[1].replacements, ["não", "nau"]);
assert.equal(text.slice(issues[1].offset, issues[1].offset + issues[1].length), "nao");

// Sem LANGUAGETOOL_URL: indisponível
delete process.env.LANGUAGETOOL_URL;
assert.equal(sc.languageToolUrl(), null);
await assert.rejects(() => sc.checkText("teste"), sc.SpellcheckUnavailableError);
process.env.LANGUAGETOOL_URL = "ftp://x";
assert.equal(sc.languageToolUrl(), null);

// Servidor LanguageTool simulado: confere os parâmetros enviados
let received: URLSearchParams | null = null;
const srv = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    received = new URLSearchParams(body);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ matches: [{ offset: 3, length: 3, message: "Erro", replacements: [{ value: "não" }], rule: { id: "HUNSPELL_RULE", issueType: "misspelling" } }] }));
  });
});
await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
const port = (srv.address() as { port: number }).port;
process.env.LANGUAGETOOL_URL = `http://127.0.0.1:${port}/`;
const r = await sc.checkText(text);
assert.equal(received!.get("language"), "pt-BR");
assert.equal(received!.get("text"), text);
assert.equal(r[0].replacements[0], "não");
srv.close();
process.env.LANGUAGETOOL_URL = "http://127.0.0.1:9"; // porta fechada
await assert.rejects(() => sc.checkText("teste"), sc.SpellcheckUnavailableError);

console.log("Teste unitário do corretor ortográfico concluído com sucesso.");
