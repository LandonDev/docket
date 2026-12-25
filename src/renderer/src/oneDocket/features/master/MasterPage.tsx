import { createContext, Suspense, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Columns2, FolderLibrary, MessageQuestion, MessageSquare, PanelRight } from "../../../chrome/icons";
import { Bones } from "../../../components/bones";
import { STATUS_WORD, StatusMark } from "../../../components/ui/status";
import { Tabs, TabsIndicator, TabsList, TabsTrigger, TABS_PILL_TRIGGER } from "../../../components/ui/tabs";
import { cn } from "../../../lib/cn";
import { BOARD_LIVE, DUR, EASE_OUT_CSS } from "../../../lib/ease";
import { reducedMotion } from "../../../lib/motion";
import { usePaneVisible } from "../../../hooks/paneVisibility";
import { pendingTranscriptJump, subscribeTranscriptJump } from "../../../lib/transcriptJump";
import { SwapIcon } from "../../../motion/IconSwap";
import type { MasterPageProps } from "../../../lib/threads/masterFacesPort";
import { useItemBeside } from "../../../lib/threads/itemBeside";
import { UNFOLD_FOR_COMPOSER } from "../../../lib/shownSubagent";
import { NARROW_FOLD, SplitShell, useShellWidth } from "../../../surfaces/threads/SplitShell";
import { BESIDE_FACE, faceOf, keepBesidePick, keepFace, useBesidePick, type FaceId, type MasterFace } from "./faceMemory";
import { TYPED_IN, useCaretKept } from "./keepCaret";
import { useBoundFaces, useTranscriptSign, type SideFace, type TranscriptSign } from "./faces";

/**
 * One Docket's master page (docs/agents/one-docket.md "The master page", his pick of look B): the board never leaves.
 * The master's column is the board, its work log a section under Needs you and over Working while he shows it (the
 * header's Work log, lib/threads/workLog.ts), the master's field docked under it. Beside it a pane holds the faces:
 * first the master's own transcript, to watch what it is doing without asking it, then Sister and Resources, each
 * bound by its own build (faces.tsx). The transcript is mounted only while its face is in front; its tab says, face
 * in front or not, whether the master works or watches (`TranscriptSign`). Every tab leads with a glyph in a 14px
 * slot, and a tab's sign stands in that slot in the glyph's place (`GlyphSlot`), so no sign ever takes or gives room.
 *
 * Wide, the pane folds from the header's toggle, at once, as the chat beside any board does (SplitShell), and the
 * faces share one segmented toggle at its head. The page is one pane instead under SplitShell's narrow width, and at any
 * width while a file stands beside it on screen (`useItemBeside`): the pane lies over the board's body and one row of
 * tabs heads the page: Transcript, Board, then the other faces. That row is
 * the one control there; the header has no toggle. The master's field is one element in both forms, docked under the
 * board and, in the one pane, under Transcript and Board; the other faces cover it. A file that opens brings Transcript
 * forward, the tab he picks after that stands until the last file goes, and the two panes then come back as he left
 * them: what he picks beside a file is kept apart from the face he left (faceMemory.ts). Folded wide, no tab shows, so a face's unseen dot (the sister's new
 * answer, a new resource) sits in the fold control's corner instead (`SideFace.Unseen`), and the control wears the
 * Transcript's working mark while the master's turn runs (`FoldGlyph`): it stands for the tabs it folds. It says
 * nothing while the master watches or rests; the board's head says those. The page keeps the face he left for this
 * window (faceMemory.ts).
 */

type Glyph = typeof PanelRight;

/** The faces, each with the glyph its tab leads with: a conversation, a question asked of the batch, and Resources'
 *  own for what threads made for him (chrome/icons.tsx). */
const FACES: readonly { id: FaceId; label: string; glyph: Glyph }[] = [
  { id: "transcript", label: "Transcript", glyph: MessageSquare },
  { id: "sister", label: "Sister", glyph: MessageQuestion },
  { id: "resources", label: "Resources", glyph: FolderLibrary },
];

/** The board's tab on the one pane's row: it has no sign, and leads with a glyph as the faces' tabs do (the board's
 *  columns; no place of the window's top row wears it). */
const BOARD = { id: "log", label: "Board", glyph: Columns2 } as const;

