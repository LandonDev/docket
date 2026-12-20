// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AskEvent } from "@shared/askList";
import type { EnvLink } from "../../../lib/connection/link";
import { registry } from "../../../lib/connection/registry";
import { frameCovered } from "../../../lib/paneCover";
import type { FramePorts } from "../../ports";
import { asksMounted, openAsks } from "./door";
import entry from "./entry";

const place = { key: "code:garden", name: "Garden", project: { id: "p", name: "Storefront" } };
const thread = { host: "mac", sessionId: "t1", title: "Even out the grid" };
const events: AskEvent[] = [
  { id: "e1", ask: "cards", at: 1_700_000_000_000, by: "thread", kind: "said", words: "Plant cards the same height", said: "the cards are all different heights", thread, place },
  { id: "e2", ask: "cards", at: 1_700_000_100_000, by: "host", kind: "state", state: "shipped", release: "1.0.540", thread },
  { id: "e3", ask: "search", at: 1_700_000_200_000, by: "thread", kind: "said", words: "Search loses focus", thread, place },
  { id: "e4", ask: "search", at: 1_700_000_300_000, by: "thread", kind: "said", words: "Search loses focus", thread, place },
  { id: "e5", ask: "glow", at: 1_700_000_400_000, by: "thread", kind: "said", words: "A glow", thread, place },
  { id: "e6", ask: "glow", at: 1_700_000_500_000, by: "him", kind: "state", state: "dropped", why: "You said no glows" },
  { id: "e7", ask: "sort", at: 1_700_000_600_000, by: "thread", kind: "said", words: "Bring back the old sort menu", thread, place },
  { id: "e8", ask: "sort", at: 1_700_000_700_000, by: "thread", kind: "state", state: "dropped", why: "You asked for price first", thread },
];

