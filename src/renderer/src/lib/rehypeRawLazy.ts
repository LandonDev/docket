/**
 * rehype-raw, run only for a text that has raw HTML: electron.vite.config.ts aliases the package
 * `rehype-raw` to this file.
 *
 * The package parses every block's tree again through parse5 (hast-util-raw), whether the block has
 * HTML or not, and pulled parse5 and `entities` (about 333 kB) into the first paint. Here a block
 * whose tree holds no `raw` node skips the second parse: nothing in it needs one. A block that does
 * hold one goes through hast-util-raw as before. The parse worker hands hast-util-raw in at boot
 * (markdown.worker.ts), so settled rows are parsed there in full; the window loads it as a chunk
 * the first time a block it parses itself (a streaming row) holds HTML. Until that chunk lands the
 * block's `raw` nodes stay in the tree, the sanitize step drops them, and the file is marked
 * `rawPending`, so the tree is never kept (markdownCache.ts) and the row draws again once it can
 * (AgentMarkdown.tsx).
 *
 * A tree that skips the second parse differs from one that took it only in what nobody sees: parse5
 * joins text nodes that sit side by side, moves a table's whitespace in front of it, and gives a
 * `data-*` flag the value "". The last is matched here; rehypeRawLazy.test.ts holds the drawn
 * markup equal over a corpus.
 */
import type { Element, Nodes, Root } from "hast";
import type { Options } from "hast-util-raw";
import type { VFile } from "vfile";

type Raw = (tree: Nodes, options?: Options) => Nodes;

type Held = { raw: Raw | null; loading: Promise<void> | null; waiting: Set<() => void> };

// Kept on the global, not in this module: the dev server bundles its own copy of this file into
// streamdown's pre-built chunk, and a hand-in must reach that copy too (as decodeNamed.ts).
const slot = globalThis as { __docketRaw?: Held };
const held: Held = (slot.__docketRaw ??= { raw: null, loading: null, waiting: new Set() });

/** Hand hast-util-raw in: the worker at boot, the window when its chunk lands. Null takes it away (tests). */
export function provideRaw(raw: Raw | null): void {
  held.raw = raw;
  if (!raw) {
    held.loading = null;
    return;
  }
  const waiting = [...held.waiting];
  held.waiting.clear();
  for (const fn of waiting) fn();
}

export function rawLoaded(): boolean {
  return held.raw !== null;
}

/** Hear the hand-in once. Answers the way to stop listening. */
export function onRawLoaded(fn: () => void): () => void {
  if (held.raw) return () => undefined;
  held.waiting.add(fn);
  return () => void held.waiting.delete(fn);
}

/** Load hast-util-raw (parse5 with it) as a chunk of its own. A failed load is tried again at the next ask. */
export function loadRaw(): Promise<void> {
  return (held.loading ??= import("hast-util-raw").then(
    (m) => provideRaw(m.raw as Raw),
    () => {
      held.loading = null;
    },
  ));
}

function hasRaw(node: Nodes): boolean {
  if (node.type === "raw") return true;
  if (!("children" in node)) return false;
  for (const child of node.children) if (hasRaw(child)) return true;
  return false;
}

/** parse5 hands a `data-*` flag back as "": a footnote's marks are the only ones the pipeline sets. */
function flagsAsParsed(node: Nodes): void {
  if (!("children" in node)) return;
  if (node.type === "element") {
    const properties = (node as Element).properties;
    for (const key in properties) if (properties[key] === true && key.startsWith("data")) properties[key] = "";
  }
  for (const child of node.children) flagsAsParsed(child);
}

export default function rehypeRaw(options?: Omit<Options, "file"> | null) {
  return function (tree: Root, file: VFile): Root | undefined {
    const text = String(file);
    if (!text.includes("<") || !hasRaw(tree)) {
      if (text.includes("[^")) flagsAsParsed(tree);
      return undefined;
    }
    const raw = held.raw;
    if (raw) return raw(tree, { ...options, file }) as Root;
    file.data.rawPending = true;
    void loadRaw();
    return undefined;
  };
}
