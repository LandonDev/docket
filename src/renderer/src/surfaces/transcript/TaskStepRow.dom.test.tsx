// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskLog } from "@server/shared/contract";
import { TranscriptSessionContext } from "../transcriptSession";
import { dayTime } from "../../lib/duration";
import { TaskStepRow } from "./ActivityRow";

// jsdom has no Web Animations; Base UI's collapsible asks the panel for its running ones.
if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];

afterEach(cleanup);

const row = (task: Parameters<typeof TaskStepRow>[0]["task"], read: Parameters<typeof TaskStepRow>[0]["read"], session = "s1") =>
  render(
    <TranscriptSessionContext.Provider value={session}>
      <TaskStepRow task={task} read={read} />
    </TranscriptSessionContext.Provider>,
  );
const log = (over: Partial<TaskLog>): TaskLog => ({ data: "", next: 0, source: "file", ...over }) as TaskLog;

describe("a settled background task's row", () => {
  it("says how it ended, what it was and how long it ran once that is a minute", () => {
    const view = row({ id: "t1", label: "Run the commit-tier gate", status: "completed", ranMs: 22 * 60_000 + 10_000 }, vi.fn());
    expect(view.getByRole("button").getAttribute("aria-label")).toBe("Task finished Run the commit-tier gate, 22m");
    expect(view.container.textContent).toContain("22m");
    view.unmount();
    const short = row({ id: "t2", label: "Sleep", status: "stopped", ranMs: 20_000 }, vi.fn());
    expect(short.getByRole("button").getAttribute("aria-label")).toBe("Task stopped Sleep");
  });

  it("reads its output once when first opened, the end of it, and never again", async () => {
    const read = vi.fn(() => Promise.resolve(log({ data: "ok   typecheck\nEXIT 0\n" })));
    const view = row({ id: "t1", label: "Run the commit-tier gate", status: "completed" }, read);
    expect(read).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(view.getByRole("button"));
    });
    expect(read).toHaveBeenCalledWith("s1", "t1", undefined, "first");
    expect(view.container.querySelector("[data-slot=tool-output]")?.textContent).toContain("EXIT 0");
    // Open, the output has a Copy of its own: the row's press is the first button.
    await act(async () => {
      fireEvent.click(view.getAllByRole("button")[0]);
    });
    await act(async () => {
      fireEvent.click(view.getAllByRole("button")[0]);
    });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("names the log it read and when that file was last written, so a retry's bytes there read as that file then", async () => {
    // The first gate failed; a retry wrote its own failure to the same log after this task settled.
    const written = Date.now() - 5 * 60_000;
    const read = vi.fn(() => Promise.resolve(log({ data: "error: the retry's failure\n", name: "gate.log", lastAt: written })));
    const view = row({ id: "t1", label: "Run the gate", status: "failed", ranMs: 3 * 60_000 }, read);
    await act(async () => {
      fireEvent.click(view.getByRole("button"));
    });
    const source = view.container.querySelector("[data-slot=task-source]");
    expect(source?.textContent).toBe(`gate.log, written ${dayTime(written)}`);
    // Its own output has no file to name.
    view.unmount();
    const own = row({ id: "t1", label: "Run the gate", status: "failed" }, vi.fn(() => Promise.resolve(log({ data: "EXIT 1\n", lastAt: written }))));
    await act(async () => {
      fireEvent.click(own.getByRole("button"));
    });
    expect(own.container.querySelector("[data-slot=task-source]")).toBeNull();
  });

  it("says so when the output is gone or cannot be read, and paints a failure's output muted", async () => {
    const gone = row({ id: "t1", label: "Build", status: "failed" }, vi.fn(() => Promise.resolve(log({ source: "none" }))));
    await act(async () => {
      fireEvent.click(gone.getByRole("button"));
    });
    expect(gone.container.textContent).toContain("Its output is gone");
    gone.unmount();
    const broken = row({ id: "t1", label: "Build", status: "failed" }, vi.fn(() => Promise.reject(new Error("no"))));
    await act(async () => {
      fireEvent.click(broken.getByRole("button"));
    });
    expect(broken.container.textContent).toContain("Couldn't read its output");
    broken.unmount();
    const failed = row({ id: "t1", label: "Build", status: "failed" }, vi.fn(() => Promise.resolve(log({ data: "error: ENOSPC\n" }))));
    await act(async () => {
      fireEvent.click(failed.getByRole("button"));
    });
    expect(failed.container.querySelector("[data-slot=tool-output]")?.className).not.toContain("text-destructive");
  });

  it("falls to the task's own output when its log is gone, and asks again after a read that failed", async () => {
    const read = vi.fn((_s: string, _t: string, _from?: number, source?: number | "first") => Promise.resolve(source === "first" ? log({ source: "none" }) : log({ data: "its own output\n" })));
    const view = row({ id: "t1", label: "Build", status: "completed" }, read);
    await act(async () => {
      fireEvent.click(view.getByRole("button"));
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(view.container.querySelector("[data-slot=tool-output]")?.textContent).toContain("its own output");
    view.unmount();
    let fail = true;
    const flaky = vi.fn(() => (fail ? Promise.reject(new Error("offline")) : Promise.resolve(log({ data: "back\n" }))));
    const again = row({ id: "t1", label: "Build", status: "completed" }, flaky);
    await act(async () => {
      fireEvent.click(again.getAllByRole("button")[0]);
    });
    expect(again.container.textContent).toContain("Couldn't read its output");
    fail = false;
    await act(async () => {
      fireEvent.click(again.getAllByRole("button")[0]);
    });
    await act(async () => {
      fireEvent.click(again.getAllByRole("button")[0]);
    });
    expect(again.container.querySelector("[data-slot=tool-output]")?.textContent).toContain("back");
  });

  it("opens nothing where no thread is known to ask", () => {
    const view = row({ id: "t1", label: "Build", status: "completed" }, vi.fn(), "");
    expect(view.queryByRole("button")).toBeNull();
  });
});
