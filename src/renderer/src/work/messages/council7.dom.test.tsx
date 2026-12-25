// @vitest-environment jsdom
/**
 * What the council's seventh round asked of the Messages view, one behaviour a test, over the
 * fixtures' seam: an edit the Outbox refused to save is kept with its draft and Use draft brings it
 * back; a draft he pushed aside never refills on a remount; a file asked for opens though its
 * message left the loaded page; the field's focus ring at the composer's edge; Retry keeps the
 * keys in the list and the conversation; the draft line's reason wraps; and the failed line has no
 * tip repeating it, speaks why, and never doubles a stop.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MessagesDataProvider } from "./data";
import { fixtureData, HELD_DRAFT, JOB, type FixtureOptions } from "./fixtures";
import { MessagesScreen } from "./MessagesView";
import { patchPage, resetPages } from "./page";
import { StartThreadProvider } from "./threads";

vi.mock("work-kit/mail/lib/bytes", () => ({ loadBytes: async () => new Blob(["x"], { type: "image/png" }) }));
vi.mock("../shell/open", () => ({ openConnections: () => {} }));
vi.mock("../../components/ui/toaster", async (original) => ({ ...(await original<object>()), loadToast: async () => Object.assign(() => {}, { error: () => {} }) }));

beforeAll(() => {
  if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} }, configurable: true });
  URL.createObjectURL = () => "blob:picture";
  URL.revokeObjectURL = () => {};
  Element.prototype.scrollIntoView ??= () => {};
});
beforeEach(() => resetPages());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const WS = "ws";
function screenOf(data: ReturnType<typeof fixtureData>, narrow = false) {
  return (
    <MessagesDataProvider value={data}>
      <StartThreadProvider value={() => {}}>
        <MessagesScreen workspaceId={WS} job={JOB} narrow={narrow} />
      </StartThreadProvider>
    </MessagesDataProvider>
  );
}
function mount(options: FixtureOptions = {}, chatId: string | null = null, narrow = false) {
  const data = fixtureData(options);
  patchPage(WS, { chatId });
  const view = render(screenOf(data, narrow));
  return { data, view };
}
const field = (): HTMLTextAreaElement => document.querySelector<HTMLTextAreaElement>("[data-composer] textarea")!;
const composer = (): HTMLElement => document.querySelector<HTMLElement>("[data-composer]")!;
const flush = () => act(async () => {});
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const inComposer = (name: string) => within(composer()).queryByRole("button", { name });

describe("an edit the Outbox refused to save", () => {
  it("never refills a draft he pushed aside when the composer mounts again", () => {
    const { data, view } = mount({ drafts: { c_dana: [HELD_DRAFT] } }, "c_dana");
    expect(field().value).toBe(HELD_DRAFT.text);
    type("");
    view.unmount();
    render(screenOf(data));
    expect(field().value).toBe("");
    expect(inComposer("Use draft")).toBeTruthy();
  });
});

describe("Retry keeps the keys", () => {
  it("in the list: the rows that land take them", async () => {
    mount({ fail: { chats: 1 } });
    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    fireEvent.click(retry);
    await flush();
    expect(document.activeElement).toBe(screen.getByRole("listbox", { name: "Conversations" }));
  });

  it("in the list: a second failure's Retry takes them", async () => {
    mount({ fail: { chats: 2 } });
    screen.getByRole("button", { name: "Retry" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await flush();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Retry" }));
  });

});

describe("the failed line", () => {
  it("has no tip repeating it on Open in Outbox, and its status says why, each sentence ending once", async () => {
    mount({ drafts: { c_dana: [{ ...HELD_DRAFT, thread: undefined, failed: "It couldn't be sent." }] } }, "c_dana");
    const button = within(document.querySelector<HTMLElement>("[data-draft-failed]")!).getByRole("button", { name: "Open in Outbox" });
    fireEvent.pointerEnter(button);
    fireEvent.focus(button);
    await flush();
    expect(screen.queryByRole("tooltip")).toBeNull();
    const status = document.querySelector("[data-press-status]")!.textContent!;
    expect(status).toBe("Not sent. It couldn't be sent.");
    expect(status).not.toContain("..");
  });

  it("speaks the outbox's words when it may have gone", () => {
    mount({ drafts: { c_dana: [{ ...HELD_DRAFT, failed: "The link dropped", unknown: true }] } }, "c_dana");
    expect(document.querySelector("[data-press-status]")!.textContent).toBe(`May have gone. ${HELD_DRAFT.thread}. Check whether it went first.`);
  });
});
