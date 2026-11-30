import { createRef } from "react";
import type { SearchAnswer, SearchGroup, SearchHit } from "@shared/work/search";
import { PickerFrame } from "../../chrome/PickerDialog";
import { activeOf, begin, emptyModel, isOption, landInstant, rowsOf, type Row, type SearchHost } from "../search/model";
import { Results } from "../search/Picker";
import { besideRows, chatRows, itemRows } from "./model";

/**
 * Open beside chat… and Open beside a chat… in their states, with no dialog round them, for `bun run ui:preview
 * src/renderer/src/work/beside/Beside.preview.tsx#BesidePreview --shot` (docs/DESIGN.md "Open beside chat"): nothing
 * typed (the chat's own items, then Recent, then the desktop's pick), his words found across Files, documents and
 * forms, and the other way, a file sent to one of the job's chats. Made-up rows. Rendered by nothing in the app.
 */

export type BesideState = "empty" | "typed" | "chats";

const box: SearchHost = { id: "box", name: "The box", home: true };
const NOW = Date.UTC(2026, 10, 29, 15, 0);
const DAY = 86_400_000;
const file = (key: string, title: string, over: Partial<SearchHit> = {}): SearchHit => ({ key, kind: "file", title, workspaceId: "w1", open: { to: "file", ref: null, name: title }, ...over });
const group = (kind: string, label: string, hits: SearchHit[], more = false): SearchGroup => ({ source: `search.${kind}`, kind, label, hits, more });
const answer = (groups: SearchGroup[]): SearchAnswer => ({ groups, pending: [], quiet: [] });
const ITEMS = itemRows(
  [
    { chip: { kind: "item", label: "Run of show", ref: { at: "item", id: "i1" } }, detail: "Document" },
    { chip: { kind: "item", label: "Prize budget", ref: { at: "item", id: "i2" } }, detail: "Sheet" },
  ],
  new Set(),
  "w1",
);

function rowsFor(state: BesideState): { rows: Row[]; text: string } {
  if (state === "chats") {
    const metas = [
      { id: "t1", environmentId: "box", title: "Spring LAN logistics", updatedAt: NOW - 2 * DAY, parentId: null, archived: false, cwd: "/w", scope: "work", workspaceId: "w1" },
      { id: "t2", environmentId: "box", title: "Sponsor follow-ups", updatedAt: NOW - 3600_000, parentId: null, archived: false, cwd: "/w", scope: "work", workspaceId: "w1" },
      { id: "t3", environmentId: "box", title: "Weekly staff notes", updatedAt: NOW - 6 * DAY, parentId: null, archived: false, cwd: "/w", scope: "work", workspaceId: "w1" },
    ];
    const rows: Row[] = chatRows(metas, { jobIds: ["w1"], projects: [], workspaces: [], holder: "t1", text: "" }).map((chat) => ({
      type: "hit",
      id: `hit:thread:${chat.sessionId}`,
      hit: { key: `thread:${chat.sessionId}`, kind: "thread", title: chat.title, ...(chat.holds ? { detail: "Has it open" } : {}), at: chat.updatedAt, workspaceId: null, open: { to: "thread", sessionId: chat.sessionId } },
      host: "box",
    }));
    return { rows, text: "" };
  }
  const text = state === "typed" ? "budget" : "";
  const m = begin(emptyModel(), { text, kind: null, hosts: [box] });
  const groups =
    state === "typed"
      ? [
          group("mail", "Mail", [{ key: "m1", kind: "mail", title: "Budget for the spring LAN", workspaceId: "w1", open: { to: "view", view: "mail" } }]),
          group("file", "Files", [file("f1", "Budget FY27.xlsx", { detail: "Esports › Finance", at: NOW - 7 * DAY }), file("f2", "Venue budget.pdf", { detail: "Teams › Events", at: NOW - 12 * DAY }), file("f3", "Budget notes.docx", { detail: "OneDrive", cloud: true, at: NOW - 30 * DAY })], true),
          group("msform", "Microsoft forms", [{ key: "ms1", kind: "msform", title: "Budget requests", detail: "Microsoft form, 12 responses", workspaceId: "w1", at: NOW - DAY, open: { to: "file", ref: null, name: "Budget requests" } }]),
        ]
      : [group("recent", "Recent", [file("f1", "Budget FY27.xlsx"), { key: "ms1", kind: "msform", title: "Spring intramurals sign-up", workspaceId: "w1", open: { to: "file", ref: null, name: "Spring intramurals sign-up" } }, { key: "m1", kind: "mail", title: "Budget for the spring LAN", workspaceId: "w1", open: { to: "view", view: "mail" } }])];
  const model = landInstant(m, m.gen, "box", answer(groups)).model;
  return { rows: besideRows(rowsOf(model, { scoped: true }), { text, settled: true, items: state === "typed" ? [] : ITEMS }), text };
}

const noop = (): void => {};

export function BesidePreview({ state = "empty" }: { state?: BesideState }) {
  const { rows, text } = rowsFor(state);
  const options = rows.filter(isOption);
  return (
    <div data-open-beside className="w-full max-w-[560px] rounded-2xl bg-popover p-1 text-sm leading-[22px] text-popover-foreground shadow-overlay ring-1 ring-border">
      <PickerFrame label="Open beside chat" search={createRef()} query={text} onQuery={noop} onSearchKey={noop}>
        <Results rows={rows} options={options} active={activeOf({ ...emptyModel(), moved: false }, rows)} moved={false} text={text} mixed={false} jobOf={() => null} now={NOW} startable={false} onPoint={noop} onTake={noop} />
      </PickerFrame>
    </div>
  );
}
