// @vitest-environment jsdom
/**
 * The mail canvas when LifeOS does not answer, and how it draws a draft read
 * only (docs/DESIGN.md "The canvas pane", Mail): the state line says the
 * failure once, the draft last read stays, and nothing pulses forever; an
 * agent's rewrite reads as taken and new words a space apart; the Mail row's
 * unread fact.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CanvasItem } from "@shared/work";
import type { CanvasShell, StatusLine } from "../canvas/kind";

const lifeos = vi.hoisted(() => ({
  state: "unreachable" as string,
  withheld: false,
  doc: null as unknown,
  proposed: null as unknown,
  reopen: null as unknown as ReturnType<typeof vi.fn>,
  // The editing view's part that throws, and the draft's own read once it has.
  mailboxThrows: null as Error | null,
  read: null as unknown,
  readFails: null as Error | null,
}));
vi.mock("../shell/lifeos", async (original) => {
  lifeos.reopen = vi.fn(async () => undefined);
  return {
    ...(await original<typeof import("../shell/lifeos")>()),
    useLifeosSession: (environmentId: string, sector: unknown) => ({ environmentId, sector, client: lifeos.state === "connected" ? { url: "https://lifeos.test" } : null, state: lifeos.state, ...(lifeos.withheld ? { withheld: true } : {}) }),
    reopenLifeos: (...args: unknown[]) => lifeos.reopen(...args),
  };
});
// A connected LifeOS, as far as the canvas reads it: the draft, the rewrite waiting in it, and the mailbox as a stand-in.
vi.mock("convex/react", () => ({
  ConvexProvider: ({ children }: { children: unknown }) => children,
  useConvex: () => ({
    mutation: vi.fn(),
    query: async () => {
      if (lifeos.readFails) throw lifeos.readFails;
      return lifeos.read;
    },
  }),
  useQuery: () => (lifeos.proposed ? { row: { proposed: lifeos.proposed } } : { row: {} }),
}));
vi.mock("work-kit/mail", async (original) => ({
  ...(await original<object>()),
  Mailbox: () => {
    if (lifeos.mailboxThrows) throw lifeos.mailboxThrows;
    return (
      <div data-testid="mailbox">
        <p className="text-sm">The mail it answers</p>
      </div>
    );
  },
  MailClientProvider: ({ children }: { children: unknown }) => children,
  MailKitProvider: ({ children }: { children: unknown }) => children,
  useMailClient: () => ({ useComposeDoc: () => lifeos.doc, useMailAccounts: () => [] }),
}));
vi.mock("./kit", () => ({ tempcodeMailKit: {} }));
vi.mock("./client", async (original) => ({ ...(await original<typeof import("./client")>()), mailClientFor: () => ({}) }));
// The real store under the one hook this test answers: a mail's attachment opens in its canvas kind, and the PDF kind's module reads sessionStore.
vi.mock("../../lib/tcserver/store", async (original) => ({ ...(await original<typeof import("../../lib/tcserver/store")>()), useSessionMeta: () => ({ workspaceId: "w1" }) }));
vi.mock("../../lib/tcserver/workspaces", () => ({ useWorkspaces: () => [{ id: "w1", sector: "unify" }], useProjects: () => [] }));

const { Body, Letter, keepRead, resetLastRead } = await import("./MailCanvas");
// The stylesheet as it ships, read from disk: the test's CSS handling would hand an import an empty string.
const MAIL_CSS = readFileSync(resolve(__dirname, "mail.css"), "utf8");
const { unreadOf } = await import("./facts");
const { View: MailAct } = await import("./MailAct");

afterEach(() => {
  cleanup();
  resetLastRead();
  lifeos.doc = null;
  lifeos.proposed = null;
  lifeos.mailboxThrows = null;
  lifeos.read = null;
  lifeos.readFails = null;
});

const ITEM = { id: "m1", sessionId: "t1", kind: "mail", title: "Re: Invoice 1042" } as CanvasItem;
const SOURCE = { at: "lifeos", table: "outbox", id: "ob_1" } as const;
const WORDS = { subject: "Re: Invoice 1042", text: "Hi Marisol,\n\nInvoice 1042 is attached again.", to: [{ name: "Marisol Rivera", address: "marisol@riveradental.com" }] };

function body() {
  const lines: (StatusLine | null)[] = [];
  const shell = { statusLine: (line: StatusLine | null) => void lines.push(line), review: () => {} } as unknown as CanvasShell;
  const view = render(<Body item={ITEM} source={SOURCE} env="box" state={undefined} setState={() => {}} shell={shell} />);
  return { ...view, lines };
}

describe("the mail canvas with LifeOS unreachable", () => {
  it("says so once on the state line, and keeps the draft last read, read only", () => {
    lifeos.state = "unreachable";
    keepRead("ob_1", WORDS);
    const { container, lines } = body();
    expect(lines.at(-1)).toMatchObject({ tone: "failed", word: "LifeOS did not answer", action: { label: "Retry" } });
    expect(screen.getByText(/Invoice 1042 is attached again/)).toBeTruthy();
    expect(screen.getByText("To Marisol Rivera")).toBeTruthy();
    expect(container.querySelector("[aria-busy], [data-slot=skeleton]")).toBeNull();
    // Read only: nothing to type in.
    expect(container.querySelector("input, textarea, [contenteditable=true]")).toBeNull();
  });

  it("retries the host's status and this sector's session, not a watch the host already has; a retry that fails leaves the line", async () => {
    lifeos.state = "unreachable";
    const { lines } = body();
    const run = lines.at(-1)!.action!.run;
    await run();
    expect(lifeos.reopen).toHaveBeenCalledWith("box", "unify");
    lifeos.reopen.mockRejectedValueOnce(new Error("The host is not connected"));
    await expect(Promise.resolve(run())).resolves.toBeUndefined();
  });

  it("says why it cannot read, once, with the one press that can help: Sign in for signed out or refused, Open Settings for Work off, Show the code for a sign-in waiting", () => {
    const said = { off: ["Work is off on this host", "Open Settings"], "signed-out": ["Not signed in to LifeOS", "Sign in"], pairing: ["The LifeOS sign-in waits for your approval", "Show the code"], refused: ["LifeOS refused this host's sign-in", "Sign in"] };
    for (const [state, [words, press]] of Object.entries(said)) {
      lifeos.state = state;
      const view = body();
      expect(screen.getAllByText(words!), state).toHaveLength(1);
      expect(view.lines.at(-1), state).toBeNull();
      expect(screen.queryAllByRole("button").map((b) => b.textContent), state).toEqual(press ? [press] : []);
      view.unmount();
    }
  });

  /** Council round 5 (Sol P1, Opus P2): a computer the host keeps LifeOS from was offered a Retry that cannot help. */
  it("on a computer kept from LifeOS says so with no press and no red line: asking again cannot help", () => {
    lifeos.state = "unreachable";
    lifeos.withheld = true;
    const { lines } = body();
    expect(lines.at(-1)).toBeNull();
    expect(screen.getByText("This computer cannot read LifeOS through this host")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    lifeos.withheld = false;
  });

  it("says where the draft is kept while LifeOS is silent: in LifeOS, never \"there\"", () => {
    lifeos.state = "unreachable";
    const { lines } = body();
    expect(lines.at(-1)).toMatchObject({ detail: "The draft is kept in LifeOS" });
  });

  it("with no copy read, draws nothing under the line rather than loading forever", () => {
    lifeos.state = "unreachable";
    const { container } = body();
    expect(container.innerHTML).toBe("");
  });

  it("still loads while LifeOS is being reached", () => {
    lifeos.state = "connecting";
    const { container, lines } = body();
    expect(lines.at(-1)).toBeNull();
    expect(container.innerHTML).not.toBe("");
  });

  it("names the wait once, in the body's place with no press, while its host says LifeOS is connecting", async () => {
    // Council round 11 (Sol Mail 1, P2): a known wait is a named line, never bones alone.
    const { registry } = await import("../../lib/connection");
    const { resetLifeos, setLifeosStatus } = await import("../shell/lifeos");
    vi.spyOn(registry, "environment").mockReturnValue({ id: "box", name: "The box" } as never);
    try {
      lifeos.state = "connecting";
      setLifeosStatus("box", { lifeos: { state: "connecting" }, keys: [] } as never);
      const { container, lines } = body();
      expect(lines.at(-1)).toBeNull();
      expect(container.querySelector("[data-lifeos-waits]")!.textContent).toBe("LifeOS is still connecting on the box");
      // A wait, not a fault (R1-B6): its words are muted, never the foreground title a down state takes.
      expect(container.querySelector("[data-lifeos-waits] [data-slot=empty-description]")!.textContent).toBe("LifeOS is still connecting on the box");
      expect(container.textContent!.split("LifeOS is still connecting").length - 1).toBe(1);
      expect(screen.queryByLabelText("Loading the mail")).toBeNull();
      expect(container.querySelectorAll("button")).toHaveLength(0);
    } finally {
      resetLifeos();
      vi.restoreAllMocks();
    }
  });
});

