// bun run ui:preview src/renderer/src/surfaces/threads/PrototypeView.preview.tsx#PrototypeShowing --shot --fresh
// Exports PrototypeShowing, PrototypeCompare, PrototypeRounds, PrototypeBuilding, PrototypeNarrow, BoardRowLooks,
// PrototypeStage, PrototypeStagePhone, PrototypeStageOff, PrototypeCompareLive and PrototypesPlace.
// Static shells: fixture looks whose pictures are drawn here, no drag, chat or lightbox motion.
import { useEffect, useRef, type ReactNode } from "react";
import type { DesignSystem } from "@shared/designSystem";
import type { DigestLooks, Look, LookNote, ThreadLooks } from "@shared/looks";
import { digestLooks } from "@shared/looks";
import { registry } from "../../lib/connection/registry";
import { applyLooksPush } from "../../lib/looks";
import type { Block, Session } from "../../lib/session";
import type { SessionMeta } from "../../lib/tcserver/types";
import { AgentTranscript } from "../AgentTranscript";
import { MasterRowView } from "./master/MasterRow";
import { previewNow } from "./previewThreads";
import { PrototypesPage } from "../PrototypesView";
import { setLiveHost } from "./prototype/LiveFrame";
import { LookStage } from "./prototype/LookStage";
import { lookPicture, lookPictureSize, hasLookPicture } from "./prototype/lookPictures.fixtures";
import { placeRows } from "./prototype/placeModel";
import { requestLookStage } from "./prototype/stageRequest";
import { PrototypeView } from "./PrototypeView";
import type { ThreadViewProps } from "./ThreadView";

/**
 * The prototype view drawn from fixture looks, for `bun run ui:preview
 * src/renderer/src/surfaces/threads/PrototypeView.preview.tsx#<Export>`.
 * Rendered by nothing in the app. A look's picture is a file on the
 * thread's host; here a stand-in link answers `attachment.read` with a
 * picture drawn below (a menu in four arrangements, the kind of thing a
 * prototype thread shows).
 */

export const previewClock = previewNow;

// ── the pictures: one menu, four arrangements (prototype/lookPictures.fixtures.ts) ──

const pathOf = (key: string): string => `/projects/menu/.temp-code/attachments/proto/looks/${key}.png`;

const linkOf = registry.linkOf.bind(registry);
registry.linkOf = ((id: string) => {
  const real = linkOf(id);
  return new Proxy(real, {
    get: (target, key, receiver) =>
      key === "request"
        ? async (method: string, params?: { path?: string }) => {
            if (method === "attachment.read" && params?.path) {
              const name = /\/looks\/(\w+)\.png$/.exec(params.path)?.[1];
              if (name && hasLookPicture(name)) return lookPicture(name);
              throw new Error("no such picture");
            }
            if (method === "looks.build" || method.startsWith("looks.note")) return new Promise(() => {});
            return target.request(method, params);
          }
        : Reflect.get(target, key, receiver),
  });
}) as typeof registry.linkOf;

// ── the looks ───────────────────────────────────────────────────────────

const look = (id: string, round: number, title: string, note: string, over: Partial<Look> = {}): Look => ({
  id,
  round,
  title,
  note,
  picture: pathOf(id.replace(/\d+$/, "")),
  thumb: pathOf(id.replace(/\d+$/, "")),
  width: lookPictureSize(id.replace(/\d+$/, ""))[0],
  height: lookPictureSize(id.replace(/\d+$/, ""))[1],
  branch: "proto/menu-looks",
  at: previewNow - 60_000,
  ...over,
});

const ROUND_ONE: Look[] = [
  look("head", 1, "Head", "The status leads the board; rows stay as they are", { url: "http://localhost:5199/looks/head" }),
  look("feed", 1, "Feed", "One list by time, newest first, in a reading column"),
  look("modes", 1, "Two modes", "Board and feed behind one switch, the rail on the left", { url: "http://localhost:5199/looks/modes" }),
  look("rail", 1, "Rail only", "The menu folds to glyphs; every row gets the width"),
];
const ROUND_TWO: Look[] = [
  look("modes2", 2, "Two modes, tighter", "Rows at 28px and no card round the head", { url: "http://localhost:5199/looks/modes-2" }),
  // A line long enough to wrap in compare: the frames under the captions still start on one line.
  look("tall", 2, "Two modes, one page", "The whole board on one long page with no switch: the feed runs under the board and the rail folds to glyphs past the fold"),
  // A look that only runs live: no picture was taken.
  look("live", 2, "Two modes, live only", "The switch remembers its side per thread", { picture: undefined, thumb: undefined, width: undefined, height: undefined, url: "http://localhost:5199/looks/modes-3" }),
];

