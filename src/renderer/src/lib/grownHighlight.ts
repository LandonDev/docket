/**
 * The worker's half of a streaming fence's colours. A fence only grows at its end, and a grammar's state after a
 * whole line does not change with what follows, so each ask goes on from the last whole line coloured instead of
 * tokenising the fence again. The lines are the ones a whole run gives (grownHighlight.test.ts).
 */
import type { GrammarState, HighlighterGeneric } from "shiki";

/** The lines past the first `from`, each its inner HTML, and the tags shiki opens the block with. */
export type Grown = { from: number; open: string; lines: string[] };

type Shiki = Pick<HighlighterGeneric<string, string>, "codeToHast" | "getLastGrammarState">;
type Run = { lang: string; code: string; lines: number; state?: GrammarState };

/** Fences whose place is kept: more streaming at once than this only colour from their top again. */
const RUNS = 8;
const PRE = /^(<pre[^>]*><code>)([\s\S]*)<\/code><\/pre>$/;
const LINE_OPEN = '<span class="line">';
const LINE_CLOSE = "</span>";

export function createGrownHighlight(shiki: Shiki, toHtml: (hast: ReturnType<Shiki["codeToHast"]>) => string, theme: string) {
  const runs = new Map<string, Run>();
  return (key: string, code: string, lang: string): Grown => {
    let run = runs.get(key);
    if (!run || run.lang !== lang || !code.startsWith(run.code)) run = { lang, code: "", lines: 0 };
    const from = run.lines;
    const draw = (text: string, state: GrammarState | undefined) => {
      const hast = shiki.codeToHast(text, { lang, theme, ...(state ? { grammarState: state } : {}) });
      const [, open, html] = PRE.exec(toHtml(hast))!;
      return { hast, open, lines: html.split("\n").map((line) => line.slice(LINE_OPEN.length, -LINE_CLOSE.length)) };
    };
    // The lines finished since the last ask, then the one still being written.
    const whole = code.lastIndexOf("\n") + 1;
    const lines: string[] = [];
    if (whole > run.code.length) {
      // Shiki drops a line's `\r` with its `\n`; this one's `\n` is cut off here.
      const done = draw(code.slice(run.code.length, whole - 1).replace(/\r$/, ""), run.state);
      for (const line of done.lines) lines.push(line);
      run = {
        lang,
        code: code.slice(0, whole),
        lines: run.lines + done.lines.length,
        // Plain text has no grammar, so no state to go on from.
        state: lang === "text" ? undefined : shiki.getLastGrammarState(done.hast),
      };
    }
    const last = draw(code.slice(whole), run.state);
    runs.delete(key);
    runs.set(key, run);
    if (runs.size > RUNS) runs.delete(runs.keys().next().value as string);
    return { from, open: last.open, lines: lines.concat(last.lines) };
  };
}
