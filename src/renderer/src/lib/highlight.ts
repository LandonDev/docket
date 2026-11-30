/**
 * Client for the Shiki worker. Settled results share the renderer's cache
 * with markdown trees, so a returning block can draw in colour at once.
 */
import { cacheKey, transcriptRenderCache } from "./renderCache";
import { TRANSCRIPT_CODE_THEME_NAME } from "./transcriptCodeTheme";

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, (html: string | null) => void>();
const highlightKey = (code: string, lang: string) =>
  cacheKey(`shiki:${JSON.stringify([TRANSCRIPT_CODE_THEME_NAME, lang])}`, code);

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("./highlight.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; html: string | null }>) => {
      pending.get(e.data.id)?.(e.data.html);
      pending.delete(e.data.id);
    };
  }
  return worker;
}

/** The colouring if the worker already produced it; no work otherwise. */
export function highlightCached(code: string, lang: string): string | undefined {
  const hit = transcriptRenderCache.get(highlightKey(code, lang));
  return typeof hit === "string" ? hit : undefined;
}

export function keepHighlight(code: string, lang: string, html: string): void {
  const key = highlightKey(code, lang);
  transcriptRenderCache.set(key, html, 2 * (key.length + html.length));
}

export function highlight(code: string, lang: string): Promise<string | null> {
  return new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    getWorker().postMessage({ id, code, lang });
  });
}
