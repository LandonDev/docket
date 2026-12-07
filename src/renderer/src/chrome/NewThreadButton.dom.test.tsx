// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registry, type Link } from "../lib/connection";
import { newThreadHost, NewThreadButton } from "./NewThreadButton";
import { setWorkOn, workSwitch } from "../lib/workSwitch";

const catalog = vi.hoisted(() => ({ workspaces: [] as { id: string; environmentId: string; kind?: string }[] }));
vi.mock("../lib/tcserver/workspaces", () => ({ useWorkspaces: () => catalog.workspaces, WORK_CHATS: "~work" }));

beforeEach(() => {
  vi.spyOn(registry, "primary").mockReturnValue({ environmentId: "local" } as Link);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  catalog.workspaces = [];
});

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
  });
}

describe("NewThreadButton", () => {
  it("is an icon button named New thread whose press starts the draft at once: no list of types stands between", async () => {
    const onStart = vi.fn();
    render(<NewThreadButton workspaceId={null} empty={false} onStart={onStart} />);
    const button = screen.getByRole("button", { name: "New thread" });
    expect(button.textContent).toBe("");
    expect(button.getAttribute("data-tauri-drag-region")).toBe("false");
    expect(button.getAttribute("aria-haspopup")).toBeNull();
    await click(button);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says New thread in words when the strip is empty, and starts the same way", async () => {
    const onStart = vi.fn();
    render(<NewThreadButton workspaceId={null} empty onStart={onStart} />);
    const button = screen.getByRole("button", { name: "New thread" });
    expect(button.textContent).toBe("New thread");
    await click(button);
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("a Work workspace's button starts its draft the same way", async () => {
    catalog.workspaces = [{ id: "job", environmentId: "local", kind: "work" }];
    const onStart = vi.fn();
    render(<NewThreadButton workspaceId="job" empty={false} onStart={onStart} />);
    await click(screen.getByRole("button", { name: "New thread" }));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("Work Chats has a button on the host a Work Chat goes to, though no workspace holds it (it once drew none)", () => {
    vi.spyOn(registry, "environments").mockReturnValue([{ id: "local", platform: "darwin" }, { id: "box", platform: "linux" }] as never);
    setWorkOn("local", true);
    setWorkOn("box", true);
    render(<NewThreadButton workspaceId="~work" empty={false} onStart={() => {}} />);
    expect(screen.getByRole("button", { name: "New thread" })).toBeTruthy();
    expect(newThreadHost("~work", undefined)).toBe("box");
    workSwitch.reset();
  });

  it("renders nothing for a workspace this window does not know", () => {
    const { container } = render(<NewThreadButton workspaceId="ws_gone" empty={false} onStart={() => {}} />);
    expect(container.innerHTML).toBe("");
  });
});
