// A preview frame for `bun run ui:preview src/renderer/src/work/watch/SubagentView.preview.tsx#SubagentViewPreview --width 864`:
// a Work thread with subagents at work on its sheet, and a subagent shown in the thread's chat place
// (docs/DESIGN.md "A subagent in a Work thread"): the real seat and the real sheet body on the sheet testkit's grid,
// the agents' ops laid as the host would and their touches heard (`prepare` in the fixtures), the column the real
// head over a stand-in transcript and the house composer.
import type { SheetMutationJson } from "@shared/contract-work-sheets";
import type { CanvasItem, CanvasKind } from "@shared/work";
import type { WorkingThing } from "@shared/work/working";
import { Composer } from "../../chrome/Composer";
import { composerFixtureBase } from "../../chrome/Composer.fixtures";
import { defineChunk } from "../../lib/lazyChunk";
import type { ShownSubagent } from "../../lib/subagentPort";
import { sessionStore } from "../../lib/tcserver/store";
import { workCanvasChunk } from "../../surfaces/chunks";
import { ChatColumn } from "../../surfaces/threads/chatSlots";
import { SurfaceSkeleton } from "../../surfaces/SurfaceSkeleton";
import { CanvasSeat } from "../canvas/CanvasSeat";
import type { CanvasBodyProps, CanvasKindDef } from "../canvas/kind";
import { CANVAS } from "../canvas/registry";
import { applyCanvasPush, resetCanvasStore, setWatch } from "../canvas/store";
import * as SheetBody from "../sheets/SheetBody";
import { BUDGET } from "../sheets/SheetBody.preview.fixtures";
import { resetSheetSyncs } from "../sheets/sync";
import { fakeGrid, fakeSheetHost, sheetView, type FakeGrid, type FakeSheetHost } from "../sheets/testkit";
import { WatchHead } from "./SubagentColumn";
import { noteSeat } from "./elsewhere";
import { registry } from "../../lib/connection";
import { WrittenTints as WrittenTintsAt } from "../docs/writtenTint";
import { applyTouch, resetTouches } from "./touches";
import { startWatch } from "./watchSeat";

export type WatchMoment = "thread" | "following" | "left" | "nofile" | "finished" | "at680" | "at679" | "at500" | "loading" | "document" | "mail" | "seating" | "copy" | "away";

void workCanvasChunk.load();

const KID = "preview-kid";
const SIB = "preview-sib";
/** What each moment's host and grid are, for its fixture's `prepare` to land the agents' ops on. */
const stages = new Map<WatchMoment, { host: FakeSheetHost; grid: FakeGrid; pane: string; sheet: string; notes: string }>();

const set = (row: number, col: number, v: number | string): SheetMutationJson => ({ id: "sheet.mutation.set-range-values", params: { unitId: "book", subUnitId: "budget", cellValue: { [row]: { [col]: { v } } } } });

function row(id: string, pane: string, title: string, agentType: string, status: string, things: WorkingThing[]) {
  sessionStore.adopt({ id, parentId: pane, environmentId: "local", status, archived: false, workspaceId: "ws", projectId: null, scope: "work", title, agentType, working: { things }, createdAt: 0, updatedAt: 0 } as never);
}

