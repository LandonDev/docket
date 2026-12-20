import { readFileSync } from "node:fs";
import type { ReactNode } from "react";
import { foldAsks, type Ask, type AskEvent, type AskPicture, type AskPlace, type AskState, type AskThread } from "@shared/askList";
import { Activity, Blocks, ChevronDown, ChevronLeft, Inbox, Layers, MessageMultiple, Plus, Search, Settings } from "../../../chrome/icons";
import { IconButton } from "../../../chrome/TitleBar";
import { WorkspaceGlyph, workspaceLook } from "../../../chrome/WorkspaceGlyph";
import { Button } from "../../../components/ui/button";
import { StatusMark } from "../../../components/ui/status";
import { TabContents } from "../../frame/WorkspaceRow";
import type { Row } from "../../frame/rows";
import { AsksPage, type AsksActions } from "./AsksPage";
import type { AskParts } from "./Rows";
import type { AsksState } from "./store";

// The preview's fresh app stylesheet omits the sheets a feature loads itself.
const css = ["../../frame/frame.css", "./asks.css"].map((file) => readFileSync(new URL(file, import.meta.url), "utf8")).join("\n");

/** Saturday, December 19, 2026, 2:30 PM where the picture is taken. */
export const previewClock = new Date(2026, 11, 19, 14, 30).getTime();
const day = (date: number, hour = 9, minute = 0): number => new Date(2026, 11, date, hour, minute).getTime();

const GARDEN: AskPlace = { key: "code:preview:Garden", name: "Garden" };
const MUSEUM: AskPlace = { key: "code:preview:Museum", name: "Museum" };
const PRESS: AskPlace = { key: "code:preview:Press", name: "Press" };
const at = (place: AskPlace, project: string): AskPlace => ({ ...place, project: { id: place.name + project, name: project } });
const thread = (title: string): AskThread => ({ host: "mac", sessionId: title, title });
const POLISH = thread("Catalog polish");
const shot = (name: string, kind: AskPicture["kind"] = "proof"): AskPicture => ({ kind, host: "mac", picture: name });

let serial = 0;
type Said = { at: number; said?: string; to?: AskThread; picture?: AskPicture };
type Move = { at: number; state: AskState; release?: string; why?: string; score?: number; thread?: AskThread; picture?: AskPicture } | { at: number; wrong: true; said?: string };
/** One ask's events: each time he said it, and what happened between. */
function ask(id: string, words: string, place: AskPlace, said: Said[], moves: Move[] = []): AskEvent[] {
  return [
    ...said.map((each): AskEvent => ({ id: `e${++serial}`, ask: id, at: each.at, by: "thread", kind: "said", words, ...(each.said ? { said: each.said } : {}), thread: each.to ?? POLISH, place, ...(each.picture ? { picture: each.picture } : {}) })),
    ...moves.map((each): AskEvent => {
      if ("wrong" in each) return { id: `e${++serial}`, ask: id, at: each.at, by: "him", kind: "wrong", ...(each.said ? { said: each.said } : {}) };
      const { at: when, ...rest } = each;
      const by = rest.state === "landed" || rest.state === "shipped" ? "host" : rest.state === "dropped" && !rest.thread ? "him" : "thread";
      return { id: `e${++serial}`, ask: id, at: when, by, kind: "state", ...rest };
    }),
  ];
}

