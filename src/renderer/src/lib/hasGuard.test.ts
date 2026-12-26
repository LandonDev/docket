import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// A `:has()` on a box that holds a page is checked at every change inside it, each streamed word among them
// (docs/agents/renderer-over-time.md). So no rule and no class may ask one of these.
const ROOT = resolve(__dirname, "..");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
/** Each layout's file: the boxes there as high as the window are read from it. */
const LAYOUTS = ["App.tsx", "oneDocket/root/OneApp.tsx"];
/** The other wide boxes, and the file that draws each. Add a new one by hand. */
const BOXES: Record<string, string> = {
  "one-side": "oneDocket/frame/Frame.tsx",
  "local-activity": "oneDocket/features/sidebar/Sidebar.tsx",
  "ov-list": "oneDocket/features/overview/Overview.tsx",
  "data-pane-id": "surfaces/PaneTree.tsx",
  "data-session-drop": "surfaces/SessionPane.tsx",
  "agent-transcript": "surfaces/AgentTranscript.tsx",
  "data-editor-keys": "work/docs/DocumentCanvas.tsx",
};
/** What asks today, and why it may stay. */
const ALLOWED: Record<string, string> = {
  "oneDocket/features/doors/doors.css div:has([data-press])": "a notice of one line: no page inside",
  "oneDocket/features/sidebar/sidebar.css div:has(> .local-entry:not([data-dormant]))": "looks at the box's own rows, one step down",
  "oneDocket/features/sidebar/sidebar.css div:has(> .local-entry[data-dormant])": "looks at the box's own rows, one step down",
  "oneDocket/features/overview/overview.css .ov-list:has([data-overview-key]:focus)": "a list of threads: no answer is drawn inside",
  "work/docs/DocumentCanvas.tsx group/doc": "asks whether the document shows in pages: no answer is drawn inside, its cost while one types is not measured",
};

function files(dir: string, end: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "test" ? [] : files(path, end);
    return end.test(name) && !/\.(test|fixtures|preview)\.tsx$/.test(name) ? [path] : [];
  });
}

/** `text` cut at each `at` that stands in no bracket. */
function split(text: string, at: RegExp): string[] {
  let depth = 0;
  let part = "";
  const parts: string[] = [];
  for (const char of text) {
    if ("([".includes(char)) depth++;
    if (")]".includes(char)) depth--;
    if (!depth && at.test(char)) parts.push(part.trim()), (part = "");
    else part += char;
  }
  return [...parts, part.trim()].filter(Boolean);
}

