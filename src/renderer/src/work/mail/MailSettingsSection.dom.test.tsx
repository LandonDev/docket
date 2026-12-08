// @vitest-environment jsdom
/** Settings → Mail: mail's settings in the page's own sections over work-kit's client, and the page when LifeOS is down. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MailClientProvider, type MailView } from "work-kit/mail";
import { corpusSignatures, corpusThreads, createFixtureMailClient } from "work-kit/mail/fixtures";

const lifeos = vi.hoisted(() => ({
  state: { environmentId: "local", sector: null, client: null as unknown, state: "signed-out", withheld: undefined as true | undefined },
  status: { lifeos: { state: "signed-out" } } as { lifeos: { state: string } } | null,
  unanswered: false,
  reopen: vi.fn(async () => {}),
  refresh: vi.fn(async () => {}),
}));
vi.mock("../shell/lifeos", async (real) => ({
  sessionFailure: ((await real()) as typeof import("../shell/lifeos")).sessionFailure,
  lifeosHostName: ((await real()) as typeof import("../shell/lifeos")).lifeosHostName,
  useLifeosSession: () => lifeos.state,
  useLifeosStatus: () => lifeos.status,
  useLifeosUnanswered: () => lifeos.unanswered,
  reopenLifeos: lifeos.reopen,
  refreshLifeos: lifeos.refresh,
}));
const link = vi.hoisted(() => ({ transport: "open" }));
vi.mock("../../lib/connection", () => ({ useEnvironmentStatus: () => link, registry: { environment: () => ({ name: "the box" }), retry: vi.fn(), statusOf: () => link, subscribe: () => () => {} } }));

const requestSettings = vi.hoisted(() => vi.fn());
vi.mock("../../lib/monaco/debugTab", () => ({ requestSettings }));
// The sign-in dialog the line's press opens in place (its own chunk, DownSignIn.tsx).
vi.mock("../shell/settings", () => ({ SignInDialog: () => <div role="dialog" aria-label="Sign in to LifeOS" /> }));

const confirm = vi.hoisted(() => ({ answer: true, asked: [] as { title: string }[] }));
vi.mock("../../chrome/ConfirmDialog", async (original) => ({
  ...(await original<object>()),
  confirmAction: async (request: { title: string; run?: () => Promise<void> }) => {
    confirm.asked.push(request);
    if (confirm.answer && request.run) await request.run();
    return confirm.answer;
  },
}));
vi.mock("../../components/choice-select", async () => await import("../../components/choice-select-body"));
// The signature's editor is work-kit's, tested there: jsdom lays out no text for it.
vi.mock("work-kit/mail", async (original) => ({ ...(await original<object>()), MailEditor: () => <div data-editor="" /> }));
// The grants' row is Work's page's own, tested there (work/shell/WorkPageSends.dom.test.tsx).
vi.mock("../shell/WorkPageSends", () => ({ GrantsRow: () => null }));

// The kit's toasts, their actions kept so a test can press Undo.
const toasts = vi.hoisted(() => ({ actions: [] as { label: string; onClick: () => void }[] }));
vi.mock("../../components/ui/toaster", () => ({
  loadToast: async () => Object.assign((_words: unknown, options?: { action?: { label: string; onClick: () => void } }) => void (options?.action && toasts.actions.push(options.action)), { error: () => undefined }),
}));

const { MailSettingsBody, Section } = await import("./MailSettingsSection");

afterEach(cleanup);

/**
 * The fixture client with its settings, views' and host's writes seen, and refused on asking. `host` adds a domain
 * LifeOS hosts with two mailboxes (work-kit's host fixtures); `views` gives the client views.
 */
