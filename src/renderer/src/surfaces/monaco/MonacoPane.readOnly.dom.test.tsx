// @vitest-environment jsdom
/** A copy a thread opened to read stays read-only in the editor and in its diff (row 42). */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

// Anything read of it or called on it is itself: Monaco's objects, none of which this file looks at.
const h = vi.hoisted(() => {
  const any: object = new Proxy(() => any, { get: (_t, key) => (key === "then" || typeof key === "symbol" ? undefined : any), apply: () => any });
  return { any, create: vi.fn(), diff: vi.fn() };
});
vi.mock("./lsp/providers", () => ({ registerProviders: () => {}, showHierarchy: () => {} }));
vi.mock("./lsp/connection", () => ({ ideaNeedsEula: async () => false }));
vi.mock("./lsp/paramInfo", () => ({ installSmartBackspace: () => () => {}, showParamInfo: () => {} }));
vi.mock("./debug/session", () => ({ debugFile: () => {}, paintBreakpoints: () => () => {} }));
vi.mock("./gitGutter", () => ({ attachGitGutter: () => () => {} }));
vi.mock("./lsp/idea", () => ({ ensureForModel: () => {} }));
vi.mock("./DiffSurface", () => ({ DiffSurface: (p: object) => (h.diff(p), null) }));
vi.mock("./theme", () => ({ monacoReady: async () => {} }));
vi.mock("./models", () => ({ openFile: async () => ({ model: h.any, state: { pending: false, conflict: null }, onState: () => () => {}, onExternalChange: () => () => {}, release: () => {} }), saveNow: vi.fn(), saveExplicit: vi.fn(), resolveConflict: vi.fn() }));
vi.mock("./keys", () => ({ trackEditor: () => () => {} }));
vi.mock("./monaco", () => ({
  EDITOR_OPTIONS: {},
  editorFontFamily: () => "mono",
  followEditorFont: () => () => {},
  tabSizeForPath: () => 2,
  monaco: new Proxy({}, { get: (_t, key) => (key === "KeyMod" || key === "KeyCode" ? new Proxy({}, { get: () => 1 }) : key === "editor" ? new Proxy({}, { get: (_e, name) => (name === "create" ? (_el: unknown, options: object) => (h.create(options), h.any) : h.any) }) : h.any) }),
}));

import MonacoPane from "./MonacoPane";

afterEach(cleanup);

it("hands read-only to the editor and to the diff", async () => {
  const pane = (showDiff: boolean) => <MonacoPane path="/own/a.ts" cwd="/own" environmentId="box" active readOnly showDiff={showDiff} onDirtyChange={() => {}} />;
  render(pane(false));
  await waitFor(() => expect(h.create).toHaveBeenCalledWith(expect.objectContaining({ readOnly: true })));
  render(pane(true));
  expect(h.diff).toHaveBeenCalledWith(expect.objectContaining({ readOnly: true }));
});