const STORE = at(GARDEN, "Storefront");
const ORDERS = at(GARDEN, "Orders");
const BUGS = thread("Fix the storefront bugs");
const garden = (): AskEvent[] => [
  ...ask("checkout", "Checkout says “Something went wrong” with a full basket", STORE, [
    { at: day(3, 9, 12), said: "checkout just says something went wrong when the basket is full. fix it", to: BUGS },
    { at: day(11, 18, 40), said: "It still says the exact same error", to: BUGS },
    { at: day(16, 20, 5), said: "nothing has changed. full basket, same error" },
    { at: day(19, 14, 14), said: "I dont see any of the changes I asked for. checkout is still broken" },
  ], [{ at: day(11, 9), state: "shipped", release: "1.0.537", thread: BUGS }, { at: day(16, 9), state: "shipped", release: "1.0.539", thread: BUGS }]),
  ...ask("edit-name", "Let me edit a plant’s name from the list", STORE, [{ at: day(19, 13, 40) }]),
  ...ask("banner", "Too much space above the season banner", STORE, [{ at: day(19, 13, 52), said: "way too much space here", picture: shot("banner", "pointed") }]),
  ...ask("search", "Search loses focus after one letter", STORE, [{ at: day(8, 10) }, { at: day(13, 20) }, { at: day(17, 9) }], [
    { at: day(13, 9), state: "shipped", release: "1.0.538", thread: thread("Fix the search field’s focus") },
    { at: day(17, 10), state: "building", thread: thread("Fix the search field’s focus") },
  ]),
  ...ask("sow", "Seed packets: show the sow-by month", STORE, [{ at: day(17, 11) }], [{ at: day(17, 12), state: "building", thread: thread("Add sow-by to seed packets") }]),
  ...ask("hours", "Pickup hours on the order page, not in a tooltip", ORDERS, [{ at: day(17, 11, 5) }], [{ at: day(17, 12, 5), state: "building", thread: thread("Show pickup hours on an order") }]),
  ...ask("tags", "Price tags are unreadable in dark mode", STORE, [{ at: day(12, 9) }, { at: day(16, 21) }], [
    { at: day(16, 9), state: "shipped", release: "1.0.539", thread: thread("Fix dark price tags") },
    { at: day(18, 15), state: "review", score: 8, thread: thread("Fix dark price tags"), picture: shot("tags") },
  ]),
  ...ask("rows", "Order rows: put the date on the right", ORDERS, [{ at: day(16, 10) }], [{ at: day(18, 16), state: "review", thread: thread("Lay out the order rows"), picture: shot("rows") }]),
  ...ask("gift", "Gift note field on the last step", ORDERS, [{ at: day(18, 9) }], [{ at: day(19, 11), state: "landed", thread: thread("Add a gift note to checkout") }]),
  ...ask("cards", "Plant cards should all be the same height", STORE, [
    { at: day(9, 9, 41), said: "the plant cards are all different heights, make them the same" },
    { at: day(14, 20, 2), said: "plant cards are STILL different heights. nothing has changed" },
  ], [
    { at: day(13, 9, 1), state: "shipped", release: "1.0.538", thread: thread("Even out the catalog grid") },
    { at: day(18, 9), state: "shipped", release: "1.0.540", score: 9, thread: thread("Even out the catalog grid"), picture: shot("cards") },
  ]),
  ...ask("save", "Move Save to the right of the footer", STORE, [{ at: day(15, 9) }], [{ at: day(18, 9, 1), state: "shipped", release: "1.0.540", score: 9, thread: thread("Tidy the edit dialog’s footer"), picture: shot("footer") }]),
  ...ask("dates", "Don’t show the delivery date twice on an order", ORDERS, [{ at: day(15, 9, 30) }], [{ at: day(18, 9, 2), state: "shipped", release: "1.0.540", score: 10, thread: thread("Lay out the order rows"), picture: shot("dates") }]),
  ...ask("labels", "Shorter labels on the filter bar", STORE, [{ at: day(16, 9) }], [{ at: day(18, 9, 3), state: "shipped", release: "1.0.540", score: 9, thread: thread("Trim the filter bar") }]),
  ...ask("badge", "Remove the badge next to the page title", STORE, [{ at: day(6, 9) }, { at: day(10, 9) }], [{ at: day(16, 9, 1), state: "shipped", release: "1.0.539", score: 9, thread: thread("Trim the filter bar"), picture: shot("badge") }]),
  ...ask("spinner", "Show a spinner while the basket loads", STORE, [{ at: day(12, 9) }], [{ at: day(16, 9, 2), state: "shipped", release: "1.0.539", score: 9, thread: thread("Add loading states to the basket"), picture: shot("spinner") }]),
  ...ask("drawer", "Edit an order in a drawer, not a new page", ORDERS, [{ at: day(8, 9) }], [{ at: day(13, 9, 2), state: "shipped", release: "1.0.538", score: 10, thread: thread("Move order editing to a drawer"), picture: shot("drawer") }]),
  ...ask("sort", "Bring back the old sort menu", STORE, [{ at: day(10, 9) }], [{ at: day(12, 10), state: "dropped", why: "You asked for price first on Dec 12" }]),
  ...ask("glow", "Glow on the featured plant", STORE, [{ at: day(7, 9) }], [{ at: day(9, 10), state: "dropped", why: "You said no glows on Dec 9" }]),
];
/** A thread says one ask should be dropped: his to confirm. */
const proposed = (): AskEvent[] => [
  ...garden(),
  ...ask("tooltip", "Put the pickup hours back in a tooltip", ORDERS, [{ at: day(18, 10) }], [{ at: day(19, 12), state: "dropped", why: "On Dec 17 you asked for them on the page, not in a tooltip", thread: POLISH }]),
];