const names = (compound: string) =>
  [...compound.matchAll(/[.#]([\w-]+)|\[([\w-]+)/g)].map(([, name, attribute]) => name ?? attribute!);
/** The compound without what it asks: `.a:has(.b)` is `.a`. */
function asker(compound: string): string {
  const at = compound.indexOf(":has(");
  if (at < 0) return compound;
  let end = at + 5;
  for (let depth = 1; depth && end < compound.length; end++) depth += compound[end] === "(" ? 1 : compound[end] === ")" ? -1 : 0;
  return compound.slice(0, at) + asker(compound.slice(end));
}

/** Each part of a sheet's selectors that asks `:has()` of a wide box, or of one with no name but its tag (an svg holds no page). */
function wideRules(css: string, wide: Set<string>): string[] {
  const hits = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]*:has\([^{};]*)\{/g)].flatMap(([, selectors]) =>
    split(selectors!, /,/).flatMap((selector) => split(selector, /[\s>+~]/)).filter((compound) => {
      const found = names(asker(compound));
      return compound.includes(":has(") && (found.some((name) => wide.has(name)) || (!found.length && !compound.startsWith("svg:")));
    }));
  return [...new Set(hits)];
}

type Drawn = { names: string[]; classes: string[] };
/** The classes and data names of each element a file draws. */
function elements(text: string): Drawn[] {
  const found: Drawn[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningLikeElement(node)) {
      const classes: string[] = [];
      const words = (part: ts.Node) => {
        if (ts.isStringLiteralLike(part) || ts.isTemplateHead(part) || ts.isTemplateMiddle(part) || ts.isTemplateTail(part)) classes.push(...part.text.split(/\s+/).filter(Boolean));
        ts.forEachChild(part, words);
      };
      const own = node.attributes.properties.filter(ts.isJsxAttribute);
      for (const attribute of own) if (attribute.name.getText() === "className") words(attribute);
      found.push({ classes, names: [...classes, ...own.map((attribute) => attribute.name.getText())] });
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("view.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  return found;
}

/** Each class on a wide box that asks `has`, itself or as the group a `group-has` names (`asked`). */
function wideClasses(drawn: Drawn[], wide: Set<string>, asked: Set<string>): string[] {
  return drawn.filter((element) => element.names.some((name) => wide.has(name))).flatMap(({ classes }) =>
    classes.filter((name) => asked.has(name) || /(^|:)has-|\[[^\]]*&[^\]]*:has\(/.test(name)));
}
/** The groups a source's `group-has` classes name: `group/row`, or `group` alone. */
function askedGroups(text: string): string[] {
  return [...text.matchAll(/\bgroup-has-(?:\[(?:[^[\]]|\[[^\]]*\])*\]|[\w-]+(?:\[[^\]]*\])?)(\/[\w-]+)?/g)].map(([, name]) => `group${name ?? ""}`);
}

const layoutBoxes = LAYOUTS.flatMap((file) =>
  elements(read(file)).filter(({ classes }) => classes.includes("h-full")).map(({ classes }) => classes[0]!));
const WIDE = new Set([...layoutBoxes, ...Object.keys(BOXES)]);

describe("the :has() guard", () => {
  it("knows a wide box by its class, its data name or its bare tag", () => {
    const wide = new Set(["page", "data-pane"]);
    expect(wideRules(".page:has(.a .b) .c, .row:has(.page) { x: y }", wide)).toEqual([".page:has(.a .b)"]);
    expect(wideRules("@media (width) { [data-pane]:not(:has(> i)) + p { x: y } }", wide)).toEqual(["[data-pane]:not(:has(> i))"]);
    expect(wideRules("/* .page:has(b) {} */ :root:has(b) {} .page div:has(b) {} .page .row:has(b) {} svg:has(b) {}", wide)).toEqual([":root:has(b)", "div:has(b)"]);
    const asked = new Set(askedGroups('"group-has-[[data-x]_button]/row:hidden group-has-focus-visible:flex"'));
    expect([...asked]).toEqual(["group/row", "group"]);
    const drawn = elements('<><i className={cn("page group/row", on && "sm:has-[>b]:p-1")} /><i data-pane="" className="group group/x" /><i className="group/row has-[b]:p-1" /></>');
    expect(wideClasses(drawn, wide, asked)).toEqual(["group/row", "sm:has-[>b]:p-1", "group"]);
  });

  it("still finds every wide box where it says", () => {
    expect(layoutBoxes).toEqual(["app-shell", "one-window", "app-shell"]);
    expect(Object.entries(BOXES).filter(([name, file]) => !elements(read(file)).some((element) => element.names.includes(name)))).toEqual([]);
  });

  it("asks nothing of a wide box but what is allowed, and allows nothing that is gone", () => {
    const views = files(ROOT, /\.tsx?$/).map((path) => [relative(ROOT, path), readFileSync(path, "utf8")] as const);
    const asked = new Set(views.flatMap(([, text]) => (text.includes("group-has-") ? askedGroups(text) : [])));
    const hits = [
      ...files(ROOT, /\.css$/).flatMap((path) => wideRules(readFileSync(path, "utf8"), WIDE).map((rule) => `${relative(ROOT, path)} ${rule}`)),
      // A file that names no wide box draws none, and needs no parse.
      ...views.filter(([, text]) => /has-|:has\(|\bgroup\b/.test(text) && [...WIDE].some((name) => text.includes(name)))
        .flatMap(([file, text]) => wideClasses(elements(text), WIDE, asked).map((name) => `${file} ${name}`)),
    ];
    expect(hits.sort()).toEqual(Object.keys(ALLOWED).sort());
  });
});
