import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { PanelRight } from "../../../chrome/icons";
import { Bones } from "../../../components/bones";
import { STATUS_WORD, StatusMark } from "../../../components/ui/status";
import { Tabs, TabsIndicator, TabsList, TabsTrigger, TABS_PILL_TRIGGER } from "../../../components/ui/tabs";
import { cn } from "../../../lib/cn";
import type { MasterPageProps } from "../../../lib/threads/masterFacesPort";
import { NARROW_FOLD, SplitShell, useShellWidth } from "../../../surfaces/threads/SplitShell";
import { faceOf, keepFace, type FaceId, type MasterFace } from "./faceMemory";
import { useBoundFaces, useTranscriptSign, type SideFace, type TranscriptSign } from "./faces";

/**
 * One Docket's master page (docs/agents/one-docket.md "The master page", his pick of look B): the board never leaves.
 * The master's column is the board, its work log a section under Needs you and over Working while he shows it (the
 * header's Work log, lib/threads/workLog.ts), the master's field docked under it. Beside it a pane holds the faces:
 * first the master's own transcript, to watch what it is doing without asking it, then Sister and Resources, each
 * bound by its own build (faces.tsx). The transcript is mounted only while its face is in front; its tab says, face
 * in front or not, whether the master works or watches (`TranscriptSign`).
 *
 * Wide, the pane folds from the header's toggle, at once, as the chat beside any board does (SplitShell), and the
 * faces share one segmented toggle at its head. Under SplitShell's narrow width the pane lies over the board's body
 * and one row of tabs heads the page instead: Board, then each face. That row is
 * the one control there; the header has no toggle. Folded wide, no tab shows, so a face's unseen dot (the sister's new
 * answer) sits in the fold control's corner instead (`SideFace.Unseen`). The master's sign does not go there: folded,
 * the board's head is before him and says the master's state and live line already. The page keeps the face he left
 * for this window (faceMemory.ts).
 */

const FACES: readonly { id: FaceId; label: string }[] = [
  { id: "transcript", label: "Transcript" },
  { id: "sister", label: "Sister" },
  { id: "resources", label: "Resources" },
];

