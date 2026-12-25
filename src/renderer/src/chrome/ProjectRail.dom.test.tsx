// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadProjectRailWidth } from "../lib/appearance";
import { ProjectRail } from "./ProjectRail";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("ProjectRail sash", () => {
  it("is focusable, steps by 2% or Shift 10%, saves its width and resets on double-click", () => {
    const { container } = render(
      <div className="app-shell">
        <ProjectRail cwd="~" recents={[]} busyPaths={new Set()} onSelectProject={() => {}} onOpenProject={() => {}} />
      </div>,
    );
    vi.spyOn(container.querySelector(".app-shell")!, "getBoundingClientRect").mockReturnValue({ width: 1000 } as DOMRect);
    const handle = screen.getByRole("separator", { name: "Resize workspace rail" });
    const pane = handle.parentElement!;
    handle.focus();
    expect(document.activeElement).toBe(handle);
    expect(handle.tabIndex).toBe(0);
    expect(handle.getAttribute("aria-orientation")).toBe("vertical");
    expect(handle.className).toContain("focus-visible:bg-accent");
    expect(handle.className).toContain("hover:bg-foreground/7");
    expect(handle.className).not.toMatch(/transition/);
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(handle.getAttribute("aria-valuenow")).toBe("220");
    expect(pane.style.width).toBe("220px");
    expect(loadProjectRailWidth()).toBe(220);
    fireEvent.keyDown(handle, { key: "ArrowRight", shiftKey: true });
    expect(pane.style.width).toBe("320px");
    expect(loadProjectRailWidth()).toBe(320);
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(pane.style.width).toBe("300px");
    fireEvent.doubleClick(handle);
    expect(handle.getAttribute("aria-valuenow")).toBe("200");
    expect(pane.style.width).toBe("200px");
    expect(loadProjectRailWidth()).toBe(200);
  });
});

describe("Rail foot", () => {
  const rail = (props: { onOpenAccountsPage?: () => void }) =>
    render(<ProjectRail cwd="~" recents={[]} busyPaths={new Set()} onSelectProject={() => {}} onOpenProject={() => {}} {...props} />);

  it("has no Accounts or Stats row in web mode, where App passes no page opener", () => {
    rail({});
    expect(screen.queryByRole("button", { name: "Accounts" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Stats" })).toBeNull();
    expect(screen.getByRole("button", { name: /^Settings/ })).toBeTruthy();
  });
});

describe("Remove workspace", () => {
  it("waits on the host's removal and keeps a refusal in the confirm, its words the host's", async () => {
    const { act, waitFor, within } = await import("@testing-library/react");
    const { requestProjectRailAction } = await import("../lib/projectRailActions");
    let refuse: (err: Error) => void = () => {};
    const onRemoveProject = vi.fn(() => new Promise<void>((_, reject) => (refuse = reject)));
    render(
      <ProjectRail cwd="~" recents={[]} busyPaths={new Set()} onSelectProject={() => {}} onOpenProject={() => {}} onRemoveProject={onRemoveProject} />,
    );
    act(() => requestProjectRailAction({ kind: "remove", path: "/x/alpha" }));
    // The confirm rides the dialogs chunk: its cold first import passed findByRole's 1 s on the loaded box.
    const dialog = await screen.findByRole("alertdialog", undefined, { timeout: 15_000 });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    expect(onRemoveProject).toHaveBeenCalledWith("/x/alpha", { purgeData: true });
    // The verb waits on the host's work.
    await waitFor(() => expect(dialog.getAttribute("aria-busy")).toBe("true"));
    await act(async () => refuse(new Error("workspace.delete refused: threads are running")));
    expect(dialog.textContent).toContain("threads are running");
    expect(screen.getByRole("alertdialog")).toBe(dialog);
    expect(dialog.getAttribute("aria-busy")).toBeNull();
  });
});

describe("the rail's list over its foot", () => {
  it("fades its cut bottom edge over 24px while more of the list is under the foot, and none once scrolled to its end", () => {
    const observed: Element[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe(el: Element) {
          observed.push(el);
        }
        disconnect() {}
        unobserve() {}
      },
    );
    render(<ProjectRail cwd="~" recents={[]} busyPaths={new Set()} onSelectProject={() => {}} onOpenProject={() => {}} />);
    const list = document.querySelector<HTMLElement>("[data-rail-list]")!;
    expect(list.className).toContain("data-overflow-end:[--fade-end:24px]");
    expect(list.className).toContain("data-overflow-start:[--fade-start:24px]");
    // The list's own box and its rows' box are watched: a section that grows sets the edge with no scroll.
    expect(observed).toContain(list);
    expect(observed).toContain(list.firstElementChild);
    Object.defineProperty(list, "clientHeight", { value: 300, configurable: true });
    Object.defineProperty(list, "scrollHeight", { value: 700, configurable: true });
    fireEvent.scroll(list);
    expect(list.hasAttribute("data-overflow-end")).toBe(true);
    expect(list.hasAttribute("data-overflow-start")).toBe(false);
    list.scrollTop = 400;
    fireEvent.scroll(list);
    expect(list.hasAttribute("data-overflow-end")).toBe(false);
    expect(list.hasAttribute("data-overflow-start")).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe("the foot's cut edges", () => {
  it("fade over 24px once it scrolls, its content box watched so a strip that lands sets the edge", () => {
    const observed: Element[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe(el: Element) {
          observed.push(el);
        }
        disconnect() {}
        unobserve() {}
      },
    );
    render(<ProjectRail cwd="~" recents={[]} busyPaths={new Set()} onSelectProject={() => {}} onOpenProject={() => {}} />);
    const foot = document.querySelector<HTMLElement>("[data-rail-foot]")!;
    expect(foot.className).toContain("data-overflow-end:[--fade-end:24px]");
    expect(foot.className).toContain("data-overflow-start:[--fade-start:24px]");
    expect(observed).toContain(foot);
    expect(observed).toContain(foot.firstElementChild);
    Object.defineProperty(foot, "clientHeight", { value: 120, configurable: true });
    Object.defineProperty(foot, "scrollHeight", { value: 300, configurable: true });
    fireEvent.scroll(foot);
    expect(foot.hasAttribute("data-overflow-end")).toBe(true);
    vi.unstubAllGlobals();
  });
});
