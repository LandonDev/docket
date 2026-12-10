/**
 * Markdown parse cache for settled blocks, hooked into streamdown's own
 * unified pipeline so the markup stays byte-for-byte what a fresh parse
 * would give.
 *
 * Streamdown runs `processor.runSync(processor.parse(text), text)` per
 * markdown block. Two plugins bracket that run:
 *
 *   cachedParse   — a remark plugin that wraps the parser: when the hast
 *                   for this text is cached it returns an empty mdast root,
 *                   so every transformer after it walks nothing.
 *   restoreHast   — the last rehype plugin: on a hit it swaps the empty
 *                   tree for the cached hast; on a miss it stores the tree
 *                   the pipeline just built.
 *
 * Both key on the block's text (the vfile is built from that same string).
 * A tree made while the block's HTML waited for its parser (`rawPending`,
 * lib/rehypeRawLazy.ts) is drawn and never kept: the next parse is whole.
 * Streaming blocks use the plain plugin lists and never touch the cache;
 * only a settled AgentMarkdown passes these in. Trees share the renderer's
 * 48 MiB cache with Shiki HTML and are weighed by their estimated size
 * (`treeBytes`).
 */
import type { Root as HastRoot } from "hast";
import type { Root as MdastRoot } from "mdast";
import type { Plugin } from "unified";
import { cacheKey, transcriptRenderCache, treeBytes } from "./renderCache";

export function hasHast(text: string): boolean {
  return transcriptRenderCache.has(cacheKey("markdown", text));
}

/** Keep a block's tree, weighed by what it holds. */
export function keepHast(text: string, tree: HastRoot): void {
  transcriptRenderCache.set(cacheKey("markdown", text), tree, treeBytes(tree) + 2 * text.length);
}

/** Parses that reached the real parser — a test asserts a remount adds none. */
export const parseStats = { parses: 0 };

const emptyRoot = (): MdastRoot => ({ type: "root", children: [] });

export const cachedParse: Plugin<[], string, MdastRoot> = function () {
  const inner = this.parser;
  if (!inner) return;
  this.parser = (doc, file) => {
    if (hasHast(doc)) return emptyRoot();
    parseStats.parses++;
    return inner(doc, file) as MdastRoot;
  };
};

export const restoreHast: Plugin<[], HastRoot, HastRoot> = function () {
  return (tree, file) => {
    const text = String(file);
    const hit = transcriptRenderCache.get(cacheKey("markdown", text));
    if (hit && typeof hit !== "string") return hit;
    if (!file.data.rawPending) keepHast(text, tree);
    return undefined;
  };
};