/** "Transcript, Sister and Resources": the fold control's name. */
const named = (labels: readonly string[]): string => (labels.length < 3 ? labels.join(" and ") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`);

/**
 * The Transcript tab's sign: the app's own mark for the state (`StatusMark`, docs/DESIGN.md "Status vocabulary": the
 * spinner while the master's turn runs, the ring while it watches), so the state looks here as it does on a thread's
 * row and at the transcript's foot, and a change between the two cross-fades as the mark's does. Nothing at rest. Its
 * 14px box is always there, so the tab keeps its width, its name its place and its neighbours theirs when the sign
 * comes and goes. The tab's name says the state in words ("Transcript: working"); the glyph is hidden from a screen
 * reader. The words are the state's own (`STATUS_WORD`): a tab's name has no room for a watching thread's line, so
 * this is a place "where no line is at hand", and the line itself stands at the transcript's foot.
 */
function Sign({ state }: { state: TranscriptSign | null }) {
  return (
    <span data-transcript-sign={state ?? ""} className="grid size-3.5 shrink-0 place-items-center">
      {state ? (
        <>
          <span className="sr-only">: {STATUS_WORD[state].toLowerCase()}</span>
          <StatusMark state={state} word={false} aria-hidden />
        </>
      ) : null}
    </span>
  );
}

/** The room the sign's box takes at the Transcript tab's end: 4px after the name and 4px before the tab's edge, as a
 *  chip's trailing glyph sits. That is 12px more than a tab's own 10px. */
const SIGN_ROOM = "gap-1 pe-1";

/** The pill behind the Transcript tab while there is no sign: it stops 10px after the name, as it does on every other
 *  tab, and leaves the sign's 12px outside it. When the sign comes the pill grows over it on the glide it already
 *  has (`TabsIndicator`; reduced motion jumps); the tab, its name and its neighbours stay where they are. */
const PILL_AT_REST = "w-[calc(var(--active-tab-width)-0.75rem)]";

/** The faces' toggle: the app's segmented `Tabs` at the header's 36px, its pill gliding, as the Outbox's head draws it. A
 *  face not in front carries its own mark; the Transcript tab carries the master's sign whichever face is in front. */
function FaceTabs({ tabs, value, onChange, marks, sign, label }: { tabs: readonly { id: string; label: string }[]; value: string; onChange: (next: string) => void; marks: Partial<Record<string, ReactNode>>; sign: TranscriptSign | null; label: string }) {
  return (
    <Tabs value={value} onValueChange={(next) => onChange(String(next))} className="min-w-0">
      <TabsList aria-label={label} className="relative bg-transparent p-0 group-data-[orientation=horizontal]/tabs:h-7">
        <TabsIndicator className={cn("bg-foreground/7", value === "transcript" && !sign && PILL_AT_REST)} />
        {tabs.map((tab) => (
          <TabsTrigger key={tab.id} value={tab.id} className={cn("h-7 gap-1.5 px-2.5 text-[13px]", TABS_PILL_TRIGGER, tab.id === "transcript" && SIGN_ROOM)}>
            {tab.label}
            {tab.id === "transcript" ? <Sign state={sign} /> : tab.id !== value ? marks[tab.id] : null}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/** The 36px row a face's name stands in: the header's height and hairline, so the pane's head and the board's line up.
 *  The row's 6px and a tab's 10px put the name on the pane's 16px text edge, where its body starts. */
const HEAD = "flex h-9 shrink-0 items-center border-b border-border px-1.5";

/** While a face's own code loads: a sample of what it holds, drawn as bones (components/bones.tsx). The face draws
 *  its own waits once it is there. */
function FaceWait() {
  return (
    <Bones label="Loading">
      <div className="flex flex-col gap-3 px-4 pt-4 text-[13px] leading-5">
        <p className="self-end">Where is the release at?</p>
        <p>Two threads landed and the third is in review. The release waits on its gate.</p>
      </div>
    </Bones>
  );
}

function FaceBody({ face, masterId, environmentId, onTold }: { face: SideFace; masterId: string; environmentId: string; onTold: () => void }) {
  const Body = face.Body;
  return (
    <Suspense fallback={<FaceWait />}>
      <Body masterId={masterId} environmentId={environmentId} onTold={onTold} />
    </Suspense>
  );
}

export function MasterPage({ masterId, environmentId, workspaceId, title, actions, held, split, board, transcript, toTranscript, onCovered }: MasterPageProps) {
  // The face he left, read again when the page shows another master.
  const [kept, setKept] = useState(() => ({ masterId, face: faceOf(workspaceId, masterId) }));
  const remembered = kept.masterId === masterId ? kept.face : faceOf(workspaceId, masterId);
  if (kept.masterId !== masterId) setKept({ masterId, face: remembered });
  const setFace = (next: MasterFace) => {
    setKept({ masterId, face: next });
    keepFace(workspaceId, masterId, next);
  };
  // A press that asks for a moment of the master's transcript (a line of the log) brings its face forward.
  const asked = useRef(toTranscript);
  useEffect(() => {
    if (asked.current === toTranscript) return;
    asked.current = toTranscript;
    const next: MasterFace = { open: true, face: "transcript" };
    setKept({ masterId, face: next });
    keepFace(workspaceId, masterId, next);
  }, [toTranscript, masterId, workspaceId]);
  const bound = useBoundFaces();
  const sign = useTranscriptSign(masterId);
  const faces = FACES.filter(({ id }) => id === "transcript" || bound[id]);
  // A face he left that is no longer bound reads as the first that is.
  const shown = faces.find((f) => f.id === remembered.face) ?? faces[0]!;
  const face: MasterFace = { ...remembered, face: shown.id };
  const shellWidth = useShellWidth(split.rootRef, true);
  const narrow = shellWidth > 0 && shellWidth < NARROW_FOLD;
  const covered = face.open && narrow;
  useEffect(() => onCovered(covered), [covered, onCovered]);

  const marks: Partial<Record<string, ReactNode>> = {};
  for (const { id } of faces) {
    const Mark = id === "transcript" ? undefined : bound[id]?.Mark;
    if (Mark) marks[id] = <Mark masterId={masterId} environmentId={environmentId} />;
  }
  const pick = (next: string) => (next === "log" ? setFace({ ...face, open: false }) : setFace({ open: true, face: next as FaceId }));
  // Words she placed in the master's draft: the field is before him, the log with it.
  const told = () => {
    if (narrow) setFace({ ...face, open: false });
    requestAnimationFrame(() => split.rootRef.current?.querySelector<HTMLElement>("[data-board] .composer-field")?.focus());
  };
  // Narrow, one row of tabs heads the page, over the board and over the pane that lies on it: the board first, named
  // Board whether its log shows or not.
  const narrowTabs = (value: string) => <FaceTabs label="Master page" tabs={[{ id: "log", label: "Board" }, ...faces]} value={value} onChange={pick} marks={marks} sign={sign} />;
  const shownFace = shown.id === "transcript" ? null : bound[shown.id];
  // Folded on a wide window no tab shows: what a face holds unseen goes on the fold control, once.
  const Unseen = faces.map(({ id }) => (id === "transcript" ? undefined : bound[id]?.Unseen)).find(Boolean);
  const foldMark = !face.open && Unseen ? <Unseen masterId={masterId} environmentId={environmentId} /> : undefined;

  const pane = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-master-faces={shown.id}>
      <div className={HEAD}>
        {narrow ? (
          narrowTabs(shown.id)
        ) : faces.length > 1 ? (
          <FaceTabs label="Beside the board" tabs={faces} value={shown.id} onChange={pick} marks={marks} sign={sign} />
        ) : (
          // One face, the transcript: its name, on the tabs' text edge, with no toggle of one, and its sign after it.
          <span className="flex items-center gap-1 px-2.5 text-[13px] leading-5 font-medium text-foreground">
            {shown.label}
            <Sign state={sign} />
          </span>
        )}
      </div>
      {shownFace ? (
        <FaceBody key={shown.id} face={shownFace} masterId={masterId} environmentId={environmentId} onTold={told} />
      ) : face.open ? (
        // The transcript only while he looks at it: a long master's rows cost nothing behind another face or a fold.
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-master-transcript>
          {transcript}
        </div>
      ) : null}
    </div>
  );
  return (
    <SplitShell
      board={
        <>
          {narrow ? <div className={HEAD}>{narrowTabs("log")}</div> : null}
          {board}
        </>
      }
      chat={pane}
      hasBoard
      splitState={split}
      collapsed={!face.open}
      onToggleChat={(open) => setFace({ ...face, open })}
      title={title}
      actions={actions}
      held={held}
      narrowFold
      // Narrow: the row of tabs is the one control.
      chatToggle={narrow ? false : { label: named(faces.map((f) => f.label)), icon: PanelRight, mark: foldMark }}
    />
  );
}
