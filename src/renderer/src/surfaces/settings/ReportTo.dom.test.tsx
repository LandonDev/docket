// @vitest-environment jsdom
/**
 * New threads → Report to Docket: the row names the master that takes reports and Change… opens the picker over the
 * masters; with none picked, or the picked thread archived, it says the first report asks.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionMeta } from "../../lib/tcserver/types";

const h = vi.hoisted(() => ({
  reportTo: undefined as { environmentId: string; sessionId: string } | undefined,
  loaded: true,
  may: true,
  metas: [] as unknown[],
  asks: [] as unknown[],
}));
vi.mock("../../lib/tcserver/workspaces", () => ({
  useThreadDefaults: () => (h.loaded ? { defaults: { provider: "claude", model: "", reasoning: "medium", permission: "edits", ...(h.reportTo ? { reportTo: h.reportTo } : {}) }, overridden: true } : undefined),
}));
vi.mock("../../lib/linkMay", () => ({ useLinkMay: () => h.may }));
vi.mock("../../lib/tcserver/metaSelect", () => ({ useSessionMetasDerived: (derive: (metas: unknown[]) => unknown) => derive(h.metas) }));
vi.mock("../../lib/forward", () => ({ threadPlace: (meta: SessionMeta) => (meta.environmentId === "env_box" ? "on the box" : null) }));
vi.mock("../../lib/sendToThreadPort", () => ({ openSendToThread: (ask: unknown) => void h.asks.push(ask) }));

import { ReportToSection } from "./ReportTo";

const meta = (id: string, extra: Partial<SessionMeta> = {}) => ({ id, title: id, environmentId: "local", archived: false, isMaster: true, ...extra });
const row = () => document.querySelector<HTMLElement>('[data-setting="defaults.reportTo"]')!;

beforeEach(() => {
  Object.assign(h, { reportTo: undefined, loaded: true, may: true, metas: [meta("TempCode Core", { environmentId: "env_box" }), meta("Old", { archived: true }), meta("Unpinned", { isMaster: false })], asks: [] });
});
afterEach(cleanup);

describe("Report to Docket's master", () => {
  it("names the master and where it runs; Change… opens the picker", () => {
    h.reportTo = { environmentId: "env_box", sessionId: "TempCode Core" };
    render(<ReportToSection environmentId="local" />);
    expect(screen.getByText("Report to Docket")).toBeTruthy();
    expect(row().textContent).toContain("Master");
    expect(row().textContent).toContain("TempCode Core, on the box");
    fireEvent.click(screen.getByRole("button", { name: "Change…" }));
    expect(h.asks).toEqual([{ kind: "target" }]);
  });

  it("with none picked, or the picked thread archived or gone, says the first report asks and offers Choose…", () => {
    for (const reportTo of [undefined, { environmentId: "local", sessionId: "Old" }, { environmentId: "local", sessionId: "deleted" }, { environmentId: "local", sessionId: "Unpinned" }]) {
      h.reportTo = reportTo;
      const { unmount } = render(<ReportToSection environmentId="local" />);
      expect(row().textContent).toContain("Asked the first time you report a message");
      expect(screen.getByRole("button", { name: "Choose…" })).toBeTruthy();
      unmount();
    }
  });

  it("a key that may not change the set reads the name alone; nothing is drawn before the set is read", () => {
    h.reportTo = { environmentId: "env_box", sessionId: "TempCode Core" };
    h.may = false;
    const first = render(<ReportToSection environmentId="local" />);
    expect(row().textContent).toContain("TempCode Core");
    expect(screen.queryByRole("button")).toBeNull();
    first.unmount();
    h.loaded = false;
    const { container } = render(<ReportToSection environmentId="local" />);
    expect(container.innerHTML).toBe("");
  });
});
