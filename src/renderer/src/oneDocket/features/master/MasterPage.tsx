import { Suspense, useEffect, useState, type ReactNode } from "react";
import { PanelRight } from "../../../chrome/icons";
import { Bones } from "../../../components/bones";
import { Tabs, TabsIndicator, TabsList, TabsTrigger, TABS_PILL_TRIGGER } from "../../../components/ui/tabs";
import { cn } from "../../../lib/cn";
import type { MasterPageProps } from "../../../lib/threads/masterFacesPort";
import { NARROW_FOLD, SplitShell, useShellWidth } from "../../../surfaces/threads/SplitShell";
import { faceOf, keepFace, type MasterFace } from "./faceMemory";
import { useBoundFaces, type SideFace, type SideFaceId } from "./faces";

/**
 * One Docket's master page (docs/agents/one-docket.md "The master page", his pick of look B): the work log never
 * leaves. The master's column is the board, its log a section under Needs you and over Working, the master's field
 * docked under it. Beside it a pane holds the faces that answer and keep, Sister and Resources, each bound by its own
 * build (faces.tsx). Until one is bound the page is the board alone: no toggle, no pane, nothing new in the header.
 *
 * Wide, the pane folds from the header's toggle, at once, as the chat beside any board does (SplitShell), and two
 * faces share one segmented toggle at its head. Under SplitShell's narrow width the pane lies over the board's body
 * and one row of tabs heads the page instead: Work log, then each bound face. That row is the one control there; the
 * header has no toggle. Folded wide, no tab shows, so a face's unseen dot (the sister's new answer) sits in the fold
 * control's corner instead (`SideFace.Unseen`). The transcript (the board's fold, "Transcript") takes the board's place; the log and the
 * transcript are never both mounted. The page keeps the face he left for this window (faceMemory.ts).
 */

const FACES: readonly { id: SideFaceId; label: string }[] = [
  { id: "sister", label: "Sister" },
  { id: "resources", label: "Resources" },
];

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

export function MasterPage({ masterId, environmentId, workspaceId, title, actions, held, split, board, chat, showBoard, onCovered }: MasterPageProps) {
  // The face he left, read again when the page shows another master.
  const [kept, setKept] = useState(() => ({ masterId, face: faceOf(workspaceId, masterId) }));
  const remembered = kept.masterId === masterId ? kept.face : faceOf(workspaceId, masterId);
  if (kept.masterId !== masterId) setKept({ masterId, face: remembered });
  const setFace = (next: MasterFace) => {
    setKept({ masterId, face: next });
    keepFace(workspaceId, masterId, next);
  };
  const bound = useBoundFaces();
  const faces = FACES.filter(({ id }) => bound[id]);
  // A face he left that is no longer bound reads as the first that is.
  const shown = faces.find((f) => f.id === remembered.face) ?? faces[0];
  const face: MasterFace = shown ? { ...remembered, face: shown.id } : { ...remembered, open: false };
  const shellWidth = useShellWidth(split.rootRef, true);
  const narrow = shellWidth > 0 && shellWidth < NARROW_FOLD;
  const covered = face.open && narrow;
  useEffect(() => onCovered(covered), [covered, onCovered]);

  const marks: Partial<Record<string, ReactNode>> = {};
  for (const { id } of faces) {
    const Mark = bound[id]?.Mark;
    if (Mark) marks[id] = <Mark masterId={masterId} environmentId={environmentId} />;
  }
  const pick = (next: string) => (next === "log" ? setFace({ ...face, open: false }) : setFace({ open: true, face: next as SideFaceId }));
  // Words she placed in the master's draft: the field is before him, the log with it.
  const told = () => {
    if (narrow) setFace({ ...face, open: false });
    requestAnimationFrame(() => split.rootRef.current?.querySelector<HTMLElement>("[data-board] .composer-field")?.focus());
  };
  // Narrow, one row of tabs heads the page, over the board and over the pane that lies on it: Work log first.
  const narrowTabs = (value: string) => <FaceTabs label="Master page" tabs={[{ id: "log", label: "Work log" }, ...faces]} value={value} onChange={pick} marks={marks} />;
  const shownFace = shown ? bound[shown.id] : null;
  // Folded on a wide window no tab shows: what a face holds unseen goes on the fold control, once.
  const Unseen = faces.map(({ id }) => bound[id]?.Unseen).find(Boolean);
  const foldMark = !face.open && Unseen ? <Unseen masterId={masterId} environmentId={environmentId} /> : undefined;

  const pane =
    shown && shownFace ? (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-master-faces={shown.id}>
        <div className={HEAD}>
          {narrow ? (
            narrowTabs(shown.id)
          ) : faces.length > 1 ? (
            <FaceTabs label="Beside the work log" tabs={faces} value={shown.id} onChange={pick} marks={marks} />
          ) : (
            // One face: its name, on the tabs' text edge, with no toggle of one.
            <span className="px-2.5 text-[13px] leading-5 font-medium text-foreground">{shown.label}</span>
          )}
        </div>
        <FaceBody key={shown.id} face={shownFace} masterId={masterId} environmentId={environmentId} onTold={told} />
      </div>
    ) : null;
  return (
    <SplitShell
      board={
        <>
          {narrow && shown ? <div className={HEAD}>{narrowTabs("log")}</div> : null}
          {showBoard ? board : chat}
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
      // No face bound: nothing to open. Narrow: the row of tabs is the one control.
      chatToggle={shown && !narrow ? { label: faces.map((f) => f.label).join(" and "), icon: PanelRight, mark: foldMark } : false}
    />
  );
}