/** After the first render: once the grid is up, each agent's op lands on it and its touch reaches the seat. */
export async function landAgents(moment: WatchMoment): Promise<void> {
  const stage = stages.get(moment);
  if (!stage || moment === "nofile" || moment === "loading" || moment === "copy" || moment === "away") return;
  // The watch's answer names the thing with no tab: its tab and its refusal take the file's name.
  if (moment === "seating") {
    await new Promise((done) => setTimeout(done, 20));
    return;
  }
  // The other agent at work on the draft: its face in the mail kind's bar.
  if (moment === "mail") {
    applyTouch("local", { push: "work.touch", pane: stage.pane, by: SIB, ref: "r-mail", item: `${stage.pane}-mail`, effect: "write", seq: 1, at: 0 });
    await new Promise((done) => setTimeout(done, 20));
    return;
  }
  if (moment === "document") {
    applyTouch("local", { push: "work.touch", pane: stage.pane, by: KID, ref: `r-${stage.notes}`, item: stage.notes, effect: "write", where: { block: 2 }, seq: 1, at: 0 });
    // The editor takes the write's change, as the app's does once its frames come: the mark is laid then.
    for (const changed of [...notesChanged]) changed();
    await new Promise((done) => setTimeout(done, 20));
    return;
  }
  for (let i = 0; i < 40 && !stage.grid.listening(); i++) await new Promise((done) => setTimeout(done, 10));
  const touch = (by: string, item: string, seq: number) => applyTouch("local", { push: "work.touch", pane: stage.pane, by, ref: `r-${item}`, item, effect: "write", seq, at: 0 });
  // A finished subagent's last write is in its file; it touches nothing now.
  stage.host.land([set(3, 3, 425), set(3, 4, 5950)], `agent:local:${KID}`);
  if (moment !== "finished") touch(KID, stage.sheet, 1);
  if (moment === "thread" || moment === "following") {
    stage.host.land([set(6, 3, 60), set(6, 4, 2520)], `agent:local:${SIB}`);
    touch(SIB, stage.sheet, 2);
  }
  if (moment === "thread") touch(SIB, stage.notes, 3);
  await new Promise((done) => setTimeout(done, 20));
}

/**
 * `capture`: the page width a shot is taken at (`--props '{"capture":500}' --shot-widths 500`), so each scene opens as
 * the seat's measure would open it in a pane that wide: the page's 24px padding and the frame's border off each side.
 */
