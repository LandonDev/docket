// @vitest-environment jsdom
/**
 * After Publish: the poll's address with Copy and its QR code, and a mail to the people asked as a draft in the job's
 * Mail, sent by nothing here. With no public origin on any host there is no link at all.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workViewNow, workSwitch } from "../../lib/workSwitch";
import { POLL } from "./samples";
import { fakeHost, stand } from "./stand.test-support";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
const mail = vi.hoisted(() => ({ drafts: [] as { draft: unknown; workspaceId?: string }[] }));
vi.mock("../mail/mailto", async (original) => ({ ...(await original<object>()), writeMail: (draft: unknown, workspaceId?: string) => void mail.drafts.push({ draft, workspaceId }) }));
vi.mock("qrcode", () => ({ default: { toDataURL: async () => "data:image/png;base64,AAAA" } }));

const { ShareDialog, inviteMail } = await import("./ShareDialog");

beforeEach(() => {
  vi.setSystemTime(new Date(2026, 11, 14, 10));
  mail.drafts = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  workSwitch.reset();
});

function share(origin: string | null, path: string | null = "/p/k3Vq8xTz2LmN4cRw") {
  const { lifeos } = stand({ "meet:poll": POLL });
  const host = fakeHost((method) => (method === "work.meet.origin" ? { origin } : undefined));
  const onClose = vi.fn();
  render(<ShareDialog env="box" workspaceId="ws" sector="purdue" lifeos={lifeos} poll="poll_spring" path={path} onClose={onClose} />);
  return { host, onClose };
}

describe("sharing a poll", () => {
  it("gives the address on the public origin, with Copy and the QR code", async () => {
    const write = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText: write } });
    share("https://meet.example.com");
    expect(screen.getByRole("heading", { name: "The poll is open" })).toBeTruthy();
    expect(await screen.findByText("meet.example.com/p/k3Vq8xTz2LmN4cRw")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(write).toHaveBeenCalledWith("https://meet.example.com/p/k3Vq8xTz2LmN4cRw");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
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
    expect(await screen.findByText("meet.example.com/p/k3Vq8xTz2LmN4cRw")).toBeTruthy();
  });

  it("offers no link, no QR and no mail while no host has a public origin", async () => {
    const { host } = share(null);
    expect(await screen.findByText("The public address for meeting pages is not set up on any computer.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
    expect(screen.queryByRole("button", { name: "QR code" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Draft mail" })).toBeNull();
    expect(host.asked.map((a) => a.method)).toEqual(["work.meet.origin"]);
  });

  it("writes the mail from his title and the address, never a visitor's words", () => {
    const made = inviteMail({ title: "Budget review", invitees: [{ name: "Dana Lee", email: "dana.lee@example.com", must: true }], zone: "America/Chicago" }, "https://meet.example.com/p/x");
    expect(made).toEqual({ to: ["dana.lee@example.com"], subject: "Budget review", body: "When are you free for Budget review? Mark the times that work for you:\n\nhttps://meet.example.com/p/x" });
  });
});