/** "Transcript, Sister and Resources": the fold control's name. */
const named = (labels: readonly string[]): string => (labels.length < 3 ? labels.join(" and ") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`);

/** A swap in the slot moves only on a page that has stood (`data-live`, below) and only for a state's mark. The
 *  unread dot is still: it comes and goes at once, as it does everywhere. */
const SLOT_MOVES = "group-data-[live]/slot:group-has-[[data-slot=status-mark]]/slot:transition-[opacity,scale]";

/** The tab's glyph in its slot: shown while the slot's sign is empty, and shrunk out of it, fast, when a state's mark
 *  comes. When a sign goes, mark or dot, the glyph is back at once: a sign leaves as it does everywhere, in one
 *  frame, and only its coming moves. Reduced motion fades the glyph and scales nothing. */
const SLOT_GLYPH = cn(
  "col-start-1 row-start-1 grid scale-25 place-items-center opacity-0 duration-(--dur-fast) ease-(--ease-out)",
  SLOT_MOVES,
  "group-has-[[data-tab-sign]:empty]/slot:scale-100 group-has-[[data-tab-sign]:empty]/slot:opacity-100",
  "motion-reduce:scale-100!",
);

/** The slot's sign: whatever the tab's mark draws. A state's mark that comes while the page stands grows in on the
 *  layout spring (the rule turns on the wrapper going from empty to not). */
const SLOT_SIGN = cn(
  "col-start-1 row-start-1 grid size-3.5 place-items-center duration-(--dur-layout) ease-(--ease-layout) empty:scale-25 empty:opacity-0",
  "group-data-[live]/slot:has-[[data-slot=status-mark]]:transition-[opacity,scale]",
  "motion-reduce:scale-100! motion-reduce:duration-(--dur-fast)!",
);

/** Whether the page has stood long enough for a swap in a slot to move (`useStood`): the slots read it. */
const SlotsLive = createContext(false);

/**
 * Whether this master's page has stood `BOARD_LIVE.openMs`, the board's own wait before anything on it moves. A page
 * opens many times a day, and a sign read a moment after it opens (her view, the hosts' answer on Resources), or the
 * signs of the next master when he switches, are how the page stands, not news: they draw at once. After that a
 * change is live and moves.
 */
function useStood(masterId: string): boolean {
  const [stood, setStood] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setStood(masterId), BOARD_LIVE.openMs);
    return () => clearTimeout(timer);
  }, [masterId]);
  return stood === masterId;
}

/**
 * A tab's glyph slot (docs/DESIGN.md, "A busy tab": a tab's state is drawn in its glyph slot, and the slot keeps its
 * 14px so the name never moves). Every tab of the switcher leads with one, 6px before its name. At rest it holds the
 * tab's own glyph. A sign takes the glyph's place and nothing else: the status vocabulary's mark (`StatusMark`: the
 * spinner, the ring) or the kit's `UnreadMark` (a still 6px dot, which stands where a state's glyph would), each
 * with hidden words that join the tab's name. So a sign that comes or goes changes no width, moves no name and
 * leaves every gap in the row as it was; the three shapes tell the signs apart with no colour. Nothing in a slot
 * moves until the page has stood a moment (`useStood`), and the dot never moves. The slot is drawn
 * first and written after the name (`order-first`), so the tab's name still reads "Transcript: working".
 */
function GlyphSlot({ id, glyph: Icon, children }: { id: string; glyph: Glyph; children?: ReactNode }) {
  return (
    <span data-tab-mark={id} data-live={useContext(SlotsLive) ? "" : undefined} className="group/slot order-first grid size-3.5 shrink-0 place-items-center">
      <span aria-hidden data-tab-glyph className={SLOT_GLYPH}>
        <Icon className="size-3.5" />
      </span>
      <span data-tab-sign className={SLOT_SIGN}>
        {children}
      </span>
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
function TranscriptMark({ state }: { state: TranscriptSign | null }) {
  return state ? (
    <>
      <span className="sr-only">: {STATUS_WORD[state].toLowerCase()}</span>
      <StatusMark state={state} word={false} aria-hidden />
    </>
  ) : null;
}

/**
 * His send, answered where the transcript lives while it is out of view (the Transcript tab, or the pane's fold
 * control): the place washes once in the kit's press tone and lets it go, as a pressed control does. The working
 * mark in the tab's glyph slot comes at the same press and stays (`signFromPress`), so the wash only draws the eye; nothing is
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

/** The faces' toggle: the app's segmented `Tabs` at the header's 36px, its pill gliding, as the Outbox's head draws it.
 *  Every tab is its glyph slot, 6px, its name, in a tab's own 10px each side: the same room in every state, so the pill
 *  is the whole tab and its glyph and name sit centred in it. The one pane's four tabs give 2px of each side in its
 *  narrowest width, where the row gives it back at its start, so the first glyph keeps the 16px text edge. */
function FaceTabs({ tabs, value, onChange, marks, cue, label }: { tabs: readonly { id: string; label: string; glyph: Glyph }[]; value: string; onChange: (next: string) => void; marks: Partial<Record<string, ReactNode>>; cue: number; label: string }) {
  return (
    <Tabs value={value} onValueChange={(next) => onChange(String(next))} className="min-w-0">
      <TabsList aria-label={label} className="relative bg-transparent p-0 group-data-[orientation=horizontal]/tabs:h-7">
        <TabsIndicator className="bg-foreground/7" />
        {tabs.map((tab) => (
          <TabsTrigger key={tab.id} value={tab.id} className={cn("h-7 gap-1.5 px-2.5 text-[13px] @max-[400px]/split:px-2", TABS_PILL_TRIGGER)}>
            {tab.label}
            <GlyphSlot id={tab.id} glyph={tab.glyph}>
              {marks[tab.id]}
            </GlyphSlot>
            {tab.id === "transcript" ? <SendWash cue={cue} /> : null}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/** The 36px row a face's name stands in: the header's height and hairline, so the pane's head and the board's line up.
 *  The row's 6px and a tab's 10px put the first tab's glyph on the pane's 16px text edge, where its body starts. */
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

export function MasterPage({ masterId, environmentId, workspaceId, title, actions, held, split, board, foot, transcript, toTranscript, onCovered }: MasterPageProps) {
  // The face he left, read again when the page shows another master.
  const [kept, setKept] = useState(() => ({ masterId, face: faceOf(workspaceId, masterId) }));
  const remembered = kept.masterId === masterId ? kept.face : faceOf(workspaceId, masterId);
  if (kept.masterId !== masterId) setKept({ masterId, face: remembered });
  // Beside a file the page has a face of its own: Transcript as the file opens, then what he picks. Only a field he
  // types in as it opens keeps its face (the sister's, under his hands).
  const beside = useItemBeside();
  const picked = useBesidePick(masterId);
  const [typing, setTyping] = useState(false);
  useCaretKept(split.rootRef, beside);
  const besideFace = picked ?? (typing && remembered.open ? remembered : BESIDE_FACE);
  useLayoutEffect(() => {
    if (!beside) keepBesidePick(masterId, null);
    else if (!picked) keepBesidePick(masterId, besideFace);
  }, [beside, picked, besideFace, masterId]);
  const setFace = (next: MasterFace) => {
    if (beside) return keepBesidePick(masterId, next);
    setKept({ masterId, face: next });
    keepFace(workspaceId, masterId, next);
  };
  const bring = useEffectEvent(() => setFace({ open: true, face: "transcript" }));
  // A press that asks for a moment of the master's transcript (a line of the log) brings its face forward.
  const asked = useRef(toTranscript);
  useEffect(() => {
    if (asked.current === toTranscript) return;
    asked.current = toTranscript;
    bring();
  }, [toTranscript]);
  // So does a place in it asked for from elsewhere: a page opened in Resources, a search hit. It waits while another
  // page covers this one.
  const inView = usePaneVisible();
  useEffect(() => {
    if (!inView) return undefined;
    const come = () => {
      if (pendingTranscriptJump(masterId)) bring();
    };
    come();
    return subscribeTranscriptJump(come);
  }, [inView, masterId]);
  const bound = useBoundFaces();
  const { sign, sent } = useTranscriptSign(masterId);
  const stood = useStood(masterId);
  const faces = FACES.filter(({ id }) => id === "transcript" || bound[id]);
  // A face he left that is no longer bound reads as the first that is.
  const left = beside ? besideFace : remembered;
  const shown = faces.find((f) => f.id === left.face) ?? faces[0]!;
  const face: MasterFace = { ...left, face: shown.id };
  const shellWidth = useShellWidth(split.rootRef, true);
  const onePane = beside || (shellWidth > 0 && shellWidth < NARROW_FOLD);
  const covered = face.open && onePane;
  useEffect(() => onCovered(covered), [covered, onCovered]);

  // What each face's tab holds in its glyph slot. A face is before him only while the pane is open on it.
  const front = face.open ? shown.id : null;
  // His send with the transcript out of view: counted once at the press, for the wash where the transcript lives.
  // In view, his message appears in the transcript itself and nothing else is owed.
  const [cue, setCue] = useState({ sent, n: 0 });
  if (cue.sent !== sent) setCue({ sent, n: sent && front !== "transcript" ? cue.n + 1 : cue.n });
  const marks: Partial<Record<string, ReactNode>> = {};
  for (const { id } of faces) {
    const Mark = id === "transcript" ? undefined : bound[id]?.Mark;
    marks[id] = id === "transcript" ? <TranscriptMark state={sign} /> : Mark ? <Mark masterId={masterId} environmentId={environmentId} front={front === id} /> : null;
  }
  const pick = (next: string) => (next === "log" ? setFace({ ...face, open: false }) : setFace({ open: true, face: next as FaceId }));
  // The master's field before him with the caret in it: in one pane, under his transcript.
  const toField = () => {
    if (onePane) setFace({ open: true, face: "transcript" });
    requestAnimationFrame(() => split.rootRef.current?.querySelector<HTMLElement>("[data-board-foot] [data-composer-input]")?.focus());
  };
  // Asked from outside the page (a passage put in his draft from the file) while a face covers it.
  const showField = useEffectEvent(toField);
  useEffect(() => {
    const root = split.rootRef.current;
    if (!root) return undefined;
    const show = () => showField();
    root.addEventListener(UNFOLD_FOR_COMPOSER, show);
    return () => root.removeEventListener(UNFOLD_FOR_COMPOSER, show);
  }, [split.rootRef]);
  // One pane: one row of tabs heads the page, over the board and over the pane that lies on it. The board's is named
  // Board whether its log shows or not, and stands second, after what the page opens on beside a file.
  const oneRow = () => <FaceTabs label="Master page" tabs={[faces[0]!, BOARD, ...faces.slice(1)]} value={face.open ? shown.id : BOARD.id} onChange={pick} marks={marks} cue={cue.n} />;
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
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      data-master-faces={shown.id}
      onFocus={(e) => setTyping(e.target.matches(TYPED_IN))}
      onBlur={() => setTyping(false)}
    >
      {onePane ? null : (
        <div className={HEAD}>
          {faces.length > 1 ? (
            <FaceTabs label="Beside the board" tabs={faces} value={shown.id} onChange={pick} marks={marks} cue={cue.n} />
          ) : (
            // One face, the transcript: its glyph slot and name as a tab draws them, with no toggle of one.
            <span className="relative flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[13px] leading-5 font-medium text-foreground">
              {shown.label}
              <GlyphSlot id={shown.id} glyph={shown.glyph}>
                {marks[shown.id]}
              </GlyphSlot>
              <SendWash cue={cue.n} />
            </span>
          )}
        </div>
      )}
      {shownFace ? (
        <FaceBody key={shown.id} face={shownFace} masterId={masterId} environmentId={environmentId} onTold={toField} />
      ) : face.open ? (
        // The transcript only while he looks at it: a long master's rows cost nothing behind another face or a fold.
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-master-transcript>
          {transcript}
        </div>
      ) : null}
    </div>
  );
  return (
    <SlotsLive value={stood}>
    <FoldWorks value={working}>
    <SplitShell
      board={board}
      onePane={onePane}
      head={onePane ? <div className="flex min-w-0 px-1.5 @max-[400px]/split:px-2">{oneRow()}</div> : undefined}
      foot={foot(!onePane ? "board" : front === "transcript" ? "transcript" : "tab")}
      footShown={front === "transcript"}
      chat={pane}
      hasBoard
      splitState={split}
      collapsed={!face.open}
      onToggleChat={(open) => setFace({ ...face, open })}
      title={title}
      actions={actions}
      held={held}
      narrowFold
      // One pane: the row of tabs is the one control.
      chatToggle={onePane ? false : { label: named(faces.map((f) => f.label)), icon: FoldGlyph, mark: foldMark }}
    />
    </FoldWorks>
    </SlotsLive>
  );
}
