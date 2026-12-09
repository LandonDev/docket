// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const opened: string[] = [];
vi.mock("../../../lib/native", async (original) => ({
  ...(await original<typeof import("../../../lib/native")>()),
  openUrl: (url: string) => (opened.push(url), Promise.resolve()),
  thisDesktopInLine: () => "this Mac",
  thisDesktopName: () => "This Mac",
}));

import { PageRow } from "../../../components/page";
import { registry } from "../../../lib/connection";
import { FOLD_OPEN_EVENT, FOUND_HOLD_MS, showFound } from "../../../lib/settings/reveal";
import { computerRow, inSentence } from "./ComputerName";
import { Fold } from "./Fold";
import { hostLink, hostRequest, NOT_LINKED } from "./hostRpc";
import { LIST_FILTER_PAST, ListFilter, filterList, useListFilter } from "./ListFilter";
import { ManagedLine } from "./ManagedLine";
import { Permissions } from "./Permissions";
import { SettingRow } from "./SettingRow";

afterEach(() => {
  cleanup();
  opened.length = 0;
  vi.restoreAllMocks();
});

describe("hostRpc: one request to one computer", () => {
  const link = (id: string) => ({ environmentId: id, request: vi.fn(() => Promise.resolve(id)) });

  it("asks this window's own server for its own computer, and another computer over that computer's own link", async () => {
    const own = link("local");
    const box = link("env_box");
    vi.spyOn(registry, "primary").mockReturnValue(own as never);
    vi.spyOn(registry, "link").mockImplementation((id) => (id === "env_box" ? (box as never) : undefined));
    expect(hostLink("local")).toBe(own);
    expect(await hostRequest("env_box", "admission.set", { cap: 8 })).toBe("env_box");
    expect(box.request).toHaveBeenCalledWith("admission.set", { cap: 8 });
    expect(own.request).not.toHaveBeenCalled();
  });

  it("refuses a computer this window has no link to, and writes nothing", async () => {
    const own = link("local");
    vi.spyOn(registry, "primary").mockReturnValue(own as never);
    vi.spyOn(registry, "link").mockReturnValue(undefined);
    await expect(hostRequest("env_gone", "work.set", { enabled: false })).rejects.toThrow(NOT_LINKED);
    expect(own.request).not.toHaveBeenCalled();
  });
});

describe("computerRow", () => {
  const draw = (computer: { name: string; own: boolean }, line?: ReactNode) => render(<PageRow {...computerRow(computer, line)} />);
  const title = () => document.querySelector("[data-slot=item-title]")!;
  const line = () => document.querySelector("[data-slot=item-description]");

  it("titles this window's own computer by its name alone and leads its line with This Mac, a comma after", () => {
    draw({ name: "MacBook-Pro", own: true }, "Reads files, uses apps");
    expect(title().textContent).toBe("MacBook-Pro");
    expect(line()!.textContent).toBe("This Mac, reads files, uses apps");
    expect(line()!.firstElementChild!.hasAttribute("data-own-marker")).toBe(true);
  });

  it("gives a row with no line the marker as its line, under the name on its edge", () => {
    draw({ name: "MacBook-Pro", own: true });
    expect(title().textContent).toBe("MacBook-Pro");
    expect(line()!.textContent).toBe("This Mac");
  });

  it("puts the marker on its own line over a line that is more than words", () => {
    draw({ name: "MacBook-Pro", own: true }, <span data-testid="status">Did not answer</span>);
    const marker = line()!.querySelector("[data-own-marker]")!;
    expect(marker.className).toContain("block");
    expect(marker.nextElementSibling).toBe(screen.getByTestId("status"));
  });

  it("leads the first of a row's stacked lines with the marker, the rest under it", () => {
    draw({ name: "MacBook-Pro", own: true }, ["Allowed for this job", <span key="r" data-testid="refusal" className="block">No access</span>]);
    const first = line()!.firstElementChild!;
    expect(first.textContent).toBe("This Mac, allowed for this job");
    expect(first.className).toContain("block");
    expect(first.nextElementSibling).toBe(screen.getByTestId("refusal"));
    cleanup();
    draw({ name: "The box", own: false }, ["Allowed for this job", <span key="r">No access</span>]);
    expect(line()!.firstElementChild!.textContent).toBe("Allowed for this job");
  });

  it("says any other computer by its name alone, its line as it was", () => {
    draw({ name: "The box", own: false }, "Offline");
    expect(title().textContent).toBe("The box");
    expect(line()!.textContent).toBe("Offline");
    expect(document.querySelector("[data-own-marker]")).toBeNull();
  });

  it("lowers a plain first word after the comma and keeps a name or a figure", () => {
    expect(inSentence("Offline")).toBe("offline");
    expect(inSentence("Work is off")).toBe("Work is off");
    expect(inSentence("PURDUE-LT")).toBe("PURDUE-LT");
    expect(inSentence("212 files")).toBe("212 files");
  });
});