const noop = () => {};
const blocks: Block[] = [
  { id: "ask", role: "user", text: "Prototype four looks of how the menu could sit beside the board." },
  { id: "reply", role: "assistant", text: "Four looks are pinned. They differ in where the status sits and how much the rail keeps. I would pick Two modes: it keeps the board he knows and adds the feed without a second place to look." },
];

function Chat() {
  return <AgentTranscript sessionId="proto-chat" turn={null} blocks={blocks} busy={false} cwd="/projects/menu" harness="claude" onApproval={noop} visible />;
}
const chat = <Chat />;

// ── his notes, and a look running live ──────────────────────────────────

const note = (id: string, lookId: string, text: string, over: Partial<LookNote> = {}): LookNote => ({ id, lookId, text, at: previewNow - 30_000, ...over });
/** Notes on the first round: two on Two modes (one on a point, one sent), one on Head. */
const NOTES: LookNote[] = [
  note("n1", "modes", "The switch should sit with the title, not float over the cards", { point: { x: 0.31, y: 0.06, what: 'the button "Board"' }, size: "Desktop", theme: "Dark" }),
  note("n2", "modes", "Keep the rail this wide", { sentAt: previewNow - 20_000 }),
  note("n3", "head", "Too much room over the first row", { point: { x: 0.5, y: 0.2 } }),
];

const SYSTEM: DesignSystem = {
  name: "Kobra on Base UI",
  docs: ["docs/DESIGN.md"],
  preview: "bun run ui:preview",
  sizes: [
    { name: "Desktop", width: 1280, height: 800 },
    { name: "Phone", width: 390, height: 844 },
  ],
  themes: [
    { name: "Light", scheme: "light" },
    { name: "Dark", scheme: "dark" },
  ],
};

/**
 * A stand-in for the window's live bridge: a look's page is its fixture
 * picture, drawn as the guest would be, and it says it has loaded. `off`
 * answers every ticket as a stopped server does.
 */
function standInLive(off = false): void {
  setLiveHost({
    bridge: () => ({
      ticket: async (url: string) => (off ? { ok: false as const, error: "No dev server of a thread is running on that port." } : { ok: true as const, src: url, partition: "look-live-5199" }),
      scheme: async () => {},
      reachable: async () => !off,
    }),
    opens: (url) => url,
    make: (doc, src) => {
      const el = doc.createElement("div");
      const name = /\/looks\/([a-z]+)/.exec(src)?.[1] ?? "modes";
      const img = doc.createElement("img");
      img.src = lookPicture(hasLookPicture(name) ? name : "modes");
      img.alt = "";
      img.style.cssText = "display:block;width:100%;height:100%;object-fit:cover;object-position:top left";
      el.append(img);
      queueMicrotask(() => el.dispatchEvent(new Event("did-finish-load")));
      return el;
    },
  });
}

function prototypeSession(id: string, status: Session["status"], doc: Omit<ThreadLooks, "sessionId">): Session {
  applyLooksPush("local", { sessionId: id, ...doc });
  return {
    id,
    environmentId: "local",
    harness: "claude",
    model: "claude-opus-5-5",
    title: "Menu looks",
    cwd: "/projects/menu",
    status,
    threadType: "prototype",
    loaded: true,
    blocks,
  } as unknown as Session;
}

const viewProps = (session: Session): ThreadViewProps => ({
  session,
  renderChat: () => chat,
  composing: false,
  onArmNewPass: noop,
  onOpenFile: noop,
  onOpenDiff: noop,
  onOpenSession: noop,
});

function Frame({ children, width, height = 620 }: { children: ReactNode; width?: number; height?: number }) {
  return (
    <div className="flex max-w-full border border-border bg-background" style={{ width: width ?? "100%", height }}>
      {children}
    </div>
  );
}

/** Presses a header toggle once it is drawn, so a static page shows the state behind it. */
function Pressed({ label, pressed, children }: { label: string; pressed: boolean; children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sync = () => frame.current?.querySelector<HTMLButtonElement>(`[aria-label="${label}"][aria-pressed="${!pressed}"]`)?.click();
    const observer = new MutationObserver(sync);
    if (!frame.current) return;
    observer.observe(frame.current, { subtree: true, attributes: true, childList: true });
    sync();
    return () => observer.disconnect();
  }, [label, pressed]);
  return (
    <div ref={frame} className="flex min-w-0 flex-1">
      {children}
    </div>
  );
}

/** The thread has stopped and shows its looks: the grid, the chat beside it. */
export function PrototypeShowing({ width }: { width?: number }) {
  return (
    <Frame width={width ?? 1240}>
      <PrototypeView {...viewProps(prototypeSession("proto-showing", "idle", { looks: ROUND_ONE, picks: [] }))} />
    </Frame>
  );
}