const others = (): AskEvent[] => [
  ...ask("m-map", "Floor plan pins drift when I zoom", at(MUSEUM, "Visitor guide"), [{ at: day(5, 9), to: thread("Winter exhibition") }, { at: day(12, 9), to: thread("Winter exhibition") }, { at: day(15, 9), to: thread("Winter exhibition") }], [
    { at: day(11, 9), state: "shipped", release: "2.8.0", thread: thread("Pin the floor plan markers") },
    { at: day(15, 10), state: "building", thread: thread("Pin the floor plan markers") },
  ]),
  ...ask("m-ticket", "Ticket page: one price, no “from”", at(MUSEUM, "Tickets"), [{ at: day(18, 9), to: thread("Winter exhibition") }]),
  ...ask("m-labels", "Exhibit labels cut off on a phone", at(MUSEUM, "Visitor guide"), [{ at: day(10, 9), to: thread("Winter exhibition") }, { at: day(13, 9), to: thread("Winter exhibition") }], [{ at: day(17, 9), state: "shipped", release: "2.8.1", score: 9, thread: thread("Wrap the exhibit labels"), picture: shot("labels") }]),
  ...ask("m-hours", "Opening hours at the top of every page", at(MUSEUM, "Visitor guide"), [{ at: day(14, 9), to: thread("Winter exhibition") }], [{ at: day(17, 9, 1), state: "shipped", release: "2.8.1", score: 9, thread: thread("Add hours to the page head"), picture: shot("hours") }]),
  ...ask("p-margin", "Page proofs: show the print margins", at(PRESS, "Layout"), [{ at: day(16, 9), to: thread("Spring list") }], [{ at: day(18, 9), state: "review", thread: thread("Draw the print margins"), picture: shot("rows") }]),
  ...ask("p-cover", "Cover preview is blurry until I resize", at(PRESS, "Layout"), [{ at: day(11, 9), to: thread("Spring list") }, { at: day(16, 9), to: thread("Spring list") }], [{ at: day(15, 9), state: "shipped", release: "0.9.4", thread: thread("Sharpen the cover preview") }]),
  ...ask("p-index", "Keep my place in the index after a save", at(PRESS, "Layout"), [{ at: day(9, 9), to: thread("Spring list") }], [{ at: day(15, 9, 1), state: "shipped", release: "0.9.4", score: 9, thread: thread("Hold the index scroll"), picture: shot("rows") }]),
];

