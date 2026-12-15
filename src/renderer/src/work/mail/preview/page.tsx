import { createRoot } from "react-dom/client";
import { ConvexProvider } from "convex/react";
import { roundsStandIn } from "./rounds";
import { useMemo } from "react";
import { MailClientProvider, MailKitProvider, opening, type ComposeState, type MailBox, type MailClient } from "work-kit/mail";
import { corpusOutbox, corpusSignatures, corpusThreads, createFixtureMailClient, generateThreads } from "work-kit/mail/fixtures";
import { Page, PageRow, PageSection } from "../../../components/page";
import { Toaster } from "../../../components/ui/toaster";
import { changeScheme } from "../../../lib/placeScheme";
import { nameOrigins, tempcodeMailKit } from "../kit";
import { MailScreen, patch, type MailPage } from "../MailView";
import { MailSettingsBody } from "../MailSettingsSection";
import { invitationReader, jobFrom, write } from "../client";
import { ChatActions, ChatSide, chatClient, chatDrafts, CHAT_WORKSPACE, prepareChat } from "./chat";

/**
 * Mail on dummy mail, with no host and no sign-in: TempCode's own kit, frame
 * and stylesheet round work-kit's fixture client. `bun scripts/mail-preview.ts`
 * builds this page, serves it under the app's own page policy and drives it
 * in headless Chromium for the proofs and the review shots. It is not part of
 * the app: nothing imports it, and nothing here reaches LifeOS.
 *
 * The address sets the scene: `?theme=light`, `?pictures=ask|show|never`,
 * `?density=two`, `?threads=5000`, `?late=1` (a fake worker that answers
 * slowly, to show what a late picture does), `?box=trash`, `?links=1` (a
 * draft, `c-links`, with a link and a guest link chip, read by a stand-in host), `?job=purdue` (one job's Mail and
 * its new mail's From, `job=all` the whole session's, on made-up addresses).
 * `window.__mail` moves it on from there.
 */

const params = new URLSearchParams(location.search);
const ID = "preview";

changeScheme(params.get("theme") === "light" ? "light" : "dark", true);

nameOrigins(() => ({ label: "Drafted in", name: "Overdue invoices, Nov 18", open: () => {} }));

const bulk = Number(params.get("threads") ?? 0);
const links = params.get("links") === "1";
const GUEST = "Q3budgetKen01";

/** A draft of his with a link in its words and a thread's guest link chip. */
function linksDraft() {
  const mine = corpusOutbox().find((row) => row.id === "c-draft")!;
  const html = `<div>Hi Ken,</div><div><br></div><div>The numbers are in <a href="https://docs.example.com/finance/2026/q3-budget-review-final">the budget review</a>, and the sheet is here: [[guest:${GUEST}]]</div><div><br></div><div>Landon</div>`;
  return { ...mine, id: "c-links", message: { ...mine.message, subject: "Q3 budget", html, text: "Hi Ken" } };
}

// The stand-in host for `?links=1`: what the box would say of the chip's link, and presses that say what they did.
const kit = links
  ? {
      ...tempcodeMailKit,
      guestLink: async (id: string) => (id === GUEST ? { name: "Ken Ito", title: "Q3 budget", role: "edit" as const, expiresAt: Date.now() + 29 * 86_400_000, live: true, downloads: ["Excel", "PDF"] } : null),
      guestLinkActs: {
        copy: () => void tempcodeMailKit.toast({ message: "Address copied" }),
        open: () => {},
        manage: () => {},
        revoke: async () => false,
      },
    }
  : tempcodeMailKit;
