// @vitest-environment jsdom
/**
 * After Publish: the poll's address with Copy and its QR code, and a mail to the people asked as a draft in the job's
 * Mail, sent by nothing here. With no public origin on any host there is no link at all.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workViewNow, workSwitch } from "../../lib/workSwitch";
import { POLL } from "./samples";
import { fakeHost, stand } from "./stand.test-support";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
const mail = vi.hoisted(() => ({ drafts: [] as { draft: unknown; workspaceId?: string }[] }));
vi.mock("../mail/mailto", async (original) => ({ ...(await original<object>()), writeMail: (draft: unknown, workspaceId?: string) => void mail.drafts.push({ draft, workspaceId }) }));
vi.mock("qrcode", () => ({ default: { toDataURL: async () => "data:image/png;base64,AAAA" } }));

const { ShareDialog, inviteMail, mailWords } = await import("./ShareDialog");

beforeEach(() => {
  vi.setSystemTime(new Date(2026, 11, 14, 10));
  mail.drafts = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  workSwitch.reset();
});

function share(origin: string | null, path: string | null = "/p/k3Vq8xTz2LmN4cRw", poll: unknown = POLL) {
  const { lifeos } = stand({ "meet:poll": poll });
  const host = fakeHost((method) => (method === "work.meet.origin" ? { origin } : undefined));
  const onClose = vi.fn();
  render(<ShareDialog env="box" workspaceId="ws" sector="purdue" lifeos={lifeos} poll="poll_spring" path={path} onClose={onClose} />);
  return { host, onClose };
}

/** The address as drawn: its parts between slashes, each kept whole. */
const words = (): string | undefined => document.querySelector("[data-address-words]")?.textContent ?? undefined;

