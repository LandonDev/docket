// @vitest-environment jsdom
/**
 * Mail kept hidden inside React's `<Activity>` (lib/keptPlaces.ts, `WorkViewDef.kept`), on work-kit's fixture mail:
 * the proof list a view passes before it opts in (docs/agents/work-perf.md "Kept places"). Mail does not opt in yet:
 * these say what holds today and what does not.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Activity } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./chat/MailDock", () => ({ MailDock: () => <div data-test-dock="" /> }));

const { MailClientProvider, MailKitProvider } = await import("work-kit/mail");
const { corpusThreads, createFixtureMailClient } = await import("work-kit/mail/fixtures");
const { MailScreen } = await import("./MailView");
const { pageOf, pages, patch } = await import("./page");
const { tempcodeMailKit } = await import("./kit");
const { mailDockPort } = await import("./chat/port");

const chat = { workspace: { id: "ws", environmentId: "box", path: "/w" } };

let width = 1280;
beforeEach(() => {
  pages.clear();
  width = 1280;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
  Element.prototype.scrollIntoView = () => undefined;
});
afterEach(cleanup);

function mount(client = createFixtureMailClient({ write: async ({ run }) => run(), instant: true, threads: corpusThreads() })) {
  const screenOf = (mode: "visible" | "hidden") => (
    <Activity mode={mode}>
      <MailClientProvider client={client}>
        <MailKitProvider kit={tempcodeMailKit}>
          <MailScreen id="ws" onOpenTask={() => undefined} chat={chat} />
        </MailKitProvider>
      </MailClientProvider>
    </Activity>
  );
  const view = render(screenOf("visible"));
  return {
    client,
    hide: () => act(async () => view.rerender(screenOf("hidden"))),
    show: () => act(async () => view.rerender(screenOf("visible"))),
  };
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 10))));

describe("Mail kept hidden", () => {
  it("releases the chat's composer port while hidden and takes it again on show", async () => {
    const mail = mount();
    await act(async () => patch("ws", { chat: true }));
    await settle();
    expect(mailDockPort.get()).not.toBeNull();
    await mail.hide();
    expect(mailDockPort.get()).toBeNull();
    await mail.show();
    expect(mailDockPort.get()).not.toBeNull();
  });

  it("hears no ⌘L while hidden", async () => {
    const mail = mount();
    await settle();
    await mail.hide();
    fireEvent.keyDown(window, { key: "l", ctrlKey: true });
    expect(pageOf("ws").chat).toBeFalsy();
    await mail.show();
    fireEvent.keyDown(window, { key: "l", ctrlKey: true });
    expect(pageOf("ws").chat).toBe(true);
  });

  it("takes no focus on show from a control outside it", async () => {
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      const mail = mount();
      await settle();
      await mail.hide();
      outside.focus();
      await mail.show();
      await settle();
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  it("applies mail that came while it was hidden on show", async () => {
    const mail = mount();
    await settle();
    await mail.hide();
    await act(async () => mail.client.deliver({ ...corpusThreads()[0]!, id: "while-away", subject: "Came while away" } as never));
    await mail.show();
    await settle();
    expect(screen.getAllByText("Came while away").length).toBeGreaterThan(0);
  });

  it("measures its room again on show after a window resize while hidden", async () => {
    const mail = mount();
    await settle();
    const list = () => document.querySelector<HTMLElement>("[data-mail-list]")!;
    expect(list().style.width).toBe("296px");
    await mail.hide();
    width = 600;
    await mail.show();
    await settle();
    // Drawn as a Mail opened at the new width draws: here, the narrow shape where the list and the reader take turns.
    const revealed = document.querySelector("[data-mail-kit]")!.innerHTML.length > 0 && list().getAttribute("style");
    cleanup();
    pages.clear();
    mount();
    await settle();
    expect(revealed).toBe(list().getAttribute("style"));
    expect(revealed).not.toBe("width: 296px;");
  });

  it("a mail being written: its editor is torn down while hidden and made again on show", async () => {
    const mail = mount();
    await settle();
    fireEvent.click(screen.getAllByRole("button", { name: "New mail" })[0]!);
    await settle();
    const editor = () => document.querySelector<HTMLElement>("[aria-label=Message][contenteditable]");
    const before = editor();
    expect(before).not.toBeNull();
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      outside.focus();
      await mail.hide();
      await settle();
      await mail.show();
      await settle();
      // Tiptap's useEditor destroys its editor a tick after its effect stops and makes a new one, from the content it was
      // first given, when it starts again: the node, its undo history and its caret are gone, and its `autofocus` runs
      // again. Until work-kit's mail editor survives an effect stop, Mail is not kept (`WorkViewDef.kept`).
      expect(editor()).not.toBe(before);
    } finally {
      outside.remove();
    }
  });
});