/** Compare: two looks side by side at the board's height, the strip under them; the chat folded for the room. */
export function PrototypeCompare({ width }: { width?: number }) {
  return (
    <Frame width={width ?? 1240}>
      <Pressed label="Conversation" pressed={false}>
        <Pressed label="Compare" pressed>
          <PrototypeView {...viewProps(prototypeSession("proto-compare", "idle", { looks: [...ROUND_ONE, ...ROUND_TWO], picks: [] }))} />
        </Pressed>
      </Pressed>
    </Frame>
  );
}

/** Two rounds, the newest first, with a pick made in it: the picked look in the selection's edge, Open build in Build this's place; a look that only runs live wears Open live on its frame. */
export function PrototypeRounds({ width }: { width?: number }) {
  return (
    <Frame width={width ?? 1240} height={900}>
      <PrototypeView
        {...viewProps(prototypeSession("proto-rounds", "idle", { looks: [...ROUND_ONE, ...ROUND_TWO], picks: [{ lookId: "modes2", threadId: "build-1", at: previewNow }] }))}
      />
    </Frame>
  );
}

/** Still building the round: two looks so far, the state line a count. */
export function PrototypeBuilding({ width }: { width?: number }) {
  return (
    <Frame width={width ?? 1240}>
      <PrototypeView {...viewProps(prototypeSession("proto-building", "running", { looks: ROUND_ONE.slice(0, 2), picks: [] }))} />
    </Frame>
  );
}

/** A narrow pane: the board whole, one column of looks, the chat folded over it. */
export function PrototypeNarrow() {
  return (
    <Frame width={420} height={720}>
      <Pressed label="Conversation" pressed={false}>
        <PrototypeView {...viewProps(prototypeSession("proto-narrow", "idle", { looks: ROUND_ONE, picks: [] }))} />
      </Pressed>
    </Frame>
  );
}

/** A prototype's rows on its master's board (the digest's `looks`): under Needs you its line says how many looks wait on his pick, the newest round under it as small pictures; picked, it is one Landed line. */
export function BoardRowLooks() {
  const meta = (id: string, title: string): SessionMeta =>
    ({ id, environmentId: "local", parentId: null, projectId: "p", threadType: "prototype", provider: "claude", model: "claude-opus-5-5", reasoning: "high", title, cwd: "/projects/menu", status: "idle", archived: false, createdAt: previewNow - 600_000, updatedAt: previewNow }) as SessionMeta;
  const seven = [...ROUND_ONE, ...ROUND_ONE.map((each) => ({ ...each, id: `${each.id}9` }))].slice(0, 7);
  const rows: { id: string; title: string; looks: DigestLooks; group: "needs" | "landed"; clock: string }[] = [
    { id: "r1", title: "Menu looks", looks: digestLooks({ status: "idle" }, { looks: ROUND_ONE, picks: [] })!, group: "needs", clock: "6m" },
    { id: "r2", title: "Board head looks", looks: digestLooks({ status: "idle" }, { looks: seven, picks: [] })!, group: "needs", clock: "41m" },
    { id: "r3", title: "Empty state looks", looks: digestLooks({ status: "idle" }, { looks: ROUND_ONE.slice(0, 1), picks: [] })!, group: "needs", clock: "2h" },
    { id: "r4", title: "Rail looks", looks: digestLooks({ status: "idle" }, { looks: ROUND_ONE, picks: [{ lookId: "modes", threadId: "b", at: previewNow }] })!, group: "landed", clock: "9:31 PM" },
  ];
  return (
    <div data-board-pane className="@container flex w-[460px] flex-col bg-background py-2">
      {rows.map((row) => (
        <MasterRowView
          key={row.id}
          meta={meta(row.id, row.title)}
          digest={{ looks: row.looks }}
          agents={null}
          landed={false}
          host={null}
          hostGlyph={() => null}
          onOpen={noop}
          menu={{ rowsFor: () => [], onPick: noop, onOpenChange: noop }}
          group={row.group}
          dense={row.group === "landed"}
          clock={row.clock}
        />
      ))}
    </div>
  );
}

const stageActions = { environmentId: "local", sessionId: "p1", building: null, picks: [], mayBuild: true, held: null, onBuild: noop };
const stageTarget = (sessionId: string) => ({ environmentId: "local", sessionId, may: true, held: null });

