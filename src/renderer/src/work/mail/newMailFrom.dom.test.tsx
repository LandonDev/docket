// @vitest-environment jsdom
/**
 * A new mail in one job's Mail starts from that job's own account (newMailFrom.ts), whatever the
 * window's shared last-used key says, and a send in one job never moves another job's default.
 */
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MailAccount, OutboxActions, SaveArgs } from "work-kit/mail";
import { newMailFrom } from "./newMailFrom";

// Made-up accounts: a university one, two of another job, one of a third, none of a fourth.
const ACCOUNTS: MailAccount[] = [
  { id: "acc-home", address: "me@home.test", label: "Home", defaultSector: "life" },
  { id: "acc-uni", address: "me@uni.test", label: "Uni", defaultSector: "purdue", provider: "outlook-forwarded" },
  { id: "acc-studio-a", address: "a@studio.test", label: "Studio A", defaultSector: "cosmic" },
  { id: "acc-studio-b", address: "b@studio.test", label: "Studio B", defaultSector: "cosmic" },
];
const settings = vi.hoisted(() => ({ defaultAccountId: undefined as string | undefined }));

vi.mock("../../lib/connection", async (original) => ({
  ...(await original<object>()),
  registry: { linkOf: () => ({ request: async (_method: string, params: { id: string }) => ({ id: params.id, via: "owner" }) }) },
}));
vi.mock("work-kit/lifeos", () => ({
  createLifeosMailClient: () => ({
    useMailAccounts: () => ACCOUNTS,
    useMailSettings: () => settings,
    useOutboxActions: () => ({ save: async () => "ob_1" }) as unknown as OutboxActions,
  }),
}));

const { mailClientFor } = await import("./client");

/** The From a new mail starts on in `scope`'s Mail, with `selected` picked in the sidebar. */
function fromIn(scope: string, selected?: string): string | undefined {
  const client = mailClientFor("box", "https://lifeos.test", scope);
  return renderHook(() => client.useNewMailFrom?.(selected)).result.current;
}

async function sendFrom(scope: string, accountId: string): Promise<void> {
  const client = mailClientFor("box", "https://lifeos.test", scope);
  const actions = renderHook(() => client.useOutboxActions()).result.current;
  await actions.send({ message: { accountId, to: [], cc: [], bcc: [], subject: "", text: "", html: "", attachments: [], forwardParts: [] } } as unknown as SaveArgs);
}

beforeEach(() => {
  localStorage.clear();
  settings.defaultAccountId = undefined;
});

describe("newMailFrom", () => {
  it("takes the job's account, never another job's, before Settings and the shared last used", () => {
    expect(newMailFrom(ACCOUNTS, "purdue", undefined, undefined, "acc-home")).toBe("acc-uni");
    expect(newMailFrom(ACCOUNTS, "purdue", "acc-home", "acc-studio-a", "acc-home")).toBe("acc-uni");
  });

  it("among the job's accounts: the sidebar's pick, then the last sent here, then Settings, then the first", () => {
    expect(newMailFrom(ACCOUNTS, "cosmic", "acc-studio-b", "acc-studio-a", "acc-studio-a")).toBe("acc-studio-b");
    expect(newMailFrom(ACCOUNTS, "cosmic", undefined, "acc-studio-b", "acc-studio-a")).toBe("acc-studio-b");
    expect(newMailFrom(ACCOUNTS, "cosmic", undefined, undefined, "acc-studio-b")).toBe("acc-studio-b");
    expect(newMailFrom(ACCOUNTS, "cosmic", undefined, undefined, undefined)).toBe("acc-studio-a");
  });

  it("names none for a job with no account of its own, so the kit's rule stands", () => {
    expect(newMailFrom(ACCOUNTS, "ref", "acc-home", "acc-home", "acc-home")).toBeUndefined();
  });
});

describe("a job's mail client", () => {
  it("starts a new mail from the job's account though the window's shared last used names another", () => {
    localStorage.setItem("lifeos.compose.lastAccount", "acc-home");
    settings.defaultAccountId = "acc-home";
    expect(fromIn("purdue")).toBe("acc-uni");
  });

  it("lets the sidebar's pick win only when it is of this job", () => {
    expect(fromIn("cosmic", "acc-studio-b")).toBe("acc-studio-b");
    expect(fromIn("purdue", "acc-home")).toBe("acc-uni");
  });

  it("starts from the account he last sent from in that job, and a send in one job moves no other's", async () => {
    expect(fromIn("cosmic")).toBe("acc-studio-a");
    await sendFrom("cosmic", "acc-studio-b");
    expect(fromIn("cosmic")).toBe("acc-studio-b");
    await sendFrom("purdue", "acc-studio-a");
    expect(fromIn("cosmic")).toBe("acc-studio-b");
    expect(fromIn("purdue")).toBe("acc-uni");
  });

  it("names none for a job with no account, and the whole session's client has no such hook", () => {
    expect(fromIn("ref")).toBeUndefined();
    expect(mailClientFor("box", "https://lifeos.test", "all").useNewMailFrom).toBeUndefined();
  });
});
