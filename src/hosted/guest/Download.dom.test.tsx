// @vitest-environment jsdom
/**
 * Download on the guest's page (docs/agents/work-guests.md "Downloads"): drawn in the line only where the link allows
 * a format, its menu the formats of the item's kind, the file asked for on the link's token and handed to the browser
 * under the host's name, a refusal said in the page's own line, a link that no longer allows it taking the control
 * away, and a change he made shown when the window comes forward. The editor and the grid are stand-ins.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;

vi.mock("./DocPage", () => ({ DocPage: () => <div data-fake-doc /> }));
// The grid stand-in hands the page the sheet it shows, as the real one does once it is up.
vi.mock("./SheetPage", async () => {
  const { useEffect } = await import("react");
  return { SheetPage: ({ onSheetOf }: { onSheetOf?(of: () => string | null): void }) => (useEffect(() => onSheetOf?.(() => "sheet2"), [onSheetOf]), <div data-fake-sheet />) };
});

/** What the host answers: the open (kind and downloads), and each download. */
const host = vi.hoisted(() => ({
  kind: "doc" as "doc" | "sheet",
  downloads: ["docx", "pdf", "md"] as string[],
  answer: { status: 200, error: "" } as { status: number; error: string },
  asked: [] as { path: string; body: Record<string, unknown>; auth: string | null }[],
  owner: false,
}));
const saved = vi.hoisted(() => [] as { name: string; type: string }[]);

beforeEach(() => {
  host.kind = "doc";
  host.downloads = ["docx", "pdf", "md"];
  host.answer = { status: 200, error: "" };
  host.asked.length = 0;
  host.owner = false;
  saved.length = 0;
  window.history.pushState(null, "", host.owner ? "/w/open#t=ticket" : `/g/L1#k=${"k".repeat(43)}`);
  URL.createObjectURL = (blob: Blob) => (saved.push({ name: "", type: blob.type }), "blob:file");
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved[saved.length - 1]!.name = this.download;
  });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
    host.asked.push({ path, body, auth: (init.headers as Record<string, string>).Authorization ?? null });
    const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    if (path.endsWith("/open") || path.endsWith("/redeem"))
      return json(200, { kind: host.kind, role: "view", name: host.owner ? undefined : "Dana Lee", title: "Run of show", owner: host.owner ? undefined : "Landon Hale", expiresAt: Date.now() + 86_400_000, token: "tok", tokenExp: Date.now() + 600_000, me: host.owner ? "owner" : "guest:L1", doc: "kdoc1", downloads: host.downloads });
    if (path.endsWith("/download")) {
      if (host.answer.status !== 200) return json(host.answer.status, { error: host.answer.error });
      return new Response("bytes", { status: 200, headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="Run of show.pdf"; filename*=UTF-8''${encodeURIComponent("Run of show – v2.pdf")}` } });
    }
    return json(404, {});
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const { GuestApp } = await import("./GuestApp");
const line = () => document.querySelector("header") as HTMLElement;
const button = () => screen.queryByRole("button", { name: "Download" });
const pick = async (row: string) => {
  fireEvent.click(await screen.findByRole("button", { name: "Download" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: row }));
};

describe("Download on the guest's page", () => {
  it("offers a document's formats the link allows, in the line, and saves the file the host made under its name", async () => {
    host.downloads = ["docx", "md"];
    render(<GuestApp />);
    await screen.findByText("Run of show");
    expect(line().contains(await screen.findByRole("button", { name: "Download" }))).toBe(true);
    // On a phone the line keeps the glyph alone; the word comes back from 640px.
    expect(button()!.querySelector("span.hidden.sm\\:inline")?.textContent).toBe("Download");
    fireEvent.click(button()!);
    expect((await screen.findAllByRole("menuitem")).map((m) => m.textContent)).toEqual(["Word (.docx)", "Markdown (.md)"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Word (.docx)" }));
    await waitFor(() => expect(saved).toEqual([{ name: "Run of show – v2.pdf", type: "application/pdf" }]));
    expect(host.asked.find((a) => a.path === "/g/L1/download")).toEqual({ path: "/g/L1/download", body: { format: "docx" }, auth: "Bearer tok" });
    expect(document.querySelector("[data-download-failed]")).toBeNull();
  });

  it("offers a sheet Excel, CSV of the sheet it shows, and PDF", async () => {
    host.kind = "sheet";
    host.downloads = ["xlsx", "csv", "pdf"];
    render(<GuestApp />);
    fireEvent.click(await screen.findByRole("button", { name: "Download" }));
    expect((await screen.findAllByRole("menuitem")).map((m) => m.textContent)).toEqual(["Excel (.xlsx)", "CSV of this sheet", "PDF"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "CSV of this sheet" }));
    await waitFor(() => expect(host.asked.find((a) => a.path === "/g/L1/download")?.body).toEqual({ format: "csv", sheet: "sheet2" }));
  });

  it("draws no Download where the link allows none, nor on the owner's own page", async () => {
    host.downloads = [];
    const { unmount } = render(<GuestApp />);
    await screen.findByText("Run of show");
    expect(button()).toBeNull();
    unmount();
    host.owner = true;
    host.downloads = ["pdf"];
    window.history.pushState(null, "", "/w/open#t=ticket");
    render(<GuestApp />);
    await screen.findByText("Run of show");
    expect(button()).toBeNull();
  });

  it("says a refusal in the page's own line, until closed or the next try", async () => {
    host.answer = { status: 413, error: "This file is over 25 MB, too large to download from here." };
    render(<GuestApp />);
    await pick("PDF");
    const said = await screen.findByRole("alert");
    expect(said.textContent).toContain("Download failed");
    expect(said.textContent).toContain("This file is over 25 MB, too large to download from here.");
    expect(saved).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(document.querySelector("[data-download-failed]")).toBeNull();
    // The control stays: the link still allows downloads.
    expect(button()).toBeTruthy();
  });

  it("takes the control away when the host says the link no longer allows it, and ends the page when the link is gone", async () => {
    host.answer = { status: 403, error: "This link does not allow that download." };
    const { unmount } = render(<GuestApp />);
    await pick("PDF");
    expect((await screen.findByRole("alert")).textContent).toContain("This link does not allow that download.");
    expect(button()).toBeNull();
    unmount();
    host.answer = { status: 403, error: "gone" };
    render(<GuestApp />);
    await pick("PDF");
    expect(await screen.findByText("This link no longer opens anything")).toBeTruthy();
  });

  it("shows a change he made once the window comes forward", async () => {
    host.downloads = [];
    render(<GuestApp />);
    await screen.findByText("Run of show");
    expect(button()).toBeNull();
    host.downloads = ["pdf"];
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(await screen.findByRole("button", { name: "Download" })).toBeTruthy();
    host.downloads = [];
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(button()).toBeNull());
  });
});