export function SubagentViewPreview({ moment = "following", capture }: { moment?: WatchMoment; capture?: number }) {
  resetCanvasStore();
  resetSheetSyncs();
  resetTouches();
  const pane = `preview-watch-${moment}`;
  const sheet = `${pane}-budget`;
  const notes = `${pane}-notes`;
  const items: CanvasItem[] = [
    { id: sheet, sessionId: pane, workspaceId: "ws", kind: "sheet" as CanvasKind, title: "Nationals travel budget.xlsx", source: { at: "lifeos", table: "sheets", id: "budget" }, state: "open", position: 0, rev: 0, createdAt: 0, updatedAt: 0 },
    { id: notes, sessionId: pane, workspaceId: "ws", kind: "document" as CanvasKind, title: "Travel notes", source: { at: "lifeos", table: "docs", id: "notes" }, state: "open", position: 1, rev: 0, createdAt: 0, updatedAt: 0 },
  ];
  const host = fakeSheetHost({ ...sheetView({ store: "tcsheet", mode: "writes", name: "Nationals travel budget.xlsx" }), itemId: sheet }, BUDGET);
  const grid = fakeGrid({ columns: 7 });
  stages.set(moment, { host, grid, pane, sheet, notes });

  sessionStore.adopt({ id: pane, parentId: null, environmentId: "local", status: "running", archived: false, workspaceId: "ws", projectId: null, scope: "work", title: "Nationals travel", createdAt: 0, updatedAt: 0 } as never);
  const onSheet: WorkingThing = { ref: `r-${sheet}`, kind: "sheet", item: sheet, effect: "write" };
  const mail = `${pane}-mail`;
  if (moment === "mail") items.push({ id: mail, sessionId: pane, workspaceId: "ws", kind: "mail" as CanvasKind, title: "Hotel block for nationals", source: { at: "lifeos", table: "outbox", id: "draft-1" }, state: "open", position: 2, rev: 0, createdAt: 0, updatedAt: 0 });
  const own: WorkingThing[] =
    moment === "nofile"
      ? []
      : moment === "document"
        ? [{ ref: `r-${notes}`, kind: "document", item: notes, effect: "write" }]
        : moment === "mail"
          ? [{ ref: `r-${mail}`, kind: "mail", item: mail, effect: "write" }]
          : moment === "seating"
            ? [{ ref: "r-new", kind: "sheet", effect: "write" }]
            : [onSheet];
  row(KID, pane, "Rate the flights", "implementer", moment === "finished" ? "done" : "running", own);
  row(SIB, pane, "Price the meals", "explorer", "running", moment === "following" ? [onSheet] : [{ ref: `r-${notes}`, kind: "document", item: notes, effect: "write" }, onSheet]);

  const deps = { host, grid };
  const module = {
    Body: (props: CanvasBodyProps) => <SheetBody.Body {...(props as CanvasBodyProps<undefined>)} {...deps} />,
    Bar: (props: CanvasBodyProps) => <SheetBody.Bar {...(props as CanvasBodyProps<undefined>)} {...deps} />,
  };
  const chunk = defineChunk(`preview-watch-sheet-${moment}`, () => Promise.resolve(module));
  void chunk.load();
  const docChunk = defineChunk(`preview-watch-doc-${moment}`, () => Promise.resolve({ Body: NotesBody }));
  void docChunk.load();
  const kinds: Record<CanvasKind, CanvasKindDef> = { ...CANVAS, sheet: { ...CANVAS.sheet, chunk: chunk as never }, document: { ...CANVAS.document, history: false, chunk: docChunk as never } };
  applyCanvasPush({ sessionId: pane, items, opened: sheet });

  // A copy of a file on his Mac, made at 2:04 PM: the seat's answer as the host gives it (no link in a static page asks).
  macDown.on = moment === "away";
  if (moment === "copy" || moment === "away") noteSeat("local", KID, `r-${sheet}`, { item: items[0]!, copy: { host: PREVIEW_MAC, at: COPY_AT } });
  const shown = moment !== "thread";
  const child: ShownSubagent | null = shown ? { id: KID, environmentId: "local", byKey: false, from: null } : null;
  // A general scene's pane is the page's width less its padding and border: below 680px it opens folded on its file.
  const narrowPage = capture !== undefined && capture - 2 * 24 - 2 < 680;
  if (child && narrowPage) setWatch(pane, startWatch(KID, true, own.length > 0));
  if (moment === "left") setWatch(pane, { ...startWatch(KID, narrowPage, true), following: false, picked: `r-${sheet}` });
  // The width scenes are panes of that width, in the shot as in the window: CSS folds the split below 680px by its
  // container. The view's opening state is the one the seat's measure stores at that width (a static page has no
  // layout to measure; CanvasSeat.watch.dom.test.tsx proves the measure): folded on the file below 680px.
  const paneWidth = moment === "at680" ? 680 : moment === "at679" ? 679 : moment === "at500" ? 500 : 0;
  if (paneWidth) setWatch(pane, startWatch(KID, paneWidth < 680, true));
  const composer = <Composer {...composerFixtureBase} sessionId={child ? KID : pane} />;
  return (
    // The frame's 1px border sits outside the pane's width.
    <div className={`flex h-[560px] overflow-hidden rounded-xl border border-border ${paneWidth ? "max-w-none shrink-0" : "w-full"}`} style={paneWidth ? { width: paneWidth + 2 } : undefined}>
      <CanvasSeat
        session={{ id: pane, environmentId: "local" }}
        kinds={kinds}
        watch={child ? { child, column: (back) => <Column moment={moment} composer={composer} onBack={back} /> } : undefined}
      >
        <div className="flex min-h-0 flex-1 flex-col justify-end">
          <ChatColumn slots={{ transcript: <Transcript lines={THREAD_LINES} />, strip: null, composer }} />
        </div>
      </CanvasSeat>
    </div>
  );
}

