import type { OutboxItem, OutboxRequest } from "@shared/contract-work-outbox";
import { registry, type Link } from "../../lib/connection";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import { sessionStore } from "../../lib/tcserver/store";
import { setWorkOn } from "../../lib/workSwitch";
import { ACT_VIEWS } from "../acts/registry";
import { OverFrame, Unsettled } from "../kit.preview";
import { RequestCard } from "./RequestCard";

/**
 * A thread's request card over one fixed host, for `bun run ui:preview
 * src/renderer/src/work/outbox/RequestCard.preview.tsx#RequestPreview --props '{"state":"waiting"}'`:
 * `waiting` (three roster mails, one rewritten since the thread asked), `mixed` (two sends and a discard: Approve 3),
 * `done` (answered: one queued in LifeOS, one not sent, one left out), `page` (the Outbox's detail frame), `loading`
 * (the card while its request is read), `deletes` (a thread's own file changes, five that delete, one move off a drive
 * with no bin), `deletesMany` (the same with one delete of fourteen things, each named under its row), `earned` (his
 * third Remove in one Discord window pressed: the card folds to its line and offers the grant under it), `earnedNext`
 * (the next Remove's card, the same offer above its foot). The job's
 * "Approve everything automatically" is off, so the card offers it at its foot. Rendered by nothing in the app.
 */

type State = "waiting" | "mixed" | "done" | "page" | "loading" | "deletes" | "deletesMany" | "earned" | "earnedNext";
let state: State = "waiting";
const NOW = Date.now();
const WS = { id: "ws1", name: "Purdue Esports", path: "/w", kind: "work", sector: "purdue", createdAt: 1 };

const mail = (id: string, to: string): OutboxItem => ({
  ref: { at: "lifeos", table: "outbox", id },
  kind: "mail.send",
  workspaceId: "ws1",
  sessionId: "t1",
  sector: "purdue",
  summary: `Send to ${to}: Nationals travel, confirm by Friday`,
  verb: "Send",
  account: "landon@purdue.edu",
  state: "held",
  payload: { message: { to: [{ name: to, address: `${to.split(" ")[0]!.toLowerCase()}@purdue.edu` }], subject: "Nationals travel, confirm by Friday", text: "Bus leaves the Armory at 7:00 AM.\n\nLandon", from: { address: "landon@purdue.edu" } } },
  effect: "Goes as your mail after your undo time.",
  createdAt: NOW - 3_600_000,
  decidedBy: null,
  decidedAt: null,
  n: null,
  why: "lifeos",
  grantId: null,
  error: null,
  result: null,
  routineRunId: null,
  updatedAt: NOW - 3_600_000,
});

/** A thread's held change to a shared file, with what it deletes as the host reads it. */
const files = (id: string, summary: string, deletes?: OutboxItem["deletes"], things?: { name: string; folder?: boolean }[]): OutboxItem => ({
  ...mail(id, "x"),
  ref: { at: "host", id },
  kind: "file.act",
  why: "pillar",
  n: Number(id.slice(1)),
  summary,
  verb: deletes?.how === "move" ? "Move" : deletes ? "Delete" : "Rename",
  effect: "Changes a file others can open.",
  payload: { verb: deletes?.how === "move" ? "move" : deletes ? "trash" : "rename", things: things ? things.map((t, i) => ({ key: `${id}:${i}`, version: "", ...t })) : [{ key: id, name: summary, version: "" }], from: { place: "p", name: "Esports Staff", trail: ["Spring LAN"] }, audience: "Everyone in Esports Staff can open it." },
  ...(deletes ? { deletes } : {}),
});

/** A Remove a Discord thread held on the Windows VM, as the host keeps it. */
const remove = (id: string, who: string, sent: boolean): OutboxItem => ({
  ...mail(id, "x"),
  ref: { at: "host", id },
  kind: "computer.act",
  why: "screen",
  n: Number(id.slice(1)),
  summary: `Remove in Discord, window "Roles | Purdue Esports - Discord" (click button "Remove")`,
  verb: "Remove",
  account: null,
  effect: "Takes the Windows VM's screen for a moment.",
  state: sent ? "sent" : "live",
  decidedBy: sent ? "owner" : null,
  decidedAt: sent ? NOW : null,
  payload: { tool: "computer_act", args: { app: "Discord", action: "left_click", element: 966, confirm: { kind: "delete", what: `Remove ${who} from the Club Leadership role` } }, app: { name: "Discord", bundleId: "discord.exe" }, window: "Roles | Purdue Esports - Discord", why: "screen", label: "Remove", title: `Remove in Discord, window "Roles | Purdue Esports - Discord" (click button "Remove")`, read: { step: 0, why: "control", label: "Remove", on: 'button "Remove"' }, picture: null, mark: "", targets: [], via: "vm", thread: "t1" },
});
const EARNED = { id: "go_1", workspaceId: "ws1", kind: "computer.act" as const, label: `Remove in Discord, window "Roles | Purdue Esports - Discord", in this thread`, routineId: null, from: { at: "host" as const, id: "h12" }, count: 3, createdAt: NOW };

