import { expect, it } from "vitest";
import { newEditorPane, newFileTab } from "../../../lib/layout";
import { navigationForFile } from "../../../lib/search";
import { searchFileTab } from "./file";

it("splits once for another computer and reuses the matching tab for the next search", () => {
  const path = "/tools/file.ts";
  const local = newFileTab(path, "/tools");
  const box = newFileTab(path, "/tools", false, undefined, "box");
  const here = newEditorPane(local);
  const there = newEditorPane(box);
  const infer = () => "local";
  expect(searchFileTab([], box, infer)).toEqual({ split: false });
  expect(searchFileTab([here], box, infer)).toEqual({ split: true });
  const next = newFileTab(path, "/tools", false, undefined, "box");
  const match = searchFileTab([here, there], next, infer);
  expect(match).toEqual({ split: false, existing: { paneId: there.id, fileId: box.id } });
  const jump = { path, line: 4, token: 1, fileId: match.existing?.fileId };
  expect(navigationForFile(local, jump)).toBeNull();
  expect(navigationForFile(box, jump)).toBe(jump);
  expect(navigationForFile(local, { path, line: 3, token: 2 })).toMatchObject({ line: 3 });
});
