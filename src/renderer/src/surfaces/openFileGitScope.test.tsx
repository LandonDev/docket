// @vitest-environment jsdom
// A node-project file on jsdom: the dom project stubs CodeMirror, and FileEditor's diff needs the real one.
/** An open file asks for `git.fileDiff` again only when its own checkout may have changed. */
import "../test/domSetup";

// CodeMirror measures text ranges; jsdom has no layout.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({ asks: 0 }));

vi.mock("../lib/fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/fs")>()),
  readTextFile: async () => "one\n",
  gitFileDiff: async () => {
    h.asks += 1;
    return { original: "one\n", modified: "one\n", binary: false, tooLarge: false, status: "modified" };
  },
}));
vi.mock("../lib/fileWatch", () => ({ syncWatchedMtime: async () => {}, watchFile: () => () => {} }));
vi.mock("./monaco/monaco", () => ({ monaco: { Range: class {} } }));

import { notifyGitChanged } from "../lib/gitChanged";
import { FileEditor } from "./FileEditor";
import { attachGitGutter } from "./monaco/gitGutter";

const CWD = "/w/app";
const PATH = `${CWD}/notes.md`;

const openers: Record<string, () => () => void> = {
  "the change marks": () =>
    attachGitGutter(
      {
        createDecorationsCollection: () => ({ clear: () => {}, set: () => {} }),
        getModel: () => ({ getValue: () => "one\n" }),
        onDidChangeModelContent: () => ({ dispose: () => {} }),
      } as unknown as Parameters<typeof attachGitGutter>[0],
      PATH,
      CWD,
    ),
  "the file under review": () =>
    render(<FileEditor path={PATH} cwd={CWD} environmentId="local" active showDiff onDirtyChange={() => {}} />).unmount,
};

describe.each(Object.entries(openers))("%s", (_name, open) => {
  let close = () => {};
  afterEach(() => {
    close();
    cleanup();
  });

  /** Diff asks that ten runs of `event` cause, the opening ask left out. */
  const asksAfterTen = async (event: () => void) => {
    h.asks = 0;
    close = open();
    await waitFor(() => expect(h.asks).toBe(1));
    for (let i = 0; i < 10; i += 1) await act(async () => event());
    return h.asks - 1;
  };

  it.each([
    ["another checkout", "/w/other", 0],
    ["a checkout whose name starts the same", "/w/app-2", 0],
    ["its own checkout", CWD, 10],
    ["a worktree under its checkout", `${CWD}/.claude/worktrees/x`, 10],
    ["the checkout its own lies under", "/w", 10],
    ["no checkout by name", undefined, 10],
  ])("ten changes in %s", async (_where, cwd, asks) => {
    expect(await asksAfterTen(() => notifyGitChanged(cwd))).toBe(asks);
  });

  it("the window's focus still asks", async () => {
    expect(await asksAfterTen(() => window.dispatchEvent(new Event("focus")))).toBe(10);
  });
});
