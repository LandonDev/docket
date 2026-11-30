// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/** A Work thread's own question while a subagent shows in its chat place: one toast, keyed to the shown subagent, Open sends it Back. */

const toast = vi.hoisted(() => Object.assign(vi.fn(), { warning: vi.fn(), dismiss: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { sessionStore } from "../lib/tcserver/store";
import { subagentPort } from "../lib/subagentPort";
import { loadToast } from "./toastSync";
import { applyCanvasPush, canvasOf, setFolded } from "../work/canvas/store";
import { canvasItem } from "../work/canvas/testkit";
import { HiddenQuestionToast } from "./QuestionToast";

const root = (status: string) =>
  sessionStore.adopt({ id: "root", parentId: null, environmentId: "local", status, archived: false, workspaceId: "w1", projectId: null, scope: "work", title: "Nationals travel", createdAt: 0, updatedAt: 0 } as never);
const settle = () => act(async () => void (await loadToast()));

afterEach(() => {
  act(() => subagentPort.closeSubagent("root"));
  cleanup();
  toast.warning.mockClear();
  toast.dismiss.mockClear();
});

describe("a hidden thread's question", () => {
  it("raises one toast keyed to the shown subagent, wide or folded alike, and Open goes to the thread with its conversation unfolded", async () => {
    root("waiting");
    // The thread's own view was folded on its file: its question card is in the folded conversation.
    applyCanvasPush({ sessionId: "root", items: [canvasItem("f1", { sessionId: "root" })] });
    setFolded("root", true);
    expect(canvasOf("root").folded).toBe(true);
    const onOpen = vi.fn();
    render(<HiddenQuestionToast activeSessionId="root" onOpen={onOpen} />);
    await settle();
    expect(toast.warning).not.toHaveBeenCalled();
    act(() => subagentPort.openSubagent("root", { id: "kid", environmentId: "local" }, {}));
    await settle();
    expect(toast.warning).toHaveBeenCalledTimes(1);
    const [title, options] = toast.warning.mock.calls[0] as [string, { id: string; action: { label: string; onClick(): void } }];
    expect(title).toBe("Nationals travel");
    expect(options.id).toBe("question:root:kid");
    expect(options.action.label).toBe("Open");
    options.action.onClick();
    expect(onOpen).toHaveBeenCalledWith("root");
    expect(canvasOf("root").folded).toBe(false);
    // Back: the card is on screen again, and the toast goes.
    act(() => subagentPort.closeSubagent("root"));
    await settle();
    expect(toast.dismiss).toHaveBeenCalledWith("question:root:kid");
  });

  it("raises none for a thread under a shown subagent that does not wait", async () => {
    root("running");
    render(<HiddenQuestionToast activeSessionId="root" onOpen={() => {}} />);
    act(() => subagentPort.openSubagent("root", { id: "kid", environmentId: "local" }, {}));
    await settle();
    expect(toast.warning).not.toHaveBeenCalled();
  });
});
