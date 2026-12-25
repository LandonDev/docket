/**
 * A reply that ends in an open code fence is one block, and streamdown parses that block whole at every step of the
 * reveal: micromark makes events for each line, so a step cost the fence's length. An open fence is one code node,
 * known from its first line, so this makes the same tree by hand. A text the rule does not cover goes to the parser.
 */
import type { Root } from "mdast";
import type { Plugin } from "unified";

const OPEN = /^(`{3,}|~{3,})([^\n]*)\n/;
/** What the parser must read in an info string: an escape, an entity, a backtick. */
const MARKED_INFO = /[\\&`]/;

/** The tree of a text that is one fence with no closing line yet, or null. */
export function openFence(doc: string): Root | null {
  const open = OPEN.exec(doc);
  if (!open) return null;
  const [line, fence, rest] = open;
  if (MARKED_INFO.test(rest) || doc.includes("\r") || doc.includes("\0")) return null;
  if (new RegExp(`\\n {0,3}${fence[0]}{${fence.length},}[ \\t]*(?:\\n|$)`).test(doc)) return null;
  const info = rest.trim();
  const gap = info.search(/[ \t]/);
  let lines = 1;
  for (let i = doc.indexOf("\n"); i !== -1; i = doc.indexOf("\n", i + 1)) lines++;
  return {
    type: "root",
    children: [
      {
        type: "code",
        lang: info === "" ? null : gap < 0 ? info : info.slice(0, gap),
        meta: gap < 0 ? null : info.slice(gap).trim(),
        value: doc.slice(line.length).replace(/\n$/, ""),
        position: {
          start: { line: 1, column: 1, offset: 0 },
          end: { line: lines, column: doc.length - doc.lastIndexOf("\n"), offset: doc.length },
        },
      },
    ],
  };
}

/** The streaming row's parser, asked only for what is not an open fence (AgentMarkdownBody.tsx). */
export const openFenceParse: Plugin<[], string, Root> = function () {
  const inner = this.parser;
  if (!inner) return;
  this.parser = (doc, file) => openFence(doc) ?? (inner(doc, file) as Root);
};