/** A stand-in document whose blocks lie where the static page draws them, so the real tint layer measures them. */
const NOTES = ["Travel notes", "Flights: 14 seats until Friday.", "Hotel: 7 rooms for 3 nights.", "Meals: $55 a day each."];
const BLOCK_TOP = [0, 40, 72, 104];
/** Who hears the stand-in editor take a change: the tint layer, which lays a write's mark then. */
const notesChanged = new Set<() => void>();
const NOTES_EDITOR = {
  document: NOTES.map((_, i) => ({ id: `b${i}` })),
  domElement: {
    querySelector: (sel: string) => {
      const i = Number(/b(\d+)/.exec(sel)?.[1]);
      return { getBoundingClientRect: () => ({ top: BLOCK_TOP[i] - 2, bottom: BLOCK_TOP[i] + 26, left: -4, right: 236, width: 240, height: 28 }), closest: () => null };
    },
  },
  onChange: (listener: () => void) => (notesChanged.add(listener), () => notesChanged.delete(listener)),
};
function NotesBody({ item, env }: CanvasBodyProps) {
  const editor = NOTES_EDITOR;
  return (
    <div className="px-6 pt-8">
      <div className="relative mx-auto max-w-[724px] pl-[52px] max-[640px]:pl-0">
        <WrittenTintsAt env={env} item={item} editor={editor as never} />
        {NOTES.map((text, i) => (
          <div key={text} className={i === 0 ? "h-10 truncate text-lg leading-[26px] font-semibold" : "h-8 truncate text-[15px] leading-6"}>
            {text}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The preview's other computer: his Mac, its link up but for the holder-away scene. */
const PREVIEW_MAC = "env_preview_mac";
const COPY_AT = new Date(2026, 10, 30, 14, 4).getTime();
const macDown = { on: false };
{
  const attached = sessionStore.attachedEnvironmentFor.bind(sessionStore);
  sessionStore.attachedEnvironmentFor = (host) => (host === PREVIEW_MAC ? "preview-mac" : attached(host));
  const status = registry.statusOf.bind(registry);
  registry.statusOf = ((id: string) => (id === "preview-mac" ? { ...status(id), transport: macDown.on ? "closed" : "open", attempts: 1 } : status(id))) as typeof registry.statusOf;
  const environment = registry.environment.bind(registry);
  registry.environment = ((id: string) => (id === "preview-mac" ? { id, name: "Landon's Mac" } : environment(id))) as typeof registry.environment;
  // This computer's watch answers the names of the "No copy yet" scene's thing, as the host would; nothing else changes.
  const linkOf = registry.linkOf.bind(registry);
  registry.linkOf = ((env: string) => {
    const link = linkOf(env);
    if (env !== "local") return link;
    const request = (method: string, params?: { sessionId?: string; on?: boolean }, ...rest: unknown[]) => {
      const names = method === "work.watch" && params?.on ? WATCH_NAMES.get(params.sessionId ?? "") : undefined;
      return names ? Promise.resolve({ pane: params!.sessionId, names }) : (link.request as (...args: unknown[]) => Promise<unknown>)(method, params, ...rest);
    };
    return new Proxy(link, {
      get: (target, key) => {
        if (key === "request") return request;
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }) as typeof registry.linkOf;
}
/** The names the preview's watch answers, by pane. */
const WATCH_NAMES = new Map<string, { by: string; ref: string; kind: CanvasKind; title: string }[]>([["preview-watch-seating", [{ by: KID, ref: "r-new", kind: "sheet", title: "Hotel quotes.xlsx" }]]]);

const THREAD_LINES = ["Spawned Rate the flights", "Spawned Price the meals", "Two agents are filling in the budget. I'll check the totals when they finish."];
const KID_LINES = ["Read Nationals travel budget.xlsx", "Wrote D4:E4 on Budget", "The flights are $425 a seat on the group fare, so the line comes to $5,950."];

/** The transcript's place: a few of its lines, as the column would show them. */
function Transcript({ lines }: { lines: readonly string[] }) {
  return (
    <div className="flex flex-col gap-3 px-4 pb-4 text-[15px] leading-6">
      {lines.map((line) => (
        <div key={line} className={line.startsWith("Spawned") || line.startsWith("Read") || line.startsWith("Wrote") ? "text-[13px] text-muted-foreground" : "text-foreground"}>
          {line}
        </div>
      ))}
    </div>
  );
}

/** The subagent's column as SubagentColumn draws it: the real head over its transcript and composer, or its bones. */
function Column({ moment, composer, onBack }: { moment: WatchMoment; composer: React.ReactNode; onBack: (byKey: boolean) => void }) {
  return (
    <div data-watch-column={KID} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <WatchHead title="Rate the flights" onBack={onBack} />
      <div className="flex min-h-0 flex-1 flex-col justify-end">
        {moment === "loading" ? <SurfaceSkeleton kind="transcript" label="Loading thread" /> : <ChatColumn slots={{ transcript: <Transcript lines={moment === "nofile" ? KID_LINES.slice(2) : KID_LINES} />, strip: null, composer }} />}
      </div>
    </div>
  );
}
