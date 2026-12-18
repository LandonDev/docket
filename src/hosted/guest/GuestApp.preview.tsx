// A preview frame for `bun run ui:preview src/hosted/guest/GuestApp.preview.tsx#GuestPagePreview --width 864`:
// the guest's page (docs/DESIGN.md "The guest's page") over a stand-in host that answers the link's reads: a project's
// link with its line and screens, a project's document that did not open, and an Edit link's document and sheet as far
// as they draw with no live socket (the editor and the grid wait for theirs), each with Download in its line, and a
// download the host refused; and a link that asks who its guest is: the gate's first screen under a domain rule and a
// named one, a link that can mail no code, the code step, a wrong code, a dead one, a mail that failed, the name asked
// again, a removed person and a full link.
import type { GuestProjection } from "@shared/work/guestProjection";
import { forgetArrival, GuestApp } from "./GuestApp";

export type GuestMoment = "project" | "child-failed" | "doc" | "sheet" | "download-failed" | GateMoment;
/** The gate's moments: the rule's kind, and what the host's three calls answer. */
export type GateMoment = "gate" | "gate-named" | "gate-no-code" | "gate-unavailable" | "gate-code" | "gate-wrong" | "gate-locked" | "gate-mail-failed" | "gate-name" | "gate-removed" | "gate-full" | SigninMoment;
/** Sign-in turned on: its presses under the form, alone where no code can go, and a tab come back from a provider with a line or a name to ask. */
export type SigninMoment = "gate-signin" | "gate-signin-only" | "gate-signin-refused" | "gate-signin-name";
const SIGNIN_STATE = "S".repeat(43);

const UNTIL = Date.UTC(2026, 11, 18);
const projection: GuestProjection = {
  project: { id: "kproj1", name: "Spring LAN", status: "active", description: "Two days of matches in the ballroom, with a stream on the second.", docId: null },
  counts: { todo: 2, doing: 1, waiting: 0, done: 1 },
  tasks: [
    { id: "kt1", key: "PUR-1", parentId: null, rank: "a", title: "Book the ballroom", status: "done", priority: null, dueAt: null, notes: "" },
    { id: "kt2", key: "PUR-2", parentId: null, rank: "b", title: "Order the team badges", status: "doing", priority: "high", dueAt: UNTIL - 9 * 86_400_000, notes: "" },
    { id: "kt3", key: "PUR-3", parentId: null, rank: "c", title: "Confirm the stream desk", status: "todo", priority: null, dueAt: null, notes: "" },
    { id: "kt4", key: "PUR-4", parentId: null, rank: "d", title: "Print the brackets", status: "todo", priority: null, dueAt: null, notes: "" },
  ],
  truncated: false,
  docs: [{ id: "kdocrun", title: "Run of show" }],
  sheets: [{ id: "kbudget", title: "Budget" }],
} as GuestProjection;

const answer = (status: number, json: unknown) => ({ ok: status < 400, status, json: async () => json }) as Response;
const LINK = { role: "edit", name: "Dana Lee", owner: "Landon Hale", expiresAt: UNTIL, token: "preview", tokenExp: Date.now() + 3_600_000, me: "guest:L1" };

/** The host as the page asks it: each read answered at once, a project's document refused where the moment says. */
function standIn(moment: GuestMoment): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    const path = new URL(url, "http://localhost").pathname;
    const body = JSON.parse(String(init?.body ?? "{}")) as { table?: string };
    if (moment.startsWith("gate")) {
      const named = moment === "gate-named";
      if (path.endsWith("/who/code")) return answer(200, { state: moment === "gate-unavailable" ? "unavailable" : "sent" });
      if (path.endsWith("/who/code/check")) return answer(200, moment === "gate-wrong" ? { state: "wrong", left: 3 } : moment === "gate-locked" ? { state: "locked" } : moment === "gate-name" ? { state: "name" } : moment === "gate-removed" ? { state: "removed" } : { state: "full" });
      if (path.endsWith("/who/code/state")) return answer(200, named ? { code: "live" } : { code: "live", mail: moment === "gate-mail-failed" ? "failed" : "sent" });
      if (path.endsWith("/who/finish")) return answer(200, moment === "gate-signin-name" ? { state: "name", ticket: "T".repeat(43) } : { state: "unverified" });
      const ways = moment === "gate-no-code" ? [] : moment === "gate-signin-only" ? ["google", "microsoft"] : moment.startsWith("gate-signin") ? ["code", "google", "microsoft"] : ["code"];
      return answer(401, { error: "who", gate: named ? { kind: "emails" } : { kind: "domain", domains: ["purdue.edu"] }, ways, owner: "Landon Hale" });
    }
    if (path.endsWith("/open")) {
      if (moment === "doc" || moment === "download-failed") return answer(200, { ...LINK, kind: "doc", title: "Run of show", doc: "kdocrun", downloads: ["docx", "pdf", "md"] });
      if (moment === "sheet") return answer(200, { ...LINK, kind: "sheet", title: "Budget", sheet: "kbudget", downloads: ["xlsx", "csv", "pdf"] });
      return answer(200, { ...LINK, kind: "project", role: "view", title: "Spring LAN", projection });
    }
    if (path.endsWith("/item")) return moment === "child-failed" && body.table === "docs" ? answer(500, { error: "down" }) : answer(200, { ...LINK, kind: "doc", role: "view", title: "Run of show", markdown: "Doors open at 9:00 AM." });
    if (path.endsWith("/threads")) return answer(200, { rows: [], names: {} });
    if (path.endsWith("/download")) return answer(413, { error: "This file is over 25 MB, too large to download from here." });
    return answer(404, {});
  }) as typeof fetch;
}

export function GuestPagePreview({ moment = "project" }: { moment?: GuestMoment }) {
  // The link's address and its host, as the page reads them when it starts.
  window.history.replaceState(null, "", `/g/L1#k=${"k".repeat(43)}`);
  globalThis.fetch = standIn(moment);
  forgetArrival();
  // A tab a provider sent back: the callback's address, with what the tab stashed when it left.
  if (moment === "gate-signin-refused" || moment === "gate-signin-name") {
    window.sessionStorage.setItem(`tc-guest-signin:${SIGNIN_STATE}`, JSON.stringify({ id: "L1", secret: "k".repeat(43), hash: `#k=${"k".repeat(43)}`, at: Date.now() }));
    window.history.replaceState(null, "", `/g/auth/callback?state=${SIGNIN_STATE}&code=preview`);
  }
  // A gate starts from nothing kept: no pass, no ask of an earlier look.
  if (moment.startsWith("gate")) {
    for (const [area, key] of [["localStorage", "tc-guest-pass:L1"], ["sessionStorage", "tc-guest-code:L1"]] as const) (globalThis as unknown as { [k: string]: Storage | undefined })[area]?.removeItem(key);
  }
  return (
    <div data-guest-preview className="h-[560px] w-full overflow-hidden rounded-xl border border-border [&>div]:h-full [&>main]:h-full [&>main]:min-h-0 [&>main]:sm:pt-24">
      <GuestApp />
    </div>
  );
}
