import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { expect, it, vi } from "vitest";
import { chainTo, entryGraph } from "../../../../scripts/entry-graph";
import { bootChoice } from "../root/choice";

const root = resolve(__dirname, "..");
const repo = resolve(root, "../../..");
const layout = join(root, "oneDocket");
const key = ["docket", "oneDocket", "enabled", "v2"].join(".");

function sharedFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return path === layout ? [] : sharedFiles(path);
    if (path === join(root, "main.tsx") || path === join(root, "root/choice.ts")) return [];
    return /\.(?:[cm]?[jt]sx?|css)$/.test(path) ? [path] : [];
  });
}

// Include lazy loads, type imports and re-exports. The entry graph below
// separately checks paths through the two allowed launch files.
function importsLayout(path: string, source: string) {
  const names = path.endsWith(".css")
    ? [...source.matchAll(/@import\s+(?:url\()?["']([^"']+)/g)].map(m => m[1]!)
    : ts.preProcessFile(source, true, true).importedFiles.map(file => file.fileName);
  // Vite also accepts a string or array of patterns, including eager imports.
  if (source.includes("import.meta.glob")) {
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && node.expression.getText(file) === "import.meta.glob") {
        const arg = node.arguments[0];
        if (arg) for (const item of ts.isArrayLiteralExpression(arg) ? arg.elements : [arg]) {
          if (ts.isStringLiteralLike(item)) names.push(item.text);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  return names.some(name => {
    const spec = name.split("?")[0]!;
    const target = spec.startsWith("@renderer/") ? resolve(root, spec.slice("@renderer/".length))
      : spec.startsWith("/src/") ? resolve(root, spec.slice("/src/".length))
      : resolve(dirname(path), spec);
    return target === layout || target.startsWith(layout + sep);
  });
}

it("keeps shared renderer files independent of the layout and its preference", () => {
  const violations = sharedFiles(root).filter(path => {
    const source = readFileSync(path, "utf8");
    return source.includes(key) || (source.includes("oneDocket") && importsLayout(path, source));
  });
  expect(violations.map(path => relative(root, path))).toEqual([]);
});

it("keeps both preference versions inside the launch choice", () => {
  const retired = key.replace(/v2$/, "v1");
  const files = [...sharedFiles(root), ...sharedFiles(layout), join(root, "main.tsx")];
  const hits = files.filter(path => {
    const source = readFileSync(path, "utf8");
    return source.includes(key) || source.includes(retired);
  });
  expect(hits.map(path => relative(root, path))).toEqual([]);
});

it("rejects lazy imports and type-only exports as well as static imports", () => {
  for (const source of [
    'import("../oneDocket/frame/Frame")',
    'export type { Route } from "@renderer/oneDocket/navigation/routes"',
    'import "../oneDocket/frame/frame.css"',
    'import.meta.glob("../oneDocket/**/*.tsx")',
  ]) expect(importsLayout(__filename, source)).toBe(true);
});

it("keeps the classic root's static graph clear of the other layout", () => {
  const graph = entryGraph(repo, "src/renderer/src/App.tsx");
  expect(graph.has("src/renderer/src/chrome/Sidebar.tsx")).toBe(true);
  expect(graph.has("src/renderer/src/chrome/MacBridgeCards.tsx")).toBe(true);
  expect(graph.has("src/renderer/src/chrome/ComputerAskToasts.tsx")).toBe(true);
  const hits = [...graph.keys()].filter(path => path.startsWith("src/renderer/src/oneDocket/"));
  expect(hits.map(path => chainTo(graph, path))).toEqual([]);
});

it("keeps the classic sidebar out of the alternate root and its shared shell", () => {
  const graph = entryGraph(repo, "src/renderer/src/oneDocket/root/OneApp.tsx");
  expect(graph.has("src/renderer/src/shell/AppShell.tsx")).toBe(true);
  expect(graph.has("src/renderer/src/chrome/Sidebar.tsx")).toBe(false);
});

it("ignores a saved opt-in when the launch has no switch", () => {
  const getItem = vi.fn(() => "true");
  vi.stubGlobal("localStorage", { getItem });
  try {
    expect(bootChoice()).toBe(false);
    expect(getItem).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