/** One look on the stage, running live at the desktop size: its notes under it, the pointed one a pin on the page. */
export function PrototypeStage({ width }: { width?: number }) {
  standInLive();
  const doc: ThreadLooks = { sessionId: "stage-one", looks: ROUND_ONE, picks: [], notes: NOTES };
  return (
    <Frame width={width ?? 1040} height={760}>
      <LookStage doc={doc} looks={doc.looks} mode={{ kind: "one", id: "modes" }} onMode={noop} view={{ size: "Desktop", theme: "Dark" }} onView={noop} designSystem={SYSTEM} actions={stageActions} target={stageTarget(doc.sessionId)} />
    </Frame>
  );
}

/** The same look at the phone size, in the light theme: the frame is the phone's shape at its own pixels. */
export function PrototypeStagePhone({ width }: { width?: number }) {
  standInLive();
  const doc: ThreadLooks = { sessionId: "stage-phone", looks: ROUND_ONE, picks: [{ lookId: "modes", threadId: "build-1", at: previewNow }], notes: [] };
  return (
    <Frame width={width ?? 1040} height={760}>
      <LookStage doc={doc} looks={doc.looks} mode={{ kind: "one", id: "modes" }} onMode={noop} view={{ size: "Phone", theme: "Light" }} onView={noop} designSystem={SYSTEM} actions={{ ...stageActions, picks: doc.picks }} target={stageTarget(doc.sessionId)} />
    </Frame>
  );
}

/** Its page didn't load: the look falls back to its picture and says so, with Try again; a pointed note made on the picture is its pin. */
export function PrototypeStageOff({ width }: { width?: number }) {
  standInLive(true);
  const doc: ThreadLooks = { sessionId: "stage-off", looks: ROUND_ONE, picks: [], notes: NOTES };
  return (
    <Frame width={width ?? 1040} height={760}>
      <LookStage doc={doc} looks={doc.looks} mode={{ kind: "one", id: "head" }} onMode={noop} view={{ size: null, theme: null }} onView={noop} designSystem={SYSTEM} actions={stageActions} target={stageTarget(doc.sessionId)} />
    </Frame>
  );
}

/** Compare, live: three looks side by side at one size and theme, the strip under them. */
export function PrototypeCompareLive({ width }: { width?: number }) {
  standInLive();
  const live = ROUND_ONE.map((each) => ({ ...each, url: `http://localhost:5199/looks/${each.id}` }));
  const doc: ThreadLooks = { sessionId: "stage-compare", looks: live, picks: [], notes: NOTES };
  return (
    <Frame width={width ?? 1240} height={640}>
      <LookStage doc={doc} looks={doc.looks} mode={{ kind: "compare", ids: ["head", "modes", "rail"] }} onMode={noop} view={{ size: "Desktop", theme: "Dark" }} onView={noop} designSystem={SYSTEM} actions={stageActions} target={stageTarget(doc.sessionId)} />
    </Frame>
  );
}

/** The whole view with a look on the stage and notes waiting: Send notes leads the header. */
export function PrototypeStageInView({ width }: { width?: number }) {
  standInLive();
  requestLookStage("proto-stage", "modes");
  return (
    <Frame width={width ?? 1240} height={720}>
      <PrototypeView {...viewProps(prototypeSession("proto-stage", "idle", { looks: [...ROUND_ONE, ...ROUND_TWO], picks: [], notes: NOTES }))} />
    </Frame>
  );
}

/** The Prototypes place: every prototype of a project, the newest look first; one with two rounds and a look built. */
export function PrototypesPlace({ width }: { width?: number }) {
  const thread = (id: string, title: string, over: object = {}) => ({ id, environmentId: "local", title, status: "idle", threadType: "prototype", parentId: null, projectId: "p", masterId: "m1", ...over });
  const docs: Record<string, ThreadLooks> = {
    t1: { sessionId: "t1", looks: [...ROUND_ONE, ...ROUND_TWO].map((each) => ({ ...each, at: previewNow - 120_000 })), picks: [{ lookId: "modes2", threadId: "build-1", at: previewNow }], notes: NOTES },
    t2: { sessionId: "t2", looks: ROUND_ONE.slice(0, 3).map((each) => ({ ...each, id: `${each.id}7`, at: previewNow - 86_400_000 * 2 })), picks: [] },
  };
  for (const doc of Object.values(docs)) applyLooksPush("local", doc);
  const rows = placeRows([thread("t1", "Menu looks"), thread("t2", "Empty state looks", { masterId: null, startedBy: "m2" })], (each) => docs[each.id], new Set(["p"]), (id) => ({ m1: "Update 40 Master", m2: "Docket Philosophy" })[id] ?? null);
  return (
    <Frame width={width ?? 1240} height={1100}>
      <PrototypesPage name="temp-code" rows={rows} read={{ state: "ready" }} onRetry={noop} onOpen={noop} system={{ name: "Kobra on Base UI", onEdit: noop }} now={previewNow} />
    </Frame>
  );
}