describe("sharing a poll", () => {
  it("keeps Copied for 1.5 s after the last press: a second press starts the time again", async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } });
    share("https://meet.example.com");
    await waitFor(() => expect(words()).toBeTruthy());
    vi.useRealTimers();
    vi.useFakeTimers({ now: new Date(2026, 11, 14, 10) });
    fireEvent.click(screen.getByRole("button", { name: "Copy the poll's address" }));
    await act(async () => {});
    expect(screen.getByRole("button", { name: "Copied the poll's address" })).toBeTruthy();
    await act(async () => void vi.advanceTimersByTime(1000));
    fireEvent.click(screen.getByRole("button", { name: "Copied the poll's address" }));
    await act(async () => {});
    await act(async () => void vi.advanceTimersByTime(1000));
    expect(screen.getByRole("button", { name: "Copied the poll's address" })).toBeTruthy();
    await act(async () => void vi.advanceTimersByTime(600));
    expect(screen.getByRole("button", { name: "Copy the poll's address" })).toBeTruthy();
  });

  it("offers no mail asking people to mark their times once the poll takes no answers", async () => {
    share("https://meet.example.com", null, { ...POLL, state: "closed" });
    await waitFor(() => expect(words()).toBe("meet.example.com/p/k3Vq8xTz2LmN4cRw"));
    expect(screen.queryByRole("button", { name: "Draft mail" })).toBeNull();
    cleanup();
    share("https://meet.example.com", null, POLL);
    expect(await screen.findByRole("button", { name: "Draft mail" })).toBeTruthy();
  });

  it("gives the address on the public origin, with Copy and the QR code", async () => {
    const write = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText: write } });
    share("https://meet.example.com");
    expect(screen.getByRole("heading", { name: "The poll is open" })).toBeTruthy();
    await waitFor(() => expect(words()).toBe("meet.example.com/p/k3Vq8xTz2LmN4cRw"));
    // It breaks at a slash: each part between them is an inline block, whole while it fits the column, wrapping
    // inside itself only when it is wider (the layout decides, never a count of characters).
    const PART = "inline-block max-w-full align-top [overflow-wrap:anywhere]";
    expect([...document.querySelectorAll("[data-address-words] > [data-address-part]")].map((p) => [p.textContent, p.className])).toEqual([
      ["meet.example.com", PART],
      ["p", PART],
      ["k3Vq8xTz2LmN4cRw", PART],
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Copy the poll's address" }));
    expect(write).toHaveBeenCalledWith("https://meet.example.com/p/k3Vq8xTz2LmN4cRw");
    expect(await screen.findByRole("button", { name: "Copied the poll's address" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "QR code" }));
    expect((await screen.findByRole("img", { name: "QR code for https://meet.example.com/p/k3Vq8xTz2LmN4cRw" })).getAttribute("src")).toContain("data:image/png");
  });

  it("drafts one mail to the people asked in the job's Mail, held for his Send, and sends nothing", async () => {
    const { onClose } = share("https://meet.example.com");
    expect(await screen.findByText("Mail the 6 people asked")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Draft mail" }));
    expect(mail.drafts).toHaveLength(1);
    const { draft, workspaceId } = mail.drafts[0]! as { draft: { to: string[]; subject: string; body: string }; workspaceId: string };
    expect(workspaceId).toBe("ws");
    expect(draft.to).toEqual(POLL.invitees.map((p) => p.email));
    expect(draft.subject).toBe("Spring planning call");
    expect(draft.body).toContain("https://meet.example.com/p/k3Vq8xTz2LmN4cRw");
    expect(draft.body).toContain("It closes Fri.");
    expect(workViewNow()).toEqual({ workspaceId: "ws", view: "mail" });
    expect(onClose).toHaveBeenCalled();
  });

  it("reads the address from the poll itself when Share is pressed on its report", async () => {
    share("https://meet.example.com", null);
    expect(screen.getByRole("heading", { name: "Share" })).toBeTruthy();
    await waitFor(() => expect(words()).toBe("meet.example.com/p/k3Vq8xTz2LmN4cRw"));
  });

  it("offers no link, no QR and no mail while no host has a public origin", async () => {
    const { host } = share(null);
    expect(await screen.findByText("No computer has a public address for meeting pages.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Cop(y|ied) / })).toBeNull();
    expect(screen.queryByRole("button", { name: "QR code" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Draft mail" })).toBeNull();
    expect(host.asked.map((a) => a.method)).toEqual(["work.meet.origin"]);
  });

  it("says the link could not be read, with Retry, when the host has an address but LifeOS did not answer", async () => {
    share("https://meet.example.com", null, () => {
      throw new Error("LifeOS is not answering");
    });
    await waitFor(() => expect(document.querySelector('[data-meet-missing="read"]')).not.toBeNull(), { timeout: 3000 });
    const line = document.querySelector<HTMLElement>('[data-meet-missing="read"]')!;
    // The state is the title; the line is LifeOS's reason alone, beside Retry.
    expect(screen.getByRole("heading", { name: "The link could not be read" })).toBeTruthy();
    expect(line.textContent).toBe("LifeOS is not answeringRetry");
    expect(within(line).getByRole("button", { name: "Retry" })).toBeTruthy();
    // Never the line for a host with no address: this one has one.
    expect(screen.queryByText("No computer has a public address for meeting pages.")).toBeNull();
  });

  it("says a poll that is gone is gone", async () => {
    share("https://meet.example.com", null, null);
    expect(await screen.findByRole("heading", { name: "This poll is gone" })).toBeTruthy();
    expect(screen.getByText("Its link no longer opens.")).toBeTruthy();
    expect(screen.queryByText("No computer has a public address for meeting pages.")).toBeNull();
  });

  it("says the address could not be checked when a host did not answer, and Retry asks the hosts again", async () => {
    let answer: Promise<{ origin: string }> | undefined;
    let found = (_: { origin: string }) => {};
    const { lifeos } = stand({ "meet:poll": POLL });
    const host = fakeHost((method) => (method === "work.meet.origin" ? answer : undefined));
    render(<ShareDialog env="box" workspaceId="ws" sector="purdue" lifeos={lifeos} poll="poll_spring" path={null} onClose={() => {}} />);
    expect(await screen.findByRole("heading", { name: "The address could not be checked" })).toBeTruthy();
    // Not the setup line: no host said it has none.
    expect(screen.queryByText("No computer has a public address for meeting pages.")).toBeNull();
    const line = document.querySelector<HTMLElement>('[data-meet-missing="hosts"]')!;
    expect(line.textContent).toBe("A computer did not answer.Retry");
    answer = new Promise((done) => (found = done));
    fireEvent.click(within(line).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(host.asked.filter((a) => a.method === "work.meet.origin")).toHaveLength(2));
    // While the hosts are asked again the title keeps the last answer, never "Share" over the bones.
    expect(screen.getByRole("heading", { name: "The address could not be checked" })).toBeTruthy();
    found({ origin: "https://meet.example.com" });
    await waitFor(() => expect(words()).toBe("meet.example.com/p/k3Vq8xTz2LmN4cRw"));
    expect(screen.getByRole("heading", { name: "Share" })).toBeTruthy();
  });

  it.each([
    [1, "Mail Dana Lee"],
    [2, "Mail the 2 people asked"],
    [50, "Mail the 50 people asked"],
  ])("says the mail line for %i asked as \"%s\"", (n, words) => {
    expect(mailWords(Array.from({ length: n }, (_, i) => ({ name: i ? `Person ${i}` : "Dana Lee" })))).toBe(words);
  });

  it("writes the mail from his title and the address, never a visitor's words", () => {
    const made = inviteMail({ title: "Budget review", invitees: [{ name: "Dana Lee", email: "dana.lee@example.com", must: true }], zone: "America/Chicago" }, "https://meet.example.com/p/x");
    expect(made).toEqual({ to: ["dana.lee@example.com"], subject: "Budget review", body: "When are you free for Budget review? Mark the times that work for you:\n\nhttps://meet.example.com/p/x" });
  });
});
