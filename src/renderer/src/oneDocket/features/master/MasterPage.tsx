import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { PanelRight } from "../../../chrome/icons";
import { Bones } from "../../../components/bones";
import { Tabs, TabsIndicator, TabsList, TabsTrigger, TABS_PILL_TRIGGER } from "../../../components/ui/tabs";
import { cn } from "../../../lib/cn";
import type { MasterPageProps } from "../../../lib/threads/masterFacesPort";
import { useWorkLogShown } from "../../../lib/threads/workLog";
import { NARROW_FOLD, SplitShell, useShellWidth } from "../../../surfaces/threads/SplitShell";
import { faceOf, keepFace, type FaceId, type MasterFace } from "./faceMemory";
import { useBoundFaces, type SideFace } from "./faces";

/**
 * One Docket's master page (docs/agents/one-docket.md "The master page", his pick of look B): the board never leaves.
 * The master's column is the board, its work log a section under Needs you and over Working while he shows it (the
 * header's Work log, lib/threads/workLog.ts), the master's field docked under it. Beside it a pane holds the faces:
 * Sister and Resources, each bound by its own build (faces.tsx), and the master's own transcript, to watch what it is
 * doing without asking it. The transcript is mounted only while its face is in front.
 *
 * Wide, the pane folds from the header's toggle, at once, as the chat beside any board does (SplitShell), and the
 * faces share one segmented toggle at its head. Under SplitShell's narrow width the pane lies over the board's body
 * and one row of tabs heads the page instead: the board (Work log while the log shows), then each face. That row is
 * the one control there; the header has no toggle. Folded wide, no tab shows, so a face's unseen dot (the sister's new
 * answer) sits in the fold control's corner instead (`SideFace.Unseen`). The page keeps the face he left for this
 * window (faceMemory.ts).
 */

const FACES: readonly { id: FaceId; label: string }[] = [
  { id: "sister", label: "Sister" },
  { id: "resources", label: "Resources" },
  { id: "transcript", label: "Transcript" },
];

/** "Sister, Resources and Transcript": the fold control's name. */
const named = (labels: readonly string[]): string => (labels.length < 3 ? labels.join(" and ") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`);

/** The faces' toggle: the app's segmented `Tabs` at the header's 36px, its pill gliding, as the Outbox's head draws it. A
 *  face not in front carries its own mark. */
function FaceTabs({ tabs, value, onChange, marks, label }: { tabs: readonly { id: string; label: string }[]; value: string; onChange: (next: string) => void; marks: Partial<Record<string, ReactNode>>; label: string }) {
  return (
    <Tabs value={value} onValueChange={(next) => onChange(String(next))} className="min-w-0">
      <TabsList aria-label={label} className="relative bg-transparent p-0 group-data-[orientation=horizontal]/tabs:h-7">
        <TabsIndicator className="bg-foreground/7" />
        {tabs.map((tab) => (
          <TabsTrigger key={tab.id} value={tab.id} className={cn("h-7 gap-1.5 px-2.5 text-[13px]", TABS_PILL_TRIGGER)}>
            {tab.label}
            {tab.id !== value ? marks[tab.id] : null}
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
  const faces = FACES.filter(({ id }) => id === "transcript" || bound[id]);
  // A face he left that is no longer bound reads as the first that is.
  const shown = faces.find((f) => f.id === remembered.face) ?? faces[0]!;
  const face: MasterFace = { ...remembered, face: shown.id };
  const logShown = useWorkLogShown();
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
  // for its log while the log shows.
  const narrowTabs = (value: string) => <FaceTabs label="Master page" tabs={[{ id: "log", label: logShown ? "Work log" : "Board" }, ...faces]} value={value} onChange={pick} marks={marks} />;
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
          <FaceTabs label="Beside the board" tabs={faces} value={shown.id} onChange={pick} marks={marks} />
        ) : (
          // One face: its name, on the tabs' text edge, with no toggle of one.
          <span className="px-2.5 text-[13px] leading-5 font-medium text-foreground">{shown.label}</span>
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
