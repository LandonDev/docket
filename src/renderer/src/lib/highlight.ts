/**
 * Client for the Shiki worker. Settled results share the renderer's cache
 * with markdown trees, so a returning block can draw in colour at once.
 */
import type { Grown } from "./grownHighlight";
import { cacheKey, transcriptRenderCache } from "./renderCache";
import { TRANSCRIPT_CODE_THEME_NAME } from "./transcriptCodeTheme";

let worker: Worker | null = null;
/** Workers that died since the last answer. Past this many no more are made: a chunk that cannot load never will. */
let deaths = 0;
const MOST_DEATHS = 3;
let nextId = 1;
type Answer = { id: number; html?: string | null; grown?: Grown };
const pending = new Map<number, (answer: Answer) => void>();
const highlightKey = (code: string, lang: string) =>
  cacheKey(`shiki:${JSON.stringify([TRANSCRIPT_CODE_THEME_NAME, lang])}`, code);

/** The worker died: every ask it had is answered with nothing, and the next ask makes a new one. */
function lost(): void {
  deaths++;
  worker?.terminate();
  worker = null;
  const waiting = [...pending];
  pending.clear();
  for (const [id, answer] of waiting) answer({ id });
}

function post(ask: { code: string; lang: string; key?: string }, answer: (answer: Answer) => void): void {
  const id = nextId++;
  if (!worker && deaths >= MOST_DEATHS) {
    answer({ id });
    return;
  }
  pending.set(id, answer);
  getWorker().postMessage({ id, ...ask });
}

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("./highlight.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<Answer>) => {
      deaths = 0;
      const answer = pending.get(e.data.id);
      pending.delete(e.data.id);
      answer?.(e.data);
    };
    worker.onerror = lost;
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
  return new Promise((resolve) => post({ code, lang }, (answer) => resolve(answer.html ?? null)));
}

/** The lines the streaming fence `key` gained since its last answer. The caller waits for each answer before it asks
 *  again: asks sent on a clock piled up behind a worker slower than the clock, and every other block's waited there. */
export function highlightGrown(key: string, code: string, lang: string): Promise<Grown | null> {
  return new Promise((resolve) => post({ code, lang, key }, (answer) => resolve(answer.grown ?? null)));
}