describe("ManagedLine", () => {
  it("says who can, with no control", () => {
    render(<ManagedLine computer="The box" />);
    expect(screen.getByText("Changed from a computer that manages the box.")).toBeTruthy();
    expect(document.querySelector("button, input, [role=switch]")).toBeNull();
  });

  it("names the computer that manages it where the caller knows it, always as a sentence", () => {
    render(<ManagedLine computer="PURDUE-LT" by="The box" />);
    expect(screen.getByText("Changed from the box.")).toBeTruthy();
  });
});

describe("Fold", () => {
  it("is shut until pressed, with its rows mounted so search can find one", () => {
    render(
      <Fold label="Advanced">
        <SettingRow id="sharing.port" />
      </Fold>,
    );
    const trigger = screen.getByRole("button", { name: "Advanced" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('[data-setting="sharing.port"]')).not.toBeNull();
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
  });

  it("opens when a row inside it is the one asked for, and that row holds its fill for 900 ms", async () => {
    vi.useFakeTimers();
    render(
      <Fold label="Advanced">
        <SettingRow id="sharing.port" />
      </Fold>,
    );
    const row = document.querySelector<HTMLElement>('[data-setting="sharing.port"]')!;
    row.scrollIntoView = vi.fn();
    await act(async () => void showFound(row));
    expect(screen.getByRole("button", { name: "Advanced" }).getAttribute("aria-expanded")).toBe("true");
    expect(row.hasAttribute("data-found")).toBe(true);
    await act(async () => vi.advanceTimersByTime(FOUND_HOLD_MS + 1));
    expect(row.hasAttribute("data-found")).toBe(false);
    vi.useRealTimers();
  });

  it("hears the open event only on itself", () => {
    render(
      <>
        <Fold label="Advanced">x</Fold>
        <Fold label="More">y</Fold>
      </>,
    );
    act(() => void document.querySelectorAll("[data-fold]")[1].dispatchEvent(new CustomEvent(FOLD_OPEN_EVENT)));
    expect(screen.getByRole("button", { name: "Advanced" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("button", { name: "More" }).getAttribute("aria-expanded")).toBe("true");
  });
});

describe("ListFilter", () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => `add-on ${i + 1}`);
  function List({ items }: { items: string[] }) {
    const filter = useListFilter(items, (item) => item);
    return (
      <>
        <ListFilter filter={filter} label="Find an add-on" />
        {filter.shown.map((item) => (
          <p key={item}>{item}</p>
        ))}
      </>
    );
  }

  it("has no field for a list of eight rows or fewer", () => {
    render(<List items={names(LIST_FILTER_PAST)} />);
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getAllByText(/add-on/)).toHaveLength(8);
  });

  it("narrows a longer list as he types, and says when nothing matches", () => {
    render(<List items={[...names(8), "linear"]} />);
    const field = screen.getByRole("searchbox", { name: "Find an add-on" });
    fireEvent.change(field, { target: { value: "LIN" } });
    expect(screen.getByText("linear")).toBeTruthy();
    expect(screen.queryByText("add-on 1")).toBeNull();
    fireEvent.change(field, { target: { value: "zzz" } });
    expect(screen.getByText("Nothing matches “zzz”")).toBeTruthy();
  });

  it("matches every typed word, in any order", () => {
    expect(filterList(["Landon's iPhone", "PURDUE-LT browser"], (s) => s, "iphone landon")).toEqual(["Landon's iPhone"]);
    expect(filterList(["a", "b"], (s) => s, "  ")).toEqual(["a", "b"]);
  });
});

describe("Permissions", () => {
  const without = { accessibility: "Threads cannot read or press anything without it", screen: "Threads cannot see a window without it" };

  it("lists both grants on Computer use: granted in words, missing with its line and Grant…", () => {
    render(<Permissions accessibility screen={false} without={without} />);
    expect(document.querySelector('[data-setting="computer.accessibility"]')?.textContent).toBe("AccessibilityGranted");
    const screenRow = document.querySelector('[data-setting="computer.screen"]')!;
    expect(screenRow.textContent).toContain(without.screen);
    fireEvent.click(screen.getByRole("button", { name: "Grant…" }));
    expect(opened).toEqual(["x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"]);
  });

  it("shows another page only a grant that is missing, marked as shown from Computer use", () => {
    const { rerender } = render(<Permissions accessibility screen={false} missingOnly without={without} />);
    expect(document.querySelector('[data-setting="computer.accessibility"]')).toBeNull();
    expect(document.querySelector('[data-setting="computer.screen"]')?.hasAttribute("data-shown")).toBe(true);
    rerender(<Permissions accessibility screen missingOnly without={without} />);
    expect(document.querySelector("[data-setting]")).toBeNull();
  });

  it("is a skeleton until the grant is known, never a made-up state", () => {
    render(<Permissions accessibility={null} screen={null} without={without} />);
    // Each row's word drawn from a sample, unseen and inert; nothing said outside the drawing.
    expect(document.querySelectorAll("[data-region][data-bones] [skullet-loading] [data-testid=permission-skeleton]")).toHaveLength(2);
    expect(screen.queryByText("Granted", { ignore: "[skullet-loading] *" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Grant…" })).toBeNull();
  });
});