describe("a waiting rewrite", () => {
  it("takes only the composer's place: the mail it answers stays above it", () => {
    lifeos.state = "connected";
    lifeos.doc = { status: "draft", message: { ...WORDS, text: "myself.", threadId: "mt_1" } };
    lifeos.proposed = { text: "my own address." };
    const { container } = body();
    const mailbox = screen.getByTestId("mailbox");
    const rewrite = container.querySelector("[data-mail-rewrite]")!;
    expect(rewrite.textContent).toContain("my own address.");
    // The answered mail first, the rewrite under it.
    expect(mailbox.compareDocumentPosition(rewrite) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps the canvas's own 14px words out of mail.css's 13px step, which is work-kit's chrome alone", () => {
    const style = document.createElement("style");
    style.textContent = MAIL_CSS;
    document.head.append(style);
    try {
      lifeos.state = "connected";
      lifeos.doc = { status: "draft", message: { ...WORDS, text: "myself.", threadId: "mt_1" } };
      lifeos.proposed = { text: "my own address." };
      const { container } = body();
      expect(getComputedStyle(screen.getByText("The mail it answers")).fontSize).toBe("13px");
      const words = container.querySelector("[data-mail-rewrite] .text-sm") as HTMLElement;
      expect(words.textContent).toContain("my own address.");
      expect(getComputedStyle(words).fontSize).not.toBe("13px");
    } finally {
      style.remove();
    }
  });

  it("on a new mail, with nothing answered, is the whole body", () => {
    lifeos.state = "connected";
    lifeos.doc = { status: "draft", message: { ...WORDS, text: "myself." } };
    lifeos.proposed = { text: "my own address." };
    const { container } = body();
    expect(screen.queryByTestId("mailbox")).toBeNull();
    expect(container.querySelector("[data-mail-rewrite]")).toBeNull();
    expect(container.textContent).toContain("my own address.");
  });
});

/**
 * 1.0.410: a reply a child thread drafted with LifeOS's draft_mail opened beside its master as "Couldn't open this
 * file" with nothing under it: a part of the editing view threw, and the pane's boundary took the whole item.
 */
describe("a draft whose editing view fails", () => {
  const REPLY = { ...WORDS, text: "Two long tables by the stage will do.", threadId: "mt_1", cc: [{ name: "Sam Ortiz", address: "sam@example.org" }] };

  it("stays on screen read only, To, Cc and words, with the reason and Retry on the state line", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    lifeos.state = "connected";
    lifeos.doc = { status: "draft", message: REPLY };
    lifeos.read = { row: { message: REPLY } };
    lifeos.mailboxThrows = new TypeError("Cannot read properties of undefined (reading 'parts')");
    const { container, lines } = body();
    expect(await screen.findByText(/Two long tables by the stage will do/)).toBeTruthy();
    expect(screen.getByText("To Marisol Rivera")).toBeTruthy();
    expect(screen.getByText("Cc Sam Ortiz")).toBeTruthy();
    expect(container.querySelector("[data-canvas-failed]")).toBeNull();
    expect(container.querySelector("input, textarea, [contenteditable=true]")).toBeNull();
    expect(lines.at(-1)).toMatchObject({ tone: "failed", word: "Couldn't open the draft to edit", detail: "Something in this viewer failed. Retry, or close the tab and open it again.", action: { label: "Retry" } });
    expect(container.textContent).not.toContain("Cannot read");
    // Retry tries the editing view again: once it draws, the line goes.
    lifeos.mailboxThrows = null;
    await act(async () => lines.at(-1)!.action!.run());
    expect(await screen.findByTestId("mailbox")).toBeTruthy();
    expect(lines.at(-1)).toBeNull();
    quiet.mockRestore();
  });

  it("says a read LifeOS refused as LifeOS not answering, never its function or request id", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    lifeos.state = "connected";
    lifeos.doc = { status: "draft", message: REPLY };
    lifeos.read = { row: { message: REPLY } };
    lifeos.mailboxThrows = new Error("[CONVEX Q(mail:thread)] [Request ID: 3f1c0a9e2b7d4c55] Server Error\n  Called by client");
    const { lines } = body();
    await screen.findByText(/Two long tables by the stage will do/);
    expect(lines.at(-1)).toMatchObject({ detail: "LifeOS could not answer. Try again in a moment." });
    quiet.mockRestore();
  });

  it("with no draft LifeOS can give, is the mail's own failure with its reason, never a file's", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    lifeos.state = "connected";
    lifeos.doc = { status: "draft", message: REPLY };
    lifeos.mailboxThrows = new TypeError("Cannot read properties of undefined (reading 'parts')");
    lifeos.readFails = new Error("[CONVEX Q(compose:get)] [Request ID: 77aa] Server Error");
    const { container, lines } = body();
    const failed = await waitFor(() => {
      const found = container.querySelector("[data-canvas-failed]");
      if (!found) throw new Error("no failure drawn yet");
      return found;
    });
    expect(failed.querySelector("[data-slot=empty-title]")!.textContent).toBe("Couldn't open this mail");
    expect(failed.querySelector("[data-slot=empty-description]")!.textContent).toBe("LifeOS could not answer. Try again in a moment.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    // Said once, in the body's place: no red line over it.
    expect(lines.at(-1)).toBeNull();
    quiet.mockRestore();
  });

  it("a draft discarded since says it is gone", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    lifeos.state = "connected";
    lifeos.doc = { status: "draft", message: REPLY };
    lifeos.mailboxThrows = new TypeError("boom");
    lifeos.read = null;
    body();
    expect(await screen.findByText("This draft is gone")).toBeTruthy();
    quiet.mockRestore();
  });
});

