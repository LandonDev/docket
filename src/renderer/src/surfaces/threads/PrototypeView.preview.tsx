// bun run ui:preview src/renderer/src/surfaces/threads/PrototypeView.preview.tsx#PrototypeShowing --shot --fresh
// Exports PrototypeShowing, PrototypeCompare, PrototypeRounds, PrototypeBuilding, PrototypeNarrow and BoardRowLooks.
// Static shells: fixture looks whose pictures are drawn here, no drag, chat or lightbox motion.
import { useEffect, useRef, type ReactNode } from "react";
import type { DigestLooks, Look, ThreadLooks } from "@shared/looks";
import { digestLooks } from "@shared/looks";
import { registry } from "../../lib/connection/registry";
import { applyLooksPush } from "../../lib/looks";
import type { Block, Session } from "../../lib/session";
import type { SessionMeta } from "../../lib/tcserver/types";
import { AgentTranscript } from "../AgentTranscript";
import { MasterRowView } from "./master/MasterRow";
import { previewNow } from "./previewThreads";
import { lookPicture, lookPictureSize, hasLookPicture } from "./prototype/lookPictures.fixtures";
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
            if (method === "looks.build") return new Promise(() => {});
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