function watched(senders?: string[], extra: { host?: boolean; views?: MailView[] } = {}) {
  const client = createFixtureMailClient({ write: async ({ run }) => run(), instant: true, threads: corpusThreads(), signatures: corpusSignatures, ...(senders ? { settings: { pictures: "ask" as const } } : {}), ...extra });
  const calls: [string, ...unknown[]][] = [];
  const box = { refuse: false };
  const seen = <T extends object>(real: T): T =>
    Object.fromEntries(
      Object.entries(real).map(([name, act]) => [
        name,
        async (...args: unknown[]) => {
          calls.push([name, ...args]);
          if (box.refuse) throw new Error("refused");
          return (act as (...a: unknown[]) => Promise<unknown>)(...args);
        },
      ]),
    ) as T;
  const actions = seen(client.useSettingsActions());
  const views = client.useViewActions ? seen(client.useViewActions()) : undefined;
  const host = client.useHostActions ? seen(client.useHostActions()) : undefined;
  return {
    client: Object.assign(Object.create(client), {
      useSettingsActions: () => actions,
      ...(views && { useViewActions: () => views }),
      ...(host && { useHostActions: () => host }),
      ...(senders ? { useImageSenders: () => senders } : {}),
    }) as typeof client,
    calls,
    box,
  };
}

function drawn(client: ReturnType<typeof watched>["client"]) {
  return render(
    <MailClientProvider client={client}>
      <MailSettingsBody />
    </MailClientProvider>,
  );
}

async function choose(trigger: HTMLElement, name: string) {
  await act(async () => fireEvent.click(trigger));
  const option = await screen.findByRole("option", { name });
  await act(async () => {
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.click(option);
  });
}