describe("mail.css's focus", () => {
  // Council round 5, sitting B (Sol, Mail 2): work-kit's buttons (Filter, Cc) drew their ring shadow beside the outline
  // every button takes, two rings on one stop.
  it("leaves work-kit's buttons in Mail's kit chrome the one outline, their ring shadow off", () => {
    const rule = /\.tc-mail\[data-mail-kit\] button:focus-visible,\s*\.tc-mail \[data-mail-kit\] button:focus-visible\s*\{\s*--tw-ring-shadow: 0 0 transparent;\s*\}/;
    expect(MAIL_CSS).toMatch(rule);
  });
});

describe("mail.css outside Mail", () => {
  it("steps work-kit's own popups to 13px and leaves TempCode's dialogs at their own size, whatever was opened first", async () => {
    const { Dialog: TcDialog, DialogContent: TcContent, DialogTitle: TcTitle } = await import("../../components/ui/dialog");
    const { Dialog: KitDialog, DialogContent: KitContent, DialogTitle: KitTitle } = await import("work-kit/ui/dialog");
    const style = document.createElement("style");
    style.textContent = MAIL_CSS;
    document.head.append(style);
    try {
      render(
        <>
          <TcDialog open>
            <TcContent>
              <TcTitle>House rule</TcTitle>
              <p className="text-sm">A house rule's evidence</p>
            </TcContent>
          </TcDialog>
          <KitDialog open>
            <KitContent>
              <KitTitle>Mail settings</KitTitle>
              <p className="text-sm">A row in Mail's settings</p>
            </KitContent>
          </KitDialog>
        </>,
      );
      const ours = await screen.findByText("A house rule's evidence");
      const kits = await screen.findByText("A row in Mail's settings");
      // The mark the rule keys on is work-kit's own, set on its pop-ups and never on TempCode's.
      expect(kits.closest("[data-slot=dialog-content]")!.hasAttribute("data-work-kit")).toBe(true);
      expect(ours.closest("[data-slot=dialog-content]")!.hasAttribute("data-work-kit")).toBe(false);
      expect(getComputedStyle(kits).fontSize).toBe("13px");
      expect(getComputedStyle(ours).fontSize).not.toBe("13px");
    } finally {
      style.remove();
    }
  });
});

