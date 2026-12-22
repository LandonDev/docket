import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * A thread is a thread, in a workspace (docs/agents/one-docket.md "Words"; his words of 2026-12-22, "they are just
 * threads"). No string he reads in One Docket, and none the host sends to him or to a thread that repeats it to him,
 * names a kind of thread. The code keeps its own names (`scope: 'work'`, "a marked thread" in a comment): only string
 * literals, templates and JSX text are read here. An exception is a line below with its reason.
 */
const REPO = resolve(__dirname, "../../../..");

const BANNED = [
  // A kind before the noun: "a Work thread", "code threads", "a project thread". "each marked thread or subagent" is a verb.
  // "Claude Code threads" names the app they run on.
  /(?<!\b(?:Claude|Muse) )\b(?:work|code|project|(?<!each )marked|fenced|plain|protected) threads?\b/i,
  /\bwork chats?\b/i,
  // The same split said of a workspace, a master, a project or a search. "Claude Code session" is an app's name.
  /(?<!\b(?:Claude|Muse) )\b(?:work|code) (?:workspace|master|session|build|project|folder|job|search)(?:e?s)?\b/i,
  /\bkinds? of threads?\b/i,
  /\bacross work\b/i,
];

type Exception = { file: string; text?: string; why: string };
const ALLOWED: readonly Exception[] = [
  { file: "src/renderer/src/lib/layoutWords.ts", why: "Classic's own set: it keeps its words, and One Docket never reads them" },
  { file: "src/renderer/src/chrome/ProjectRail.tsx", why: "Classic's rail; One Docket mounts Frame in its place" },
  { file: "src/renderer/src/chrome/Sidebar.tsx", why: "Classic's thread column (oneDocketFence holds it out of the other root)" },
  { file: "src/renderer/src/work/shell/WorkRailHost.tsx", text: "New Work workspace", why: "the dialog of Classic's rail" },
  { file: "src/renderer/src/work/today/open.ts", text: "Add Work workspace", why: "a selector that finds Classic's rail button; nobody reads it" },
  { file: "src/renderer/src/lib/settings/map.ts", text: "A Work workspace › ", why: "an old name a setting had, kept so a search for it still lands" },
  { file: "src/renderer/src/lib/settings/map.ts", text: "Work › Where it runs › New Work workspaces are made on", why: "the same: an old name" },
  { file: "src/main/server/db.ts", text: "CREATE TABLE", why: "a comment inside the schema's SQL" },
  { file: "src/main/server/work/lifeos/ctx.ts", text: "Work Chats", why: "the stored name of a key already minted in LifeOS" },
  { file: "src/main/server/work/ctx.ts", text: "work: one kind of thread:", why: "a line of the host's own log" },
  { file: "src/main/server/sessions.ts", text: "[sessions] one kind of thread:", why: "a line of the host's own log" },
  { file: "src/main/server/sessions.ts", text: ": linked to more than one job; its plain threads carry none", why: "a line of the host's own log" },
  { file: "src/main/server/work/ctx.ts", text: "work: a plain thread carries its job:", why: "a line of the host's own log" },
];

const SKIPPED_DIR = /^(?:proof|preview|harness|fixtures|testing|test)$/;
const SKIPPED_FILE = /\.(?:test|spec|preview|fixtures|d)\.|Fixture\.tsx?$|test-support/;

function sources(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).flatMap((name) => {
    const child = join(path, name);
    if (statSync(child).isDirectory()) return SKIPPED_DIR.test(name) ? [] : sources(child);
    return /\.(?:tsx?|mjs)$/.test(name) && !SKIPPED_FILE.test(name) ? [child] : [];
  });
}

/** Every string a file holds, by its line: literals, each piece of a template, JSX text. */
function strings(name: string, source: string): { line: number; text: string }[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : name.endsWith(".mjs") ? ts.ScriptKind.JS : ts.ScriptKind.TS);
  const found: { line: number; text: string }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node))
      found.push({ line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: node.text.replace(/\s+/g, " ") });
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

const named = (text: string): boolean => BANNED.some((word) => word.test(text));
const exception = (file: string, text: string): Exception | undefined => ALLOWED.find((e) => e.file === file && (!e.text || text.includes(e.text)));

function hits(paths: readonly string[]): { all: number; found: string[]; used: Set<Exception> } {
  const files = paths.flatMap((path) => sources(join(REPO, path)));
  const found: string[] = [];
  const used = new Set<Exception>();
  for (const path of files) {
    const source = readFileSync(path, "utf8");
    // The parse is the slow part: a file with no banned word anywhere has none in a string.
    if (!named(source.replace(/\s+/g, " "))) continue;
    const file = relative(REPO, path);
    for (const { line, text } of strings(path, source)) {
      if (!named(text)) continue;
      const known = exception(file, text);
      if (known) used.add(known);
      else found.push(`${file}:${line}: ${text.trim().slice(0, 200)}`);
    }
  }
  return { all: files.length, found, used };
}

describe("no string names a kind of thread", () => {
  const renderer = hits(["src/renderer/src"]);
  const host = hits(["src/main", "src/shared", "scripts/app-mcp-bridge.mjs"]);

  it("reads the whole renderer and the whole host", () => {
    expect(renderer.all).toBeGreaterThan(800);
    expect(host.all).toBeGreaterThan(800);
  });

  it("in One Docket or a part it shares", () => {
    expect(renderer.found, "say what matters to him (the job's name, the repo's), or take the word from layoutWords()").toEqual([]);
  });

  it("in what the host sends to him or to a thread", () => {
    expect(host.found, 'say "a thread", "this thread" or "a job\'s thread" and what to do next').toEqual([]);
  });

  it("allows nothing that is no longer there", () => {
    const used = new Set([...renderer.used, ...host.used]);
    expect(ALLOWED.filter((e) => !used.has(e)).map((e) => `${e.file}: ${e.why}`)).toEqual([]);
  });

  it("knows a kind when it meets one, and leaves the rest alone", () => {
    const kinds = ["This is a Work thread.", "No Work Chats", "Open a code thread…", "a project thread for Site", "a plain code master", "a protected thread", "Code workspaces", "a Work project", "Code folder", "Work search results", "Across Work", "One kind of thread"];
    expect(kinds.filter((line) => !named(line))).toEqual([]);
    const fine = ["a thread of Site", "a job's thread", "Chats across jobs", "a thread that reads mail", "Claude Code session", "Claude Code threads", "a code-only update", "Work is on for", "the project's threads"];
    expect(fine.filter(named)).toEqual([]);
  });
});