const deleting = (): OutboxRequest["rows"] => {
  const trash = { count: 1, forGood: 0, how: "delete" as const, noun: "file" as const };
  const list: [string, OutboxItem["deletes"]][] = [
    ["Rename Run of show.docx to Run of show v2.docx", undefined],
    ["Delete Old roster.xlsx", trash],
    ["Delete Scrim notes week 3.docx", trash],
    ["Delete Bracket draft.pdf", trash],
    ["Move Spring LAN 2025 to Archive", { count: 1, forGood: 1, how: "move", noun: "folder", off: "R:" }],
    ["Delete Venue quote (old).pdf", { count: 1, forGood: 1, how: "delete", noun: "file" }],
    ["Delete Volunteer sheet copy.xlsx", trash],
  ];
  // One delete of many, as a tidy asks it: its row says the count and the place, and names each thing under it.
  const receipts = [...Array.from({ length: 13 }, (_, i) => ({ name: `Receipt ${String(i + 1).padStart(2, "0")} ${["Staples", "Venue deposit", "Pizza", "Jerseys"][i % 4]}.pdf` })), { name: "Old receipts 2024", folder: true }];
  const many = files("h40", "Delete Receipt 01 Staples.pdf, Receipt 02 Venue deposit.pdf and 12 more from Esports Staff, Spring LAN. Everyone in Esports Staff can open it.", { count: 14, forGood: 0, how: "delete", noun: "item" }, receipts);
  return [
    ...list.map(([summary, deletes], i) => ({ ref: { at: "host" as const, id: `h${24 + i}` }, do: "send" as const, item: files(`h${24 + i}`, summary, deletes), changed: false, open: true, receipt: `r${i}` })),
    ...(state === "deletesMany" ? [{ ref: { at: "host" as const, id: "h40" }, do: "send" as const, item: many, changed: false, open: true, receipt: "r40" }] : []),
  ];
};

const rows = (): OutboxRequest["rows"] => {
  if (state === "deletes" || state === "deletesMany") return deleting();
  if (state === "earned") return [{ ref: { at: "host", id: "h12" }, do: "send", item: remove("h12", "kaninop", true), changed: false, open: false, result: { ok: true, state: "sent" } }];
  if (state === "earnedNext") return [{ ref: { at: "host", id: "h13" }, do: "send", item: remove("h13", "toasty_spl", false), changed: false, open: true, receipt: "a" }];
  const base: OutboxRequest["rows"] = [
    { ref: { at: "lifeos", table: "outbox", id: "m1" }, do: "send", item: mail("m1", "Alex Kim"), changed: false, open: true, receipt: "a" },
    { ref: { at: "lifeos", table: "outbox", id: "m2" }, do: state === "mixed" ? "discard" : "send", item: mail("m2", "Jordan Patel"), changed: false, open: true, receipt: "b" },
    { ref: { at: "lifeos", table: "outbox", id: "m3" }, do: "send", item: mail("m3", "Riley Chen"), changed: state !== "mixed", open: true, ...(state === "mixed" ? { receipt: "c" } : {}) },
  ];
  if (state !== "done") return base;
  return [
    { ...base[0]!, open: false, item: { ...base[0]!.item!, state: "sent", lifeos: "queued", decidedAt: NOW }, result: { ok: true, state: "sent" } },
    { ...base[1]!, result: { ok: false, error: "Outlook did not answer in time" } },
    base[2]!,
  ];
};

const request = (): OutboxRequest => ({
  id: "r1",
  n: 3,
  sessionId: "t1",
  workspaceId: "ws1",
  sector: "purdue",
  quote: state === "deletes" || state === "deletesMany" || state === "earned" || state === "earnedNext" ? "" : "send the roster mails, all three",
  head: state === "earned" || state === "earnedNext" ? "Remove in Discord" : "Send 3 mails",
  state: state === "done" || state === "earned" ? "answered" : "open",
  createdAt: NOW - 120_000,
  expiresAt: NOW + 86_400_000,
  answeredBy: state === "done" || state === "earned" ? "owner" : null,
  answeredAt: state === "done" || state === "earned" ? new Date(2026, 10, 24, 9, 41).getTime() : null,
  rows: rows(),
  ...(state === "earned" || state === "earnedNext" ? { offer: EARNED } : {}),
});

const answers = (method: string): unknown => {
  if (method === "workspace.list") return [WS];
  if (method === "project.list") return [];
  if (method === "work.outbox.request.get") return request();
  if (method === "work.outbox.requests") return { requests: [] };
  if (method === "work.outbox.auto") return { workspaces: [] };
  throw new Error(`no ${method}`);
};
const link = {
  environmentId: "local",
  profile: "local",
  connected: true,
  onOpen: () => () => {},
  onClose: () => () => {},
  onPush: () => () => {},
  request<T>(method: string): Promise<T> {
    // The request's read is out for as long as the page is looked at.
    if (state === "loading" && method === "work.outbox.request.get") return new Promise<T>(() => {});
    try {
      return Promise.resolve(answers(method) as T);
    } catch (err) {
      return Promise.reject(err);
    }
  },
} as unknown as Link;
Object.assign(registry, { primary: () => link, linkOf: () => link, link: () => link });
Object.assign(sessionStore, { metaOf: (id: string) => (id === "t1" ? ({ id, title: "Nationals roster" } as never) : null) });
workspaceStore.reset();
workspaceStore.attach(link);
setWorkOn("local", true);
await Promise.all(Object.values(ACT_VIEWS).map((view) => view.chunk?.load()));

export function RequestPreview({ state: s = "waiting" }: { state?: State }) {
  state = s;
  if (s === "page")
    return (
      <OverFrame maxWidth={760} height={520}>
        <Unsettled ms={300} />
        <div className="@container/outbox flex h-full w-full flex-col">
          <RequestCard environmentId="local" id="r1" frame="page" />
        </div>
      </OverFrame>
    );
  return (
    <div className="w-full max-w-[720px] p-4">
      <Unsettled ms={300} />
      <RequestCard environmentId="local" id="r1" />
    </div>
  );
}