const client = createFixtureMailClient({
  // In chat mode the window's own write, so a bulk act says so with Undo as it does in the app (client.ts).
  write: params.get("chat") ? write : async ({ run }) => run(),
  instant: params.get("late") !== "1",
  // `waits=0`: Waiting on with nothing in it.
  threads: [...corpusThreads().map((t) => {
    if (t.id === "c-invite" && params.has("ics")) return { ...t, messages: t.messages.map((m) => ({ ...m, invite: undefined })) };
    return params.get("waits") === "0" ? { ...t, wait: undefined } : t;
  }), ...(bulk ? generateThreads(bulk) : [])],
  settings: { pictures: (params.get("pictures") as "ask" | "show" | "never" | null) ?? "show", density: params.get("density") === "two" ? "two" : "three" },
  signatures: corpusSignatures,
  outbox: [...corpusOutbox(), ...(params.get("chat") ? chatDrafts() : []), ...(links ? [linksDraft()] : [])],
});
// `chat=1`: the chat beside the mail on, its dock on a stand-in host, and its cards beside the page (preview/chat.tsx).
const chat = params.get("chat") ? prepareChat() : null;
const inner = chat ? chatClient(client) : client;
const shown = withJob({ ...inner, useMailThread: invitationReader(inner, location.origin) }, params.get("job"));

/**
 * `job=<sector>`: Mail as one job's workspace draws it, a new mail's From by the job's rule (client.ts `jobFrom`);
 * `job=all`, the whole session's, with the kit's own rule. Either way the accounts read as made-up addresses.
 */
function withJob(inner: MailClient, job: string | null): MailClient {
  if (!job) return inner;
  const made = (label: string): string => `${label.toLowerCase()}@example.test`;
  const masked: MailClient = {
    ...inner,
    useMailAccounts() {
      const all = inner.useMailAccounts();
      return useMemo(() => all?.map((a) => ({ ...a, address: made(a.label) })), [all]);
    },
    useComposeAccounts() {
      const all = inner.useComposeAccounts();
      return useMemo(() => all?.map((a) => ({ ...a, address: made(a.label), identities: [{ address: made(a.label), isDefault: true }] })), [all]);
    },
  };
  return job === "all" ? masked : { ...masked, ...jobFrom(masked, job) };
}

// The dummy mail is made by now: what follows is Mail's own work, which the speed run times from here.
(window as unknown as { __mailBuiltAt: number }).__mailBuiltAt = performance.now();

declare global {
  interface Window {
    __mail: {
      /** Sets what the page shows: the open thread, the composer, the mailbox. */
      set: (next: Partial<MailPage>) => void;
      open: (threadId: string | null) => void;
      compose: (state: Omit<ComposeState, "key"> | null) => void;
      asked: () => readonly string[];
      /** A new mail lands at the head of the inbox, as a sync would bring it. */
      deliver: (id: string, subject: string) => void;
    };
  }
}

window.__mail = {
  set: (next) => patch(ID, next),
  open: (threadId) => patch(ID, { threadId }),
  compose: (state) => patch(ID, { compose: state ? opening(state) : null }),
  asked: () => client.asked(),
  deliver: (id, subject) => {
    const [like] = corpusThreads();
    if (like) client.deliver({ ...like, id, subject, needsMe: false, messages: like.messages.slice(-1).map((m) => ({ ...m, id: `${id}-1`, unread: true, sentAt: Date.now(), attachments: [] })) });
  },
};

const box = params.get("box") as MailBox | null;
if (box) patch(ID, { box });

const open = params.get("open");
if (open) patch(ID, { threadId: open });

createRoot(document.getElementById("root")!).render(
  <ConvexProvider client={roundsStandIn(client)}>
    <MailClientProvider client={shown}>
      <MailKitProvider kit={kit}>
        {params.get("page") === "settings" ? (
          // As Settings → Work draws them: the page's title, a section of its own above, then Mail's.
          <div className="h-screen overflow-x-hidden overflow-y-auto bg-background text-foreground">
            <Page title="Work">
              <PageSection title="Models">
                <PageRow title="Work threads" description="Same as code threads" />
              </PageSection>
              <MailSettingsBody />
            </Page>
          </div>
        ) : (
          <ChatActions>
            <div className="flex h-screen bg-background text-foreground">
              <div className="h-full min-w-0 flex-1">
                <MailScreen id={ID} onOpenTask={() => {}} onStartThread={() => {}} onNudge={() => {}} chat={chat ? { workspace: { ...CHAT_WORKSPACE, id: ID } } : undefined} />
              </div>
              {chat ? <ChatSide workspaceId={ID} /> : null}
            </div>
          </ChatActions>
        )}
      </MailKitProvider>
    </MailClientProvider>
    <Toaster />
  </ConvexProvider>,
);