describe("Settings → Mail", () => {
  it("draws mail's settings in the page's own sections and rows, named by the map, with no title of the kit's own", async () => {
    const { client } = watched();
    render(
      <MailClientProvider client={client}>
        <MailSettingsBody />
      </MailClientProvider>,
    );
    await waitFor(() => expect(screen.getByRole("region", { name: "Writing" })).toBeTruthy());
    for (const group of ["Writing", "Reading", "Signatures", "Accounts"]) expect(screen.getByRole("region", { name: group }).getAttribute("data-slot")).toBe("page-section");
    for (const id of ["mail.from", "mail.replies", "mail.undo", "mail.pictures", "mail.density", "mail.markRead", "mail.signatures", "mail.accounts"]) expect(document.querySelector(`[data-setting="${id}"]`), id).toBeTruthy();
    expect(screen.queryByText("Mail")).toBeNull();
    expect(document.querySelector("[data-mail-settings]")).toBeNull();
  });

  it("names an account's signatures in quotes, so a name never reads as a claim", async () => {
    const { accountWords } = await import("./MailSettingsSection");
    const sigs = [{ id: "s1", name: "Short", html: "Landon" }];
    expect(accountWords({ address: "a@b.c", signatureDefaults: [{ address: "a@b.c", newMail: "s1", reply: "s1" }] }, sigs)).toBe("“Short” on new mail and replies");
    expect(accountWords({ address: "a@b.c", provider: "outlook-forwarded" }, sigs)).toBe("Outlook adds its own signature");
    // A closed mailbox says only that: it sends nothing.
    expect(accountWords({ address: "a@b.c", closedAt: 1, signatureDefaults: [{ address: "a@b.c", newMail: "s1" }] }, sigs)).toBe("Closed");
  });

  it("holds all four sections' shape while LifeOS reads, and each open row ends in its chevron once read", async () => {
    const { client } = watched();
    const waiting = Object.assign(Object.create(client), { useMailSettings: () => undefined }) as typeof client;
    render(
      <MailClientProvider client={waiting}>
        <MailSettingsBody />
      </MailClientProvider>,
    );
    for (const group of ["Writing", "Reading", "Signatures", "Accounts"]) expect(screen.getByRole("region", { name: group }).querySelector("[data-slot=page-row-skeleton]")).toBeTruthy();
    cleanup();
    render(
      <MailClientProvider client={client}>
        <MailSettingsBody />
      </MailClientProvider>,
    );
    const row = await waitFor(() => document.querySelector<HTMLElement>("[data-signature]")!);
    expect(row.querySelector("[data-slot=open-cue]")).toBeTruthy();
  });

  it("writes a change at once and puts it back with LifeOS's reason when refused", async () => {
    const { client, calls, box } = watched();
    render(
      <MailClientProvider client={client}>
        <MailSettingsBody />
      </MailClientProvider>,
    );
    const undo = await screen.findByRole("combobox", { name: "Undo send" });
    await choose(undo, "30 seconds");
    await waitFor(() => expect(calls).toContainEqual(["update", { undoSeconds: 30 }]));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Undo send" }).textContent).toContain("30 seconds"));
    box.refuse = true;
    await choose(screen.getByRole("combobox", { name: "Mark as read" }), "Never");
    const row = document.querySelector<HTMLElement>('[data-setting="mail.markRead"]')!;
    await waitFor(() => expect(row.querySelector(".text-destructive")?.textContent).toBeTruthy());
    expect(screen.getByRole("combobox", { name: "Mark as read" }).textContent).not.toContain("Never");
  });

  it("opens the senders whose pictures always show in a dialog while pictures ask, each removed at one press", async () => {
    const { client, calls } = watched(["news@purdue.edu", "events@cosmicgames.com"]);
    render(
      <MailClientProvider client={client}>
        <MailSettingsBody />
      </MailClientProvider>,
    );
    expect((await screen.findByText("2 senders")).closest('[data-setting="mail.senders"]')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Pictures always show from" })));
    const dialog = await screen.findByRole("dialog");
    await act(async () => fireEvent.click(within(dialog).getAllByRole("button", { name: "Remove" })[0]!));
    expect(calls).toContainEqual(["disallowImages", "news@purdue.edu"]);
  });

  it("asks before deleting a signature, and deletes it only on Delete", async () => {
    const { client, calls } = watched();
    render(
      <MailClientProvider client={client}>
        <MailSettingsBody />
      </MailClientProvider>,
    );
    const first = corpusSignatures[0]!;
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: `Signature ${first.name}` })));
    confirm.answer = false;
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Delete…" })));
    expect(confirm.asked.at(-1)!.title).toBe(`Delete the signature “${first.name}”?`);
    expect(calls.some(([name]) => name === "removeSignature")).toBe(false);
    confirm.answer = true;
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Delete…" })));
    await waitFor(() => expect(calls).toContainEqual(["removeSignature", first.id]));
  });

  it("say signed out under the same heading, the computer named, with Sign in opening the sign-in dialog in place", async () => {
    render(<Section environmentId="local" />);
    const section = document.querySelector<HTMLElement>("[data-mail-down]")!;
    expect(screen.getByText("Not signed in to LifeOS on the box").textContent).toBe("Not signed in to LifeOS on the box");
    fireEvent.click(within(section).getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Sign in to LifeOS" })).toBeTruthy());
    expect(requestSettings).not.toHaveBeenCalled();
  });

  /** Sol round 2 P1: the signed-out line is for a host that says so; every other ended session says its own state. */
  const at = (state: string, status: string | null, withheld?: true) => {
    lifeos.state = { ...lifeos.state, state, withheld };
    lifeos.status = status ? { lifeos: { state: status } } : null;
  };
  afterEach(() => {
    at("signed-out", "signed-out");
    link.transport = "open";
    lifeos.unanswered = false;
  });

  it("say LifeOS did not answer in red with Retry, never signed out, when the host cannot reach it", () => {
    at("unreachable", "unreachable");
    render(<Section environmentId="local" />);
    expect(screen.queryByText(/^Not signed in to LifeOS/)).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("LifeOS did not answer the box");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(lifeos.reopen).toHaveBeenCalledWith("local", null);
  });

  it("say a JWT that went unanswered while the host says connected did not answer", () => {
    at("unreachable", "connected");
    render(<Section environmentId="local" />);
    expect(screen.getByRole("alert").textContent).toBe("LifeOS did not answer the box");
  });

  it("tell a computer the host keeps LifeOS from so, with no Sign in", () => {
    at("unreachable", "connected", true);
    render(<Section environmentId="local" />);
    expect(screen.getByText("This computer cannot read LifeOS through the box")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("draw bones while the host's status is on its way, and the host's name with Retry when it is not connected", () => {
    at("connecting", null);
    link.transport = "connecting";
    const first = render(<Section environmentId="local" />);
    expect(screen.getByLabelText("Loading")).toBeTruthy();
    expect(screen.queryByText(/^Not signed in to LifeOS/)).toBeNull();
    first.unmount();
    link.transport = "offline";
    render(<Section environmentId="local" />);
    expect(screen.getByText("The box is not connected")).toBeTruthy();
    // Council round 12 (the walk): Retry spins in place while the link tries; the line stays.
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByText("The box is not connected")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" }).querySelector("[data-busy]")).toBeTruthy();
  });

  /** Sol round 3 P1: a first status ask that timed out while the link stayed open is said, with Retry, never bones for good. */
  it("name the host that did not answer the status ask, in red with Retry that asks it again", () => {
    at("connecting", null);
    lifeos.unanswered = true;
    render(<Section environmentId="local" />);
    expect(screen.queryByLabelText("Loading")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("The box did not answer");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(lifeos.refresh).toHaveBeenCalledWith("local");
  });

  /** Council round 6 (Opus P3): on Settings → Work the switch is on the page; a press to the same page moved nothing. */
  it("say Work off with no press on the Work page, where the switch is", () => {
    at("off", "off");
    render(<Section environmentId="local" />);
    expect(screen.getByText(/^Work is off on /)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("say a refused sign-in as refused, with Sign in, and a sign-in that waits with Show the code", () => {
    at("refused", "refused");
    const first = render(<Section environmentId="local" />);
    expect(screen.getByText("LifeOS refused the box's sign-in")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    first.unmount();
    at("pairing", "pairing");
    render(<Section environmentId="local" />);
    expect(screen.getByText("The LifeOS sign-in on the box waits for your approval")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show the code" })).toBeTruthy();
  });
});

describe("Settings → Mail: notices, views and the mailboxes LifeOS hosts", () => {
  afterEach(() => {
    confirm.answer = true;
  });

  it("gives each open mailbox its notices row, written at once, and Snoozed mail that returns its switch", async () => {
    const { client, calls } = watched();
    drawn(client);
    const section = await screen.findByRole("region", { name: "Notifications" });
    expect(section.closest("[data-setting]")?.getAttribute("data-setting")).toBe("mail.notify");
    await choose(within(section).getByRole("combobox", { name: "Notify me about Personal" }), "All new mail");
    await waitFor(() => expect(calls).toContainEqual(["updateAccount", "a-personal", { notify: "all" }]));
    await act(async () => fireEvent.click(within(section).getByRole("switch", { name: "Snoozed mail that returns" })));
    await waitFor(() => expect(calls).toContainEqual(["update", { wakeNotify: true }]));
  });

  it("asks nothing of notices in an account's dialog, and writes one-time codes and bot sorting on Save", async () => {
    const { client, calls } = watched();
    drawn(client);
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "landon@landonhale.com" })));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("combobox", { name: /Notify/ })).toBeNull();
    await act(async () => fireEvent.click(within(dialog).getByRole("switch", { name: "One-time codes" })));
    await act(async () => fireEvent.click(within(dialog).getByRole("switch", { name: "Bots may sort this mailbox" })));
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
    await waitFor(() => expect(calls).toContainEqual(["updateAccount", "a-personal", { codes: true, botSort: false }]));
  });

  it("shows One-time codes only for a mailbox LifeOS reads for codes", async () => {
    const { client } = watched();
    drawn(client);
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: /^lhale@purdue\.edu$|purdue/ })));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("switch", { name: "One-time codes" })).toBeNull();
    expect(within(dialog).getByRole("switch", { name: "Bots may sort this mailbox" })).toBeTruthy();
  });

  it("lists views with their mailboxes, makes one from its dialog, and moves one down", async () => {
    const views = [
      { id: "v-1", name: "Work", accountIds: ["a-unify"] },
      { id: "v-2", name: "Home", accountIds: ["a-personal"] },
    ];
    const { client, calls } = watched(undefined, { views });
    drawn(client);
    const section = await screen.findByRole("region", { name: "Views" });
    expect(section.closest("[data-setting]")?.getAttribute("data-setting")).toBe("mail.views");
    expect(within(section).getByRole("button", { name: "Move Work up" }).hasAttribute("disabled")).toBe(true);
    await act(async () => fireEvent.click(within(section).getByRole("button", { name: "Move Work down" })));
    await waitFor(() => expect(calls).toContainEqual(["reorder", ["v-2", "v-1"]]));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "New view…" })));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), { target: { value: "School" } });
    await act(async () => fireEvent.click(within(dialog).getAllByRole("checkbox")[0]!));
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
    await waitFor(() => expect(calls.find(([name]) => name === "save")?.[1]).toMatchObject({ name: "School" }));
  });

  it("draws no Views, New mailbox or Addresses for a client without them", async () => {
    const { client } = watched();
    drawn(client);
    await screen.findByRole("region", { name: "Accounts" });
    expect(screen.queryByRole("region", { name: "Views" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Addresses" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New mailbox…" })).toBeNull();
  });

  it("lists a hosted domain's forwards and closed addresses, closes and reopens each at one press, and says where the rest goes", async () => {
    const { client, calls } = watched(undefined, { host: true });
    drawn(client);
    const section = await screen.findByRole("region", { name: "Addresses" });
    const forward = section.querySelector<HTMLElement>('[data-address="claude@landonhale.com"]')!;
    expect(forward.textContent).toContain("Forwards to landon.hale@gmail.com, with claude1, claude2 and so on");
    expect(within(section).getByText("Everything else")).toBeTruthy();
    expect(within(section).getByText("Goes to me@landonhale.com")).toBeTruthy();
    await act(async () => fireEvent.click(within(section).getByRole("button", { name: "Close claude@landonhale.com" })));
    await waitFor(() => expect(calls).toContainEqual(["closeAddress", "claude@landonhale.com"]));
    await act(async () => fireEvent.click(within(section).getByRole("button", { name: "Reopen old@landonhale.com" })));
    await waitFor(() => expect(calls).toContainEqual(["reopenAddress", "old@landonhale.com"]));
  });

  it("makes a mailbox whose name follows its address until he writes one", async () => {
    const { client, calls } = watched(undefined, { host: true });
    drawn(client);
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "New mailbox…" })));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Address" }), { target: { value: "Shop@elsewhere.com" } });
    expect((within(dialog).getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Shop");
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Create" })));
    await waitFor(() => expect(calls).toContainEqual(["createMailbox", { address: "shop@landonhale.com", name: "Shop", sector: "life" }]));
  });

  it("keeps a hosted mailbox's sender names, default address and removed addresses until Save, then writes them", async () => {
    const { client, calls } = watched(undefined, { host: true });
    drawn(client);
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "me@landonhale.com" })));
    const dialog = await screen.findByRole("dialog");
    // The domain's catch-all mailbox stays open: no Close.
    expect(within(dialog).queryByRole("button", { name: "Close mailbox…" })).toBeNull();
    const primary = dialog.querySelector<HTMLElement>('[data-sender="me@landonhale.com"]')!;
    fireEvent.change(within(primary).getByRole("textbox", { name: "Sender name" }), { target: { value: "Landon" } });
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Remove hi@landonhale.com" })));
    expect(calls.some(([name]) => name === "removeAlias")).toBe(false);
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
    await waitFor(() => expect(calls).toContainEqual(["removeAlias", "hi@landonhale.com"]));
    expect(calls).toContainEqual(["setSender", { accountId: "a-me", address: "me@landonhale.com", senderName: "Landon" }]);
  });

  it("puts a removed default address back as the default on Undo", async () => {
    const { client, calls } = watched(undefined, { host: true });
    drawn(client);
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "me@landonhale.com" })));
    await choose(within(await screen.findByRole("dialog")).getByRole("combobox", { name: "Default address" }), "hi@landonhale.com");
    await act(async () => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "me@landonhale.com" })));
    const dialog = await screen.findByRole("dialog");
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Remove hi@landonhale.com" })));
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
    await waitFor(() => expect(toasts.actions.at(-1)?.label).toBe("Undo"));
    calls.length = 0;
    await act(async () => toasts.actions.at(-1)!.onClick());
    await waitFor(() => expect(calls).toContainEqual(["setSender", { accountId: "a-me", address: "hi@landonhale.com", isDefault: true }]));
  });

  it("leaves the default he chose on Undo when he removed the old default in the same save", async () => {
    const { client, calls } = watched(undefined, { host: true });
    drawn(client);
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "me@landonhale.com" })));
    await choose(within(await screen.findByRole("dialog")).getByRole("combobox", { name: "Default address" }), "hi@landonhale.com");
    await act(async () => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "me@landonhale.com" })));
    const dialog = await screen.findByRole("dialog");
    await choose(within(dialog).getByRole("combobox", { name: "Default address" }), "me@landonhale.com");
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Remove hi@landonhale.com" })));
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
    await waitFor(() => expect(toasts.actions.at(-1)?.label).toBe("Undo"));
    expect(calls).toContainEqual(["setSender", { accountId: "a-me", address: "me@landonhale.com", isDefault: true }]);
    calls.length = 0;
    await act(async () => toasts.actions.at(-1)!.onClick());
    await waitFor(() => expect(calls).toContainEqual(["addAlias", { accountId: "a-me", address: "hi@landonhale.com" }]));
    expect(calls.some(([name]) => name === "setSender")).toBe(false);
  });

  it("asks before closing a mailbox, and closes it only on Close mailbox", async () => {
    const { client, calls } = watched(undefined, { host: true });
    drawn(client);
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "refs@landonhale.com" })));
    const dialog = await screen.findByRole("dialog");
    confirm.answer = false;
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Close mailbox…" })));
    expect(confirm.asked.at(-1)!.title).toBe("Close refs@landonhale.com?");
    expect(calls.some(([name]) => name === "closeMailbox")).toBe(false);
    confirm.answer = true;
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Close mailbox…" })));
    await waitFor(() => expect(calls).toContainEqual(["closeMailbox", "a-refs"]));
  });
});

