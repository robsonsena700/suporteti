// Corretor pt-BR (LanguageTool no nosso servidor) + utilitários para editor Tiptap e textarea.
import { useQuery } from "@tanstack/react-query";
import type { Editor } from "@tiptap/react";
import { customFetch } from "@workspace/api-client-react/custom-fetch";

export type SpellIssue = {
  offset: number;
  length: number;
  message: string;
  shortMessage: string;
  replacements: string[];
  ruleId: string;
  category: string;
  type: "ortografia" | "gramatica" | "estilo" | "pontuacao";
};

export const SPELL_TYPE_LABEL: Record<SpellIssue["type"], string> = {
  ortografia: "Ortografia",
  gramatica: "Gramática",
  estilo: "Estilo",
  pontuacao: "Pontuação",
};

export function useSpellcheckStatus() {
  return useQuery({
    queryKey: ["spellcheck-status"],
    queryFn: ({ signal }) => customFetch<{ available: boolean; maxChars: number }>("/api/spellcheck/status", { signal }),
    staleTime: 10 * 60_000,
    retry: false,
  });
}

export function checkSpelling(text: string, signal?: AbortSignal) {
  return customFetch<{ issues: SpellIssue[]; ms: number }>("/api/spellcheck", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
    signal,
  });
}

/**
 * Texto puro do editor + mapa de cada caractere para a posição no documento do Tiptap.
 * Quebras entre parágrafos viram "\n" com posição -1 (não editáveis).
 */
export function editorTextWithMap(editor: Editor): { text: string; map: number[] } {
  let text = "";
  const map: number[] = [];
  let first = true;
  editor.state.doc.descendants((node, pos) => {
    if (node.isBlock && node.isTextblock) {
      if (!first) { text += "\n"; map.push(-1); }
      first = false;
    }
    if (node.isText && node.text) {
      for (let i = 0; i < node.text.length; i++) { text += node.text[i]; map.push(pos + i); }
    } else if (node.type.name === "hardBreak") {
      text += "\n"; map.push(-1);
    }
    return true;
  });
  return { text, map };
}

/** Troca o trecho [offset, offset+length) do texto puro pela sugestão, preservando a formatação. */
export function applyToEditor(editor: Editor, map: number[], offset: number, length: number, value: string): boolean {
  const start = map[offset];
  const endChar = map[offset + length - 1];
  if (start == null || endChar == null || start < 0 || endChar < 0) return false;
  const from = start;
  const to = endChar + 1;
  const marks = editor.state.doc.resolve(from + 1).marks();
  editor.chain().focus().command(({ tr }) => {
    tr.replaceWith(from, to, editor.schema.text(value, marks));
    return true;
  }).run();
  return true;
}

export function applyToText(text: string, offset: number, length: number, value: string): string {
  return text.slice(0, offset) + value + text.slice(offset + length);
}