const stop = () => () => {};
function setup() {
  const request = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === "askList.get") return { askList: events };
    if (method === "askList.press") {
      const kind = params.press === "join" ? "joined" : params.press === "remove" ? "removed" : params.press === "drop" ? "state" : params.press;
      return { askList: [{ ...(params.press === "drop" ? { state: "dropped", why: "You asked for price first" } : {}), id: "p" + request.mock.calls.length, ask: params.id, at: 1_700_000_900_000 + request.mock.calls.length, by: "him", kind, ...(params.said ? { said: params.said } : {}), ...(params.words ? { words: params.words } : {}), ...(params.into ? { into: params.into } : {}) }] };
    }
    return null;
  });
  const link = { environmentId: "local", connected: true, transport: { hello: { environmentId: "mac", features: ["askList"] } }, request, onOpen: stop, onClose: stop, onPush: stop } as unknown as EnvLink;
  vi.spyOn(registry, "primary").mockReturnValue(link);
  vi.spyOn(registry, "links").mockReturnValue([link]);
  const openThread = vi.fn();
  const ports = { openThread, navigate: vi.fn(), getRoute: () => ({ version: 2, kind: "chats", workspaceKey: "chats" }), identity: { groups: new Map() }, activity: null } as unknown as FramePorts;
  const Slot = entry.slots.asks;
  render(
    <div className="one-window">
      <div className="one-top"><button className="one-pages">Pages</button></div>
      <Slot ports={ports} />
    </div>,
  );
  expect(asksMounted()).toBe(true);
  expect(screen.queryByRole("region", { name: "Asks" })).toBeNull();
  expect(request).not.toHaveBeenCalled();
  screen.getByRole("button", { name: "Pages" }).focus();
  act(() => openAsks());
  return { request, openThread };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("lists what he asked for by release once Pages opens it, and gives the pane back on Escape", async () => {
  const { request } = setup();
  const page = screen.getByRole("region", { name: "Asks" });
  await waitFor(() => expect(within(page).getByRole("heading", { name: "Not out yet" })).toBeTruthy());
  expect(frameCovered()).toBe(true);
  expect(document.querySelector(".one-window")!.hasAttribute("data-show-asks")).toBe(true);
  expect(within(page).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Not out yet", "1.0.540", "Dropped"]);
  // A repeat is one line that says how often, a dropped ask says why, a shipped one offers Still wrong.
  expect(within(page).getByText("Twice")).toBeTruthy();
  expect(within(page).getByText("You said no glows")).toBeTruthy();
  expect(within(page).getAllByRole("button", { name: "Still wrong" })).toHaveLength(1);
  // A row is read once, its facts in order: his words, where it stands, the release it shipped in, how often.
  const rows = within(page).getAllByRole("listitem").map((row) => within(row).getAllByRole("button")[0].getAttribute("aria-label"));
  expect(rows).toEqual([
    "Bring back the old sort menu, Heard, Even out the grid says drop it",
    "Search loses focus, Heard, Twice",
    "Plant cards the same height, Shipped in 1.0.540",
    "A glow, Dropped",
  ]);
  for (const row of within(page).getAllByRole("listitem")) expect(row.querySelector('[data-cell="words"]')!.getAttribute("aria-hidden")).toBe("true");
  expect(request).toHaveBeenCalledExactlyOnceWith("askList.get", { watch: true }, { retry: false });

  fireEvent.keyDown(within(page).getByRole("searchbox", { name: "Find an ask" }), { key: "Escape" });
  expect(screen.queryByRole("region", { name: "Asks" })).toBeNull();
  expect(frameCovered()).toBe(false);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Pages" }));
  expect(request).toHaveBeenLastCalledWith("askList.get", { watch: false }, { retry: false });
});

it("reopens a shipped ask in one press, tells its thread, and takes what is wrong after", async () => {
  const { request } = setup();
  const page = screen.getByRole("region", { name: "Asks" });
  fireEvent.click(await within(page).findByRole("button", { name: "Still wrong" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("askList.press", { press: "wrong", id: "cards" }, { retry: false }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("session.send", { sessionId: "t1", text: "Still wrong after 1.0.540: “Plant cards the same height”. This ask is open again on my Asks list (note_asks id cards)." }, { retry: false }),
  );
  // It is not out again: back with its thread, its pane open on the field for what is wrong.
  const pane = await within(page).findByRole("complementary", { name: "Ask" });
  await waitFor(() => expect(within(pane).getByText("Building")).toBeTruthy());
  expect(within(page).queryByRole("heading", { name: /1\.0\.540/ })).toBeTruthy();
  const field = within(pane).getByRole("textbox", { name: "What is still wrong" });
  fireEvent.change(field, { target: { value: "the last card is short" } });
  fireEvent.click(within(pane).getByRole("button", { name: "Send" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("askList.press", { press: "note", id: "cards", said: "the last card is short" }, { retry: false }));
  await waitFor(() => expect(within(pane).queryByRole("textbox", { name: "What is still wrong" })).toBeNull());
  expect(within(pane).getByText("the last card is short")).toBeTruthy();
});

it("opens an ask with every time he said it, opens its thread, and rewords or deletes it in a dialog", async () => {
  const { request, openThread } = setup();
  const page = screen.getByRole("region", { name: "Asks" });
  fireEvent.click(await within(page).findByRole("button", { name: "Search loses focus, Heard, Twice" }));
  const pane = within(page).getByRole("complementary", { name: "Ask" });
  expect(within(pane).getByRole("heading", { name: "Search loses focus" })).toBeTruthy();
  expect(within(pane).getAllByRole("listitem")).toHaveLength(2);

  fireEvent.click(within(pane).getByRole("button", { name: "Edit ask…" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit ask" });
  expect((within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Ask" }), { target: { value: "Search keeps focus" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("askList.press", { press: "words", id: "search", words: "Search keeps focus" }, { retry: false }));
  await waitFor(() => expect(within(pane).getByRole("heading", { name: "Search keeps focus" })).toBeTruthy());

  fireEvent.click(within(pane).getByRole("button", { name: "Edit ask…" }));
  fireEvent.click(within(await screen.findByRole("dialog", { name: "Edit ask" })).getByRole("button", { name: "Delete…" }));
  fireEvent.click(within(await screen.findByRole("dialog", { name: "Delete this ask?" })).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("askList.press", { press: "remove", id: "search" }, { retry: false }));
  await waitFor(() => expect(within(page).queryByRole("complementary", { name: "Ask" })).toBeNull());
  expect(within(page).queryByText("Search keeps focus")).toBeNull();

  // The thread that has an ask opens from it, and the page gives way.
  fireEvent.click(within(page).getByRole("button", { name: "A glow, Dropped" }));
  fireEvent.click(within(within(page).getByRole("complementary", { name: "Ask" })).getAllByRole("button", { name: "Even out the grid" })[0]);
  expect(openThread).toHaveBeenCalledWith({ host: "mac", sessionId: "t1" });
  expect(screen.queryByRole("region", { name: "Asks" })).toBeNull();
});

it("shows a thread's word that an ask should be dropped as his to confirm, and drops it only on his press", async () => {
  const { request } = setup();
  const page = screen.getByRole("region", { name: "Asks" });
  // It is still not out yet, first in the list: what waits on him leads.
  fireEvent.click(await within(page).findByRole("button", { name: "Bring back the old sort menu, Heard, Even out the grid says drop it" }));
  const pane = within(page).getByRole("complementary", { name: "Ask" });
  expect(within(pane).getByText("Even out the grid says drop it")).toBeTruthy();
  expect(within(pane).getByText("You asked for price first")).toBeTruthy();
  expect([...page.querySelectorAll(".asks-list h3")].map((h) => h.textContent)).toEqual(["Not out yet", "1.0.540", "Dropped"]);
  fireEvent.click(within(pane).getByRole("button", { name: "Drop" }));
  await waitFor(() => expect(request).toHaveBeenCalledWith("askList.press", { press: "drop", id: "sort" }, { retry: false }));
  await waitFor(() => expect(within(pane).queryByRole("button", { name: "Drop" })).toBeNull());
  expect(within(page).getByRole("button", { name: "Bring back the old sort menu, Dropped" })).toBeTruthy();
});
