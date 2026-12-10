import { useSyncExternalStore } from "react";

/*
 * The markdown renderer (./AgentMarkdownBody.tsx: streamdown and the unified
 * stack) rides a chunk of its own, asked for as this module loads, so it is
 * not in the window's first paint. A row that mounts before it lands holds
 * its place with its text, unseen, as a row waiting on the parse worker does.
 */

type Body = typeof import("./AgentMarkdownBody");

let body: Body | null = null;
let asked: Promise<void> | null = null;
const told = new Set<() => void>();

/** Asks for the renderer, once; settles when it is in. Tests await it before they render a row. */
export function markdownBodyReady(): Promise<void> {
  asked ??= import("./AgentMarkdownBody").then(
    (module) => {
      body = module;
      for (const tell of [...told]) tell();
    },
    (error: unknown) => {
      asked = null;
      console.warn("[markdown] the renderer failed to load", error);
    },
  );
  return asked;
}
void markdownBodyReady();

const subscribe = (tell: () => void) => {
  told.add(tell);
  return () => {
    told.delete(tell);
  };
};
const bodyNow = () => body;

/** The renderer once it is in, else null. */
export function useMarkdownBody(): Body | null {
  return useSyncExternalStore(subscribe, bodyNow, bodyNow);
}