describe("Settings → Mail's words for hosted addresses and views", () => {
  it("says a forward's target and a numbered row's numbered addresses", async () => {
    const { addressLine, nameOf, openDomains, listedAddresses } = await import("./MailHostSettings");
    expect(addressLine({ kind: "forward", local: "a", match: "exact", forwardTo: "x@y.z" })).toBe("Forwards to x@y.z");
    expect(addressLine({ kind: "closed", local: "old", match: "numbered" })).toBe("Closed, with old1, old2 and so on");
    expect(nameOf("shop")).toBe("Shop");
    expect(openDomains([{ id: "1", domain: "a.b", routing: "rules", verifiedForwards: [] }, { id: "2", domain: "c.d", routing: "catchAll", verifiedForwards: [] }]).map((d) => d.domain)).toEqual(["c.d"]);
    const row = (address: string, kind: "forward" | "closed" | "alias", rest = {}) => ({ id: address, address, domain: "d", local: address, match: "exact" as const, kind, ...rest });
    // An address that closed with its mailbox stands in the mailbox's dialog, not here.
    const listed = listedAddresses([row("z", "closed", { closedAt: 5 }), row("b", "forward"), row("a", "forward"), row("m", "closed", { accountId: "acc", closedAt: 7 }), row("al", "alias")], [{ id: "acc", closedAt: 7 }]);
    expect(listed.map((r) => r.address)).toEqual(["a", "b", "z"]);
  });

  it("names a view's mailboxes in the accounts' order, and swaps a view with its neighbour", async () => {
    const { viewLine, movedIds } = await import("./MailViewSettings");
    const accounts = [
      { id: "1", label: "One" },
      { id: "2", label: "Two" },
    ];
    expect(viewLine({ accountIds: ["2", "1"] }, accounts)).toBe("One, Two");
    expect(viewLine({ accountIds: ["gone"] }, accounts)).toBe("No mailboxes");
    expect(movedIds(["a", "b", "c"], 1, "up")).toEqual(["b", "a", "c"]);
    expect(movedIds(["a", "b"], 1, "down")).toBeNull();
  });
});
