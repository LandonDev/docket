// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import type { OutboxRow } from "work-kit/mail";
import { draftOpened, resetDraftsSeen, useDraftFresh } from "./draftSeen";
import { BLANK, pageOf, pages, showDraft } from "./page";

const row = (id: string, made: boolean) => ({ id, status: "draft", ...(made ? { origin: { app: "tempcode", host: "box", threadId: "t1" } } : {}) }) as unknown as OutboxRow;

afterEach(() => {
  resetDraftsSeen();
  pages.clear();
});

describe("a draft an agent made, in Drafts", () => {
  it("is marked until he opens it, and his own draft never is", () => {
    const fresh = renderHook(({ r }) => useDraftFresh(r), { initialProps: { r: row("d1", true) } });
    expect(fresh.result.current).toBe(true);
    draftOpened("d1");
    fresh.rerender({ r: row("d1", true) });
    expect(fresh.result.current).toBe(false);
    expect(renderHook(() => useDraftFresh(row("d2", false))).result.current).toBe(false);
  });
});

describe("Show in Mail", () => {
  it("opens Drafts on the draft: a reply in the thread it answers, a new mail in the full composer", () => {
    showDraft("w1", { id: "d1", threadId: "mt_1" });
    const page = pageOf("w1");
    expect(page).toMatchObject({ box: "drafts", threadId: "mt_1", compose: { open: { kind: "row", id: "d1" }, threadId: "mt_1", full: false } });
    showDraft("w1", { id: "d2", threadId: null });
    expect(pageOf("w1")).toMatchObject({ box: "drafts", threadId: null, compose: { open: { kind: "row", id: "d2" }, full: true } });
    expect(BLANK.box).toBe("inbox");
  });
});