/** Fourteen notes typed into one message a minute ago: eleven new lines, three that joined a line he already had. */
const BURST = ["Basket count on the tab", "Photos load top to bottom, not all at once", "Round prices to the cent everywhere", "Bigger tap area on the quantity buttons", "Say “Out of season”, not “Unavailable”", "Keep the filter when I go back from a plant", "Order number at the top of the receipt", "One column of plants on a phone", "Stop the banner from moving on load", "Sort seeds by sow-by month", "Gift wrap on the last step"];
const burst = (): AskEvent[] => [
  ...garden(),
  ...BURST.flatMap((words, index) => ask("burst-" + index, words, STORE, [{ at: day(19, 14, 29) }])),
  ...["checkout", "search", "cards"].map((id): AskEvent => ({ id: `e${++serial}`, ask: id, at: day(19, 14, 29), by: "thread", kind: "said", words: "again", thread: POLISH, place: STORE })),
];
/** After Still wrong on the plant cards: back with the thread that built it, the field waiting for what is wrong. */
const wrong = (): AskEvent[] => [...garden(), { id: "wrong", ask: "cards", at: day(19, 14, 28), by: "him", kind: "wrong" }];

/** A drawn stand-in for a picture a host keeps: the app's real pictures are files read over a link. */
function Picture({ picture, small }: { picture: AskPicture; small: boolean }) {
  const bars = (picture.picture.length % 3) + 2;
  return (
    <span role="img" aria-label="Picture" className="flex aspect-[8/5] w-full flex-col gap-[8%] bg-card p-[10%] outline outline-1 -outline-offset-1 outline-image-outline">
      <span className="h-[12%] w-2/5 rounded-full bg-foreground/25" />
      {picture.kind === "pointed" ? <span className="mx-auto size-[22%] rounded-full border-2 border-accent" /> : null}
      <span className="flex flex-1 gap-[6%]">
        {Array.from({ length: bars }, (_, index) => (
          <span key={index} className="flex-1 rounded-sm bg-foreground/15" />
        ))}
      </span>
      {small ? null : <span className="h-[10%] w-3/5 rounded-full bg-foreground/15" />}
    </span>
  );
}

const WORKING = new Set(["Catalog polish", "Fix the search field’s focus", "Add sow-by to seed packets", "Show pickup hours on an order", "Pin the floor plan markers", "Winter exhibition", "Spring list"]);
const parts: AskParts = {
  mark: (place) => <WorkspaceGlyph {...workspaceLook(place.key)} projectKey={place.key} className="size-3.5 shrink-0" />,
  nameOf: (place) => place.name,
  picture: (picture, _alt, small) => <Picture picture={picture} small={small} />,
  threadState: (thread) => <StatusMark state={WORKING.has(thread.title ?? "") ? "working" : "done"} className="flex" />,
};
const actions: AsksActions = { close() {}, openThread() {}, wrong() {}, note: async () => {}, edit: async () => {}, proposal() {} };

const tab = (label: string, count = 0, running = 0): Row => ({ key: `code:preview:${label}`, label, glyph: "code:preview:" + label, offline: false, count, running }) as Row;
const TABS = [tab("Garden", 2, 3), tab("Museum", 0, 1), tab("Press")];

