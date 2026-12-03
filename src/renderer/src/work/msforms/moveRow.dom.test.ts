// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FileEntry, FilePlace } from "@shared/work/files";
import type { PlaceCopy } from "../files/model";

/**
 * A Microsoft form's row moved in Files (moveRow.ts): the confirm first, saying who opens the new folder when it
 * differs, then the row says where the move stands from the host's pushes, then one toast; the host's refusal is its
 * own plain line, in the dialog's note.
 */

const asked: { method: string; params: Record<string, unknown> }[] = [];
const listeners = new Set<(push: Record<string, unknown>) => void>();
const answers: Record<string, (params: Record<string, unknown>) => unknown> = {};
const confirms: { title: string; body?: string; action: string }[] = [];
let confirmAnswer = true;
const toasts: { kind: string; title: string; o?: unknown }[] = [];

vi.mock("../../chrome/ConfirmDialog", async (original) => ({
  ...(await original<typeof import("../../chrome/ConfirmDialog")>()),
  confirmAction: async (request: { title: string; body?: string; action: string }) => (confirms.push(request), confirmAnswer),
}));
vi.mock("../../components/ui/toaster", () => ({
  loadToast: async () => ({ message: (title: string, o?: unknown) => toasts.push({ kind: "message", title, o }), error: (title: string, o?: unknown) => toasts.push({ kind: "error", title, o }) }),
}));
vi.mock("../../lib/connection", async (original) => ({
  ...(await original<typeof import("../../lib/connection")>()),
  registry: {
    linkOf: () => ({
      request: async (method: string, params: Record<string, unknown>) => {
        asked.push({ method, params });
        return answers[method]!(params);
      },
      onPush: (fn: (push: Record<string, unknown>) => void) => (listeners.add(fn), () => listeners.delete(fn)),
    }),
  },
}));

const { moveFormTo, MOVE_STAGE_WORDS } = await import("./moveRow");

const FORM_ID = "Ob0wQVN8nEGx5YdY1tY_IWOPFlgEi5FBgwZfJjGGCBhDummyFormId";
const form: FileEntry = { key: "k:form", ref: { at: "msform", host: "box", workspaceId: "w1", formId: FORM_ID, tenant: "purdue0" }, folder: null, name: "Signup", kind: "form" };
const place = { id: "lib", kind: "library", name: "RecWell", root: { at: "file", host: "box", path: "C:\\RecWell - Documents" }, can: ["move"], state: { state: "ok" }, shared: true } as unknown as FilePlace;
const copy = { link: "box", place } as unknown as PlaceCopy;
const team = { copy, at: { at: "file" as const, host: "box", path: "C:\\RecWell - Documents\\Team" }, name: "Team" };
const push = (p: Record<string, unknown>): void => listeners.forEach((fn) => fn(p));

afterEach(() => {
  asked.length = 0;
  confirms.length = 0;
  toasts.length = 0;
  listeners.clear();
  confirmAnswer = true;
});

describe("a form's row moved in Files", () => {
  it("asks first with who opens the new folder, says each stage on the row, moves on the word he was told, and says where it went", async () => {
    answers["work.msforms.movePlan"] = () => ({ from: "RecWell › Esports", to: "RecWell › Team", audience: "differs", words: "People who can open RecWell › Team differ from RecWell › Esports: they will be able to read the answers' workbook." });
    const words: (string | null)[] = [];
    answers["work.msforms.move"] = async () => {
      push({ push: "work.msforms.moving", workspaceId: "w1", formId: FORM_ID, stage: "moving" });
      push({ push: "work.msforms.moving", workspaceId: "w1", formId: "another", stage: "checking" });
      push({ push: "work.msforms.moving", workspaceId: "w1", formId: FORM_ID, stage: "checking" });
      return { title: "Signup", folder: { path: "Team" } };
    };
    const busy = (keys: readonly string[], b: { word: string } | null): void => void (expect(keys).toEqual(["k:form"]), words.push(b?.word ?? null));
    const show = vi.fn();
    expect(await moveFormTo({ busy, show }, form, team)).toBe(true);
    expect(confirms).toEqual([
      {
        title: "Move Signup to Team?",
        body: "People who can open RecWell › Team differ from RecWell › Esports: they will be able to read the answers' workbook. Its results workbook moves with it, and the link people answer at stays the same.",
        action: "Move",
      },
    ]);
    expect(asked.map((a) => a.method)).toEqual(["work.msforms.movePlan", "work.msforms.move"]);
    expect(asked[1]!.params).toEqual({ workspaceId: "w1", formId: FORM_ID, folder: { at: "file", host: "box", path: "C:\\RecWell - Documents\\Team" }, audience: "differs" });
    expect(words).toEqual([MOVE_STAGE_WORDS.opening, MOVE_STAGE_WORDS.moving, MOVE_STAGE_WORDS.checking, null]);
    expect(listeners.size).toBe(0);
    await vi.waitFor(() => expect(toasts.map((t) => t.title)).toEqual(["Moved Signup to Team"]));
  });

  it("asks without the audience line where the same people open both folders, and Cancel moves nothing", async () => {
    answers["work.msforms.movePlan"] = () => ({ from: "RecWell › Esports", to: "RecWell › Team", audience: "same", words: null });
    confirmAnswer = false;
    expect(await moveFormTo({}, form, team)).toBe(false);
    expect(confirms[0]!.body).toBe("Its results workbook moves with it, and the link people answer at stays the same.");
    expect(asked.map((a) => a.method)).toEqual(["work.msforms.movePlan"]);
  });

  it("says the host's refusal plainly where the dialog shows it, before anything is asked", async () => {
    answers["work.msforms.movePlan"] = () => Promise.reject(new Error("A form moves only within its own library: Forms loses its results workbook in another one."));
    const fail = vi.fn();
    expect(await moveFormTo({}, form, team, fail)).toBe(false);
    expect(fail).toHaveBeenCalledWith("A form moves only within its own library: Forms loses its results workbook in another one.");
    expect(confirms).toEqual([]);
  });

  it("takes a library's top by its root, and a stop while moving is a toast when no dialog is open", async () => {
    answers["work.msforms.movePlan"] = () => ({ from: "a", to: "b", audience: "same", words: null });
    answers["work.msforms.move"] = () => Promise.reject(new Error("SharePoint refused to move the results workbook. Nothing changed. If it is open in Excel, close it and try again."));
    expect(await moveFormTo({}, form, { copy, at: { at: "place", id: "lib" }, name: "RecWell" })).toBe(false);
    expect(asked[0]!.params.folder).toEqual({ at: "file", host: "box", path: "C:\\RecWell - Documents" });
    await vi.waitFor(() => expect(toasts.map((t) => [t.kind, t.title])).toEqual([["error", "The form did not move"]]));
  });
});