describe("a draft read only", () => {
  it("draws taken words then new ones a space apart, and the subject only when the rewrite changes it", () => {
    const { container, rerender } = render(<Letter draft={{ ...WORDS, text: "myself." }} proposed={{ text: "my own address." }} />);
    expect(container.querySelector("h2")).toBeNull();
    const inserted = container.querySelector(".bg-\\(--add-bg\\)")!;
    expect(inserted.previousElementSibling?.className).toContain("line-through");
    expect(inserted.className).toContain("ms-1.5");
    rerender(<Letter draft={WORDS} proposed={{ subject: "Invoice 1042, again" }} />);
    expect(container.querySelector("h2")).not.toBeNull();
  });

  it("names a new mail on its way or gone, and keeps its words", () => {
    render(<Letter draft={WORDS} lead="Sent to" />);
    expect(screen.getByText("Sent to Marisol Rivera")).toBeTruthy();
    expect(screen.getByText(/Invoice 1042 is attached again/)).toBeTruthy();
  });
});

describe("the Mail row", () => {
  it("counts unread threads across the accounts, and says nothing at none", () => {
    expect(unreadOf([{ count: 2 }, { count: 1 }])).toBe("3");
    expect(unreadOf([{ count: 0 }])).toBeNull();
    expect(unreadOf([])).toBeNull();
  });
});

describe("a held mail's files", () => {
  it("are the design system's attachment, one per file", () => {
    const payload = { message: { kind: "mail", to: [{ address: "a@b.co" }], cc: [], bcc: [], subject: "Hi", text: "Words", attachments: [{ name: "Invoice-1042.pdf" }] } };
    const { container } = render(<MailAct item={{ payload } as never} env="box" />);
    const file = container.querySelector("[data-slot=attachment]")!;
    expect(file.getAttribute("data-size")).toBe("sm");
    expect(file.textContent).toBe("Invoice-1042.pdf");
  });
});
