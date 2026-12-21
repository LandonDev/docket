import { createContext, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { PanelRight } from "../../../chrome/icons";
import { Bones } from "../../../components/bones";
import { STATUS_WORD, StatusMark } from "../../../components/ui/status";
import { Tabs, TabsIndicator, TabsList, TabsTrigger, TABS_PILL_TRIGGER } from "../../../components/ui/tabs";
import { cn } from "../../../lib/cn";
import { DUR, EASE_OUT_CSS } from "../../../lib/ease";
import { reducedMotion } from "../../../lib/motion";
import { SwapIcon } from "../../../motion/IconSwap";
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
 * answer, a new resource) sits in the fold control's corner instead (`SideFace.Unseen`), and the control wears the
 * Transcript's working mark while the master's turn runs (`FoldGlyph`): it stands for the tabs it folds. It says
 * nothing while the master watches or rests; the board's head says those. The page keeps the face he left for this
 * window (faceMemory.ts).
 */

const FACES: readonly { id: FaceId; label: string }[] = [
  { id: "transcript", label: "Transcript" },
  { id: "sister", label: "Sister" },
  { id: "resources", label: "Resources" },
];

/** "Transcript, Sister and Resources": the fold control's name. */
const named = (labels: readonly string[]): string => (labels.length < 3 ? labels.join(" and ") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`);

/**
 * A tab's box: 14px at the tab's end, always there, so the tab keeps its width, its name its place and its neighbours
 * theirs when a mark comes and goes. Every face's tab has one, and the three behave as one control. What stands in it
 * is the app's own: the status vocabulary's mark (`StatusMark`, docs/DESIGN.md "Status vocabulary") or the kit's
 * `UnreadMark`, with hidden words that join the tab's name; the glyph is hidden from a screen reader.
 */
function MarkBox({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span data-tab-mark={id} className="grid size-3.5 shrink-0 place-items-center">
      {children}
    </span>
  );
}

/**
 * The Transcript tab's sign: the spinner while the master's turn runs, the ring while it watches, so the state looks
 * here as it does on a thread's row and at the transcript's foot, and a change between the two cross-fades as the
 * mark's does. Nothing at rest. The tab's name says the state in the vocabulary's own word ("Transcript: working"):
 * a tab's name has no room for a watching thread's line, so this is a place "where no line is at hand", and the line
 * itself stands at the transcript's foot.
 */
function TranscriptMark({ state, pressed }: { state: TranscriptSign | null; pressed: boolean }) {
  // Come by his press from nothing, the mark grows in as a glyph does when a state changes (`glyph-in`, the status
  // mark's own entrance; reduced motion fades): something moves where his send went. Never at mount, and never for
  // a state the host brought.
  const [shown, setShown] = useState({ state, grow: false });
  if (shown.state !== state) setShown({ state, grow: shown.state === null && state !== null && pressed });
  return state ? (
    <>
      <span className="sr-only">: {STATUS_WORD[state].toLowerCase()}</span>
      <span data-grow={shown.grow ? "" : undefined} className={cn("grid place-items-center", shown.grow && "glyph-in")}>
        <StatusMark state={state} word={false} aria-hidden />
      </span>
    </>
  ) : null;
}

/**
 * His send, answered where the transcript lives while it is out of view (the Transcript tab, or the pane's fold
 * control): the place washes once in the kit's press tone and lets it go, as a pressed control does. The working
 * mark beside it comes at the same press and stays (`signFromPress`), so the wash only draws the eye; nothing is
 * lost without it. A send is frequent and comes from a key, so nothing travels across the page and nothing bounces:
 * opacity alone, `--dur-slow`, held for the first half so it can be seen at all. A second send starts it again.
 * Reduced motion draws no wash: the mark is the whole change.
 */
function SendWash({ cue }: { cue: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const played = useRef(cue);
  useEffect(() => {
    if (cue === played.current) return;
    played.current = cue;
    const wash = ref.current;
    if (!wash || reducedMotion() || typeof wash.animate !== "function") return;
    for (const running of wash.getAnimations()) running.cancel();
    wash.animate(
      [
        { opacity: 1, offset: 0 },
        { opacity: 1, offset: 0.5, easing: EASE_OUT_CSS },
        { opacity: 0, offset: 1 },
      ],
      { duration: DUR.slow * 1000 },
    );
  }, [cue]);
  return <span ref={ref} aria-hidden data-send-wash className="pointer-events-none absolute inset-0 rounded-md bg-foreground/12 opacity-0" />;
}

/** Whether the folded control wears the working mark: the page says, the control's glyph reads. */
const FoldWorks = createContext(false);

/**
 * The fold control's glyph: the panel glyph, and in its place while the master's turn runs with the pane folded the
 * status vocabulary's own working mark, the one the Transcript tab would wear. The two swap as any glyph does in a
 * control (`SwapIcon`: the new one grows on the layout spring, reduced motion cross-fades; nothing moves at mount).
 * SplitShell asks for an icon and passes it nothing, so this one component stands in as one and reads the page.
 */
const FoldGlyph = (() => <SwapIcon swapped={useContext(FoldWorks)} from={<PanelRight />} to={<StatusMark state="working" word={false} aria-hidden />} />) as unknown as typeof PanelRight;

/**
 * What the folded control says beyond its label, joined once into its name: ": working, a new answer, a new
 * resource". Each piece is a hidden `data-fold-says` span (the page's own, and each face's `Unseen`), so a face
 * says its words without knowing what else is said. The pieces come and go on their own, so the DOM is watched.
 */
function FoldSays({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [said, setSaid] = useState("");
  useEffect(() => {
    const box = ref.current;
    if (!box) return undefined;
    const read = (): void => setSaid([...box.querySelectorAll("[data-fold-says]")].map((piece) => piece.textContent ?? "").filter(Boolean).join(", "));
    read();
    const watch = new MutationObserver(read);
    watch.observe(box, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, []);
  return (
    <>
      {said ? <span className="sr-only">: {said}</span> : null}
      <span ref={ref} className="contents">
        {children}
      </span>
    </>
  );
}

/** The room a box takes at a tab's end: 4px after the name and 4px before the tab's edge, as a chip's trailing glyph
 *  sits. That is 12px more than a tab's own 10px. */
const MARK_ROOM = "gap-1 pe-1";

/** The pill behind the tab in front while its box is empty: it stops 10px after the name, as on a tab with no box,
 *  and leaves the box's 12px outside it. When a mark comes the pill grows over it on the glide it already has
 *  (`TabsIndicator`; reduced motion jumps); the tab, its name and its neighbours stay where they are. The rule is
 *  the stylesheet's (`:has` the active tab's empty box), so it holds whatever a face draws. */
const PILL_AT_REST = "group-has-[[data-active]_[data-tab-mark]:empty]/tabs-list:w-[calc(var(--active-tab-width)-0.75rem)]";

/** The faces' toggle: the app's segmented `Tabs` at the header's 36px, its pill gliding, as the Outbox's head draws it.
 *  Each face's tab ends in its box (`marks`); the board's tab on the narrow row has none. */
function FaceTabs({ tabs, value, onChange, marks, cue, label }: { tabs: readonly { id: string; label: string }[]; value: string; onChange: (next: string) => void; marks: Partial<Record<string, ReactNode>>; cue: number; label: string }) {
  return (
    <Tabs value={value} onValueChange={(next) => onChange(String(next))} className="min-w-0">
      <TabsList aria-label={label} className="relative bg-transparent p-0 group-data-[orientation=horizontal]/tabs:h-7">
        <TabsIndicator className={cn("bg-foreground/7", PILL_AT_REST)} />
        {tabs.map((tab) => (
          <TabsTrigger key={tab.id} value={tab.id} className={cn("h-7 gap-1.5 px-2.5 text-[13px]", TABS_PILL_TRIGGER, tab.id in marks && MARK_ROOM)}>
            {tab.label}
            {tab.id in marks ? <MarkBox id={tab.id}>{marks[tab.id]}</MarkBox> : null}
            {tab.id === "transcript" ? <SendWash cue={cue} /> : null}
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
  const { sign, pressed, sent } = useTranscriptSign(masterId);
  const faces = FACES.filter(({ id }) => id === "transcript" || bound[id]);
  // A face he left that is no longer bound reads as the first that is.
  const shown = faces.find((f) => f.id === remembered.face) ?? faces[0]!;
  const face: MasterFace = { ...remembered, face: shown.id };
  const shellWidth = useShellWidth(split.rootRef, true);
  const narrow = shellWidth > 0 && shellWidth < NARROW_FOLD;
  const covered = face.open && narrow;
  useEffect(() => onCovered(covered), [covered, onCovered]);

  // What each face's tab holds in its box. A face is before him only while the pane is open on it.
  const front = face.open ? shown.id : null;
  // His send with the transcript out of view: counted once at the press, for the wash where the transcript lives.
  // In view, his message appears in the transcript itself and nothing else is owed.
  const [cue, setCue] = useState({ sent, n: 0 });
  if (cue.sent !== sent) setCue({ sent, n: sent && front !== "transcript" ? cue.n + 1 : cue.n });
  const marks: Partial<Record<string, ReactNode>> = {};
  for (const { id } of faces) {
    const Mark = id === "transcript" ? undefined : bound[id]?.Mark;
    marks[id] = id === "transcript" ? <TranscriptMark state={sign} pressed={pressed} /> : Mark ? <Mark masterId={masterId} environmentId={environmentId} front={front === id} /> : null;
  }
  const pick = (next: string) => (next === "log" ? setFace({ ...face, open: false }) : setFace({ open: true, face: next as FaceId }));
  // Words she placed in the master's draft: the field is before him, the log with it.
  const told = () => {
    if (narrow) setFace({ ...face, open: false });
    requestAnimationFrame(() => split.rootRef.current?.querySelector<HTMLElement>("[data-board] .composer-field")?.focus());
  };
  // Narrow, one row of tabs heads the page, over the board and over the pane that lies on it: the board first, named
  // Board whether its log shows or not.
  const narrowTabs = (value: string) => <FaceTabs label="Master page" tabs={[{ id: "log", label: "Board" }, ...faces]} value={value} onChange={pick} marks={marks} cue={cue.n} />;
  const shownFace = shown.id === "transcript" ? null : bound[shown.id];
  // Folded on a wide window no tab shows: what the faces hold unseen goes on the fold control. Each draws the kit's
  // dot in the same corner, so two unseen things are still one dot, and each adds its own words to the control's name.
  const unseen = faces.flatMap(({ id }) => {
    const Unseen = id === "transcript" ? undefined : bound[id]?.Unseen;
    return Unseen ? [<Unseen key={id} masterId={masterId} environmentId={environmentId} />] : [];
  });
  // Folded, the control stands for the tabs: it wears the Transcript's working mark while the master's turn runs,
  // from his press to the turn's end, and the dot for what the faces hold unseen. His send washes it once.
  const working = !face.open && sign === "working";
  const foldMark = face.open ? undefined : (
    <>
      <FoldSays>
        {working ? (
          <span hidden data-fold-says>
            {STATUS_WORD.working.toLowerCase()}
          </span>
        ) : null}
        {unseen}
      </FoldSays>
      <SendWash cue={cue.n} />
    </>
  );

  const pane = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-master-faces={shown.id}>
      <div className={HEAD}>
        {narrow ? (
          narrowTabs(shown.id)
        ) : faces.length > 1 ? (
          <FaceTabs label="Beside the board" tabs={faces} value={shown.id} onChange={pick} marks={marks} cue={cue.n} />
        ) : (
          // One face, the transcript: its name, on the tabs' text edge, with no toggle of one, and its sign after it.
          <span className="relative flex h-7 items-center gap-1 rounded-md px-2.5 text-[13px] leading-5 font-medium text-foreground">
            {shown.label}
            <MarkBox id={shown.id}>{marks[shown.id]}</MarkBox>
            <SendWash cue={cue.n} />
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
    <FoldWorks value={working}>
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
      chatToggle={narrow ? false : { label: named(faces.map((f) => f.label)), icon: FoldGlyph, mark: foldMark }}
    />
    </FoldWorks>
  );
}
