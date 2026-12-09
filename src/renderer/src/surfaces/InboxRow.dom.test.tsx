// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The inbox row: two lines, one glyph, the title's weight says unseen, a
 * status only for failed checks, the host's glyph with two hosts, and no
 * provider mark, labels or avatars (the detail pane has them).
 */

const h = vi.hoisted(() => ({
  unseen: false,
  environments: [
    { id: "local", name: "This Mac" },
    { id: "env_box", name: "The box", platform: "linux" },
  ] as { id: string; name: string; platform?: string }[],
}));

vi.mock("../lib/inboxSeen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/inboxSeen")>()),
  isInboxEntryUnseen: () => h.unseen,
}));
vi.mock("../lib/connection/status", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/connection/status")>()),
  useEnvironments: () => h.environments,
}));

import { InboxRow } from "./InboxView";

const pr = (over: Record<string, unknown> = {}) =>
  ({
    kind: "pr",
    number: 7,
    title: "Fix the gate",
    url: "https://github.com/me/app/pull/7",
    state: "open",
    updatedAt: new Date(Date.now() - 3_600_000).toISOString(),
    labels: [{ name: "bug", color: "ff0000" }],
    assignees: [],
    draft: false,
    repo: "me/app",
    projectPath: "/srv/repo",
    provider: "github",
    author: { login: "ana", avatarUrl: "https://example.com/a.png" },
    environmentId: "env_box",
    ...over,
  }) as never;

afterEach(() => {
  cleanup();
  h.unseen = false;
});

const title = (el: HTMLElement) => el.querySelector("[data-row-title]") as HTMLElement;

describe("InboxRow", () => {
  it("sets an unseen title in medium and says new in its label; a seen one is normal", () => {
    h.unseen = true;
    const unseen = render(<InboxRow item={pr()} active={false} environmentId="env_box" showSource={false} onSelect={() => {}} />);
    expect(title(unseen.container).className).toContain("font-medium");
    expect(unseen.getByRole("button").getAttribute("aria-label")).toBe("Fix the gate, new");
    cleanup();
    h.unseen = false;
    const seen = render(<InboxRow item={pr()} active={false} environmentId="env_box" showSource={false} onSelect={() => {}} />);
    expect(title(seen.container).className).toContain("font-normal");
    expect(seen.getByRole("button").getAttribute("aria-label")).toBeNull();
  });

  it("says its line as one comma run, never facts apart by space alone", () => {
    const view = render(<InboxRow item={pr()} active={false} showSource={false} onSelect={() => {}} />);
    const facts = view.container.querySelector("[data-row-line] [data-slot=facts]") as HTMLElement;
    expect([...facts.children].map((el) => el.textContent)).toEqual(["#7", "ana"]);
    expect(facts.className).toContain("flex-nowrap");
  });

  it("marks failed checks with a glyph in the line's end seat, its words on hover and to a reader, approved with nothing", () => {
    h.unseen = true;
    const failed = render(<InboxRow item={pr({ checks: "FAILURE" })} active={false} showSource={false} onSelect={() => {}} />);
    const seat = failed.container.querySelector<HTMLElement>("[data-row-line] [data-row-seat]")!;
    expect(seat.className.split(" ")).toEqual(expect.arrayContaining(["ms-auto", "size-4", "shrink-0"]));
    const mark = seat.querySelector('[data-slot="status-mark"]');
    expect(mark?.getAttribute("data-state")).toBe("failed");
    // The glyph alone in the list: no word crowds the repo and author.
    expect(failed.container.textContent).not.toContain("Failed");
    expect(failed.container.querySelectorAll('[data-slot="status-mark"]')).toHaveLength(1);
    // An unseen row's name says new; its description says the state.
    const button = failed.getByRole("button");
    expect(button.getAttribute("aria-label")).toBe("Fix the gate, new");
    expect(button.getAttribute("aria-description")).toBe("Failed: checks");
    cleanup();
    h.unseen = false;
    // Every row keeps the seat, so the facts end on one edge down the list.
    const approved = render(<InboxRow item={pr({ reviewDecision: "APPROVED" })} active={false} showSource={false} onSelect={() => {}} />);
    expect(approved.container.querySelector("[data-row-seat]")).not.toBeNull();
    expect(approved.container.querySelector('[data-slot="status-mark"]')).toBeNull();
    expect(approved.container.textContent).not.toContain("Approved");
    expect(approved.getByRole("button").getAttribute("aria-description")).toBeNull();
  });

  it("draws one glyph, no provider mark, labels or avatar, and no dots between facts", () => {
    const row = render(<InboxRow item={pr()} active showSource onSelect={() => {}} />);
    const text = row.container.textContent ?? "";
    expect(text).toContain("#7");
    expect(text).toContain("me/app");
    expect(text).toContain("ana");
    expect(text).not.toContain("bug");
    expect(text).not.toContain("·");
    expect(row.container.querySelector("img")).toBeNull();
    // The first line's one glyph is the kind; the provider mark is not drawn.
    expect(title(row.container).parentElement?.querySelectorAll("svg")).toHaveLength(1);
    expect(row.getByRole("button").getAttribute("aria-current")).toBe("true");
    expect(row.getByRole("button").className).not.toMatch(/animate|transition-\[/);
  });

  it("draws the host's glyph with two hosts and none with one", () => {
    const two = render(<InboxRow item={pr()} active={false} environmentId="env_box" showSource={false} onSelect={() => {}} />);
    expect(two.container.querySelector("[data-host-glyph]")?.getAttribute("aria-label")).toBe("The box");
    cleanup();
    const saved = h.environments;
    h.environments = [saved[0]];
    try {
      const one = render(<InboxRow item={pr()} active={false} environmentId="local" showSource={false} onSelect={() => {}} />);
      expect(one.container.querySelector("[data-host-glyph]")).toBeNull();
    } finally {
      h.environments = saved;
    }
  });

  it("sits on the type grid: a 20px title line over a 16px line", () => {
    const view = render(<InboxRow item={pr()} active={false} showSource={false} onSelect={() => {}} />);
    expect(title(view.container).className).toContain("leading-5");
    expect(view.container.querySelector("[data-row-line]")?.className).toContain("leading-4");
    // The line's facts sit 8px from the host glyph and the status, never 12.
    const line = view.container.querySelector("[data-row-line]")!.className.split(/\s+/);
    expect(line).toContain("gap-2");
    expect(line).not.toContain("gap-3");
  });

  it("takes the list's roving tab stop and keys", () => {
    const onKeyDown = vi.fn();
    const view = render(<InboxRow item={pr()} active={false} showSource={false} rovingKey="k1" tabIndex={-1} onKeyDown={onKeyDown} onSelect={() => {}} />);
    const row = view.getByRole("button");
    expect(row.getAttribute("data-roving-key")).toBe("k1");
    expect(row.tabIndex).toBe(-1);
    fireEvent.keyDown(row, { key: "ArrowDown" });
    expect(onKeyDown).toHaveBeenCalled();
  });
});