/** The window's top row, as oneDocket/frame/Frame.tsx lays it out, so the page is seen where it sits. */
function TopRow() {
  return (
    <div className="relative col-span-full row-start-1 bg-sidebar text-[13px]">
      <header className="one-top flex min-h-10 min-w-0 select-none items-center gap-3 border-b border-border px-2">
        <div aria-hidden className="flex w-[62px] shrink-0 items-center gap-2 ps-1.5">
          {[0, 1, 2].map((dot) => <span key={dot} className="size-3 rounded-full bg-foreground/15" />)}
        </div>
        <div className="one-leading flex shrink-0 items-center gap-1">
          <IconButton label="Back"><ChevronLeft /></IconButton>
          <div className="one-wide"><IconButton label="Show activity"><Activity /></IconButton></div>
        </div>
        <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
          <Button variant="ghost" size="sm" className="one-choice one-chats">
            <MessageMultiple aria-hidden className="size-4" />
            <span className="one-name" data-label="Chats">Chats</span>
          </Button>
          {TABS.map((row, index) => (
            <span key={row.label} className={index ? "contents max-[760px]:hidden" : "contents"}>
              <Button variant="ghost" size="sm" className="one-choice relative"><TabContents row={row} titleRef={() => {}} /></Button>
            </span>
          ))}
          <Button variant="ghost" size="sm" className="one-more text-muted-foreground tabular-nums min-[761px]:hidden">+2<ChevronDown aria-hidden className="one-chev" /></Button>
        </nav>
        <div className="flex items-center gap-1 max-[760px]:contents">
          <div className="one-wide flex items-center gap-1"><IconButton label="Inbox"><Inbox /></IconButton></div>
          <div className="one-tools flex items-center gap-1">
            <Button size="sm" variant="ghost" aria-label="Pages" className="one-pages"><Blocks /><span>Pages</span></Button>
            <Button size="sm" variant="ghost" className="one-choice ms-auto"><Layers /><span className="one-name" data-label="Overview">Overview</span></Button>
            <div className="one-wide"><IconButton label="Settings"><Settings /></IconButton></div>
          </div>
          <div className="one-actions flex items-center gap-1">
            <IconButton label="Search"><Search /></IconButton>
            <IconButton label="New thread"><Plus /></IconButton>
          </div>
        </div>
      </header>
    </div>
  );
}

export type Scene = "list" | "all" | "open" | "wrong" | "edit" | "burst" | "proposed" | "empty" | "loading" | "offline";

const SCENES: Record<Scene, { events: () => AskEvent[]; state?: AsksState; scope?: string; open?: string; edit?: boolean }> = {
  list: { events: garden, scope: GARDEN.key },
  all: { events: () => [...garden(), ...others()], scope: "", open: "banner" },
  open: { events: garden, scope: GARDEN.key, open: "checkout" },
  wrong: { events: wrong, scope: GARDEN.key, open: "cards" },
  edit: { events: garden, scope: GARDEN.key, open: "cards", edit: true },
  burst: { events: burst, scope: GARDEN.key },
  proposed: { events: proposed, scope: GARDEN.key, open: "tooltip" },
  empty: { events: () => [] },
  loading: { events: () => [], state: "loading" },
  offline: { events: garden, scope: GARDEN.key, state: "offline" },
};

/** The Asks page in the window, one scene a fixture: `bun scripts/ui-preview.ts …/Asks.preview.tsx#AsksPreview --fresh --shot --shot-widths 1440,390`. */
export function AsksPreview({ scene = "list" }: { scene?: Scene }): ReactNode {
  const { events, state = "ready", scope, open, edit } = SCENES[scene];
  serial = 0;
  const asks: Ask[] = foldAsks(events());
  return (
    <div data-preview-stage="" className="one-window grid h-[900px] min-h-0 grid-cols-[auto_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden bg-background text-foreground">
      <style>{css}</style>
      <TopRow />
      <AsksPage asks={asks} state={state} parts={parts} actions={actions} mayPress initial={{ scope, open, edit }} />
    </div>
  );
}

// One export a scene, so a picture holds one window.
export const AsksList = () => <AsksPreview scene="list" />;
export const AsksAll = () => <AsksPreview scene="all" />;
export const AsksOpen = () => <AsksPreview scene="open" />;
export const AsksWrong = () => <AsksPreview scene="wrong" />;
export const AsksEdit = () => <AsksPreview scene="edit" />;
export const AsksBurst = () => <AsksPreview scene="burst" />;
export const AsksProposed = () => <AsksPreview scene="proposed" />;
export const AsksEmpty = () => <AsksPreview scene="empty" />;
export const AsksLoading = () => <AsksPreview scene="loading" />;
export const AsksOffline = () => <AsksPreview scene="offline" />;
