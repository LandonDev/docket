// @vitest-environment jsdom
/**
 * A page waits on paper (docs/DESIGN.md "Loading and empty states"): Quick Look's and Beside's pages, and Save As's
 * first page, are the paper's white with the paper's bones from the first frame, in both themes, so a page never turns
 * from a dark block to a white sheet as it lands.
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { FileEntry } from "@shared/work/files";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { previewSeams } from "./previews";
import { FilePreviewPane } from "./Preview";
import { FirstPage } from "./SaveAs";

const at = { at: "file" as const, host: "env_box", path: "/w/Ballroom contract.pdf" };
const entry = { key: "file:env_box:/w/Ballroom contract.pdf", ref: at, folder: null, name: "Ballroom contract.pdf", kind: "pdf", changed: 1, size: 10 } as FileEntry;
const from = { workspaceId: "w1", copy: { link: "env_box", wire: "files" as const, place: {} } };

afterEach(() => {
  cleanup();
  delete previewSeams.preview;
});

describe("a page while it is drawn", () => {
  /** Round 2 R1-O5: in dark a page waited as a dark block, then landed white. */
  it("waits on paper with the paper's bones, in Quick Look's pane and in Save As", () => {
    previewSeams.preview = () => new Promise(() => undefined);
    const { container } = render(
      <>
        <FilePreviewPane from={from} entry={entry} />
        <FirstPage workspace={{ id: "w1", environmentId: "env_box" } as WorkspaceMeta} source={at} format={"docx" as never} />
      </>,
    );
    const sheets = [...container.querySelectorAll<HTMLElement>("[data-files-page-bones], [data-save-as-page-bones]")];
    expect(sheets).toHaveLength(2);
    for (const sheet of sheets) {
      expect(sheet.className.split(" ")).toContain("bg-(--paper)");
      expect(sheet.querySelector('[data-bones-on="paper"]')).not.toBeNull();
    }
  });
});
