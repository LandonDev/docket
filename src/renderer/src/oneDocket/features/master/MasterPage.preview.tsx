import type { SisterExchange } from "@shared/contract-sister";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { News, MoreHorizontal, Plus } from "../../../chrome/icons";
import { Button } from "../../../components/ui/button";
import { StatusMark, UnreadMark } from "../../../components/ui/status";
import { Toggle } from "../../../components/ui/toggle";
import { sessionStore } from "../../../lib/tcserver/store";
import { BoardColumn } from "../../../surfaces/threads/master/board.preview";
import { SMALL_BOARD } from "../../../surfaces/threads/master/boardFixture";
import { useSplit } from "../../../surfaces/threads/SplitShell";
import type { FramePorts } from "../../ports";
import { holdPorts } from "../resources/place";
import ResourcesFace from "../resources/ResourcesFace";
import { Loaded } from "../sister/SisterFace";
import { newSession } from "../../../lib/session";
import { keepFace, type FaceId, type MasterFace } from "./faceMemory";
import { bindSideFace } from "./faces";
import { MasterPage } from "./MasterPage";

/**
 * A master's page with both faces bound, as OneApp binds them: open on the master's transcript, on the sister and on
 * Resources, the Transcript tab's sign in its three states (working, watching, at rest), her tab while she works, the
 * Resources tab with a resource unseen, his send a moment after the press, folded with what the faces hold unseen on
 * the fold control, and the board with its work log hidden. Made-up words
 * (a trail guide's batch) beside the board's own fixture; Resources draws its first frame, its bones, since its rows
 * come from the hosts.
 */
const clock = new Date(2026, 11, 19, 14, 40).getTime();
export const previewClock = clock;
const minute = 60_000;
const ex = (over: Partial<SisterExchange>): SisterExchange => ({
  id: 1, question: "", askedAt: clock - 4 * minute, answer: "", state: "done", firstWordAt: null, endedAt: null, model: "claude-opus-5-5",
  sources: [], unknown: null, reading: null, error: null, ...over,
});
const exchanges = [
  ex({ id: 1, question: "What landed overnight?", askedAt: clock - 5 * 60 * minute, answer: "Three threads landed between 11:40 PM and 6:15 AM. Nothing failed." }),
  ex({ id: 2, question: "Where is the ridge map at?", askedAt: clock - 62 * minute, answer: "In review, round 2. The council sent back two findings; the thread is fixing both." }),
  ex({ id: 3, question: "What is still waiting on me?", askedAt: clock - 9 * minute, answer: "One pick: the cover photo. Everything else is moving." }),
];
const view = { masterId: "m", exists: true, refusal: null, pick: { same: true }, runsOn: { provider: "claude", model: "claude-opus-5-5", reasoning: "high", context1m: false, fast: false }, exchanges, more: false, seenTo: 2 } as const;
const Dot = () => (
  <>
    <span hidden data-fold-says>
      a new answer
    </span>
    <UnreadMark className="absolute top-0 right-0" />
  </>
);
// The Resources slot holds the frame's ports in the app; here a stand-in holds them, so the face draws its screen.
holdPorts({ identity: { environmentId: "preview" }, getRoute: () => ({ tab: "w" }) } as unknown as FramePorts);
/** A corner dot with its words, as a face's `Unseen` draws it. */
const Corner = ({ words }: { words: string }) => (
  <>
    <span hidden data-fold-says>
      {words}
    </span>
    <UnreadMark className="absolute top-0 right-0" />
  </>
);
// The faces' marks as their builds draw them (sister/mark.tsx, resources/mark.tsx), told by the story's id what to
// say: she works on an answer (`she-works`), she holds an answer unseen (every other master), a resource is new
// (`new-resource`).
bindSideFace("sister", {
  Body: ({ masterId, environmentId }) => <Loaded view={view as never} masterId={masterId} environmentId={environmentId} now={clock} />,
  Mark: ({ masterId, front }) =>
    masterId.includes("she-works") ? (
      <>
        <span className="sr-only">: working</span>
        <StatusMark state="working" word={false} aria-hidden />
      </>
    ) : front || masterId.includes("quiet") ? null : (
      <>
        <span className="sr-only">: a new answer</span>
        <UnreadMark />
      </>
    ),
  Unseen: Dot,
});
bindSideFace("resources", {
  Body: ResourcesFace,
  Mark: ({ masterId, front }) =>
    masterId.includes("new-resource") && !front ? (
      <>
        <span className="sr-only">: a new resource</span>
        <UnreadMark />
      </>
    ) : null,
  Unseen: ({ masterId }) => (masterId.includes("new-resource") ? <Corner words="a new resource" /> : null),
});

/** The title bar's controls on One Docket: the batch's menu, Add thread and the work log's switch. */
function Actions({ log }: { log: boolean }) {
  return (
    <>
      <Button variant="ghost" size="icon-sm" aria-label="Batch actions">
        <MoreHorizontal />
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="Add thread">
        <Plus />
      </Button>
      <Toggle size="sm" aria-label="Work log" pressed={log}>
        <News />
      </Toggle>
    </>
  );
}

/** A stand-in for the master's transcript: what he asked and what it is doing. */
const Transcript = () => (
  <div className="flex min-h-0 flex-1 flex-col justify-end gap-5 overflow-hidden px-6 pb-5">
    <div className="max-w-[80%] self-end rounded-2xl bg-muted px-3.5 py-2 text-sm leading-[22px] text-foreground">Land the captions once the review passes, then start the safety page.</div>
    <div className="text-sm leading-[22px] text-foreground">The captions passed round 2. Landing them now, then I start the safety page on its own thread and watch the map links.</div>
  </div>
);

/** The masters whose turn runs or who watch, in the window's store as a host's push leaves them, once at load: what
 *  the Transcript tab's sign reads. Every other master here has no row and is at rest. */
const STATES: Record<string, SessionMeta["status"]> = { "m-quiet-c-tw-transcript": "running", "m-quiet-c-tw-sister": "running", "m-quiet-c-tw-resources": "running", "m-quiet-c-tv-transcript": "watching", "m-quiet-c-tv-sister": "watching", "m-quiet-c-tv-resources": "watching", "m-c-both-she-works-transcript": "running", "m-c-both-she-works-sister": "running", "m-c-both-she-works-resources": "running", "m-c-all-she-works-new-resource-transcript": "running", "m-c-all-she-works-new-resource-sister": "running", "m-c-all-she-works-new-resource-resources": "running",  "m-she-works-both": "running",  "m-working": "running", "m-working-sister": "running", "m-watching": "watching", "m-watching-sister": "watching", "m-narrow-working": "running" };
for (const [id, status] of Object.entries(STATES))
  sessionStore.adopt({ id, environmentId: "preview", status, archived: false, workspaceId: "w", projectId: null, createdAt: clock, updatedAt: clock } as unknown as SessionMeta, { created: true });
// His send, a moment after the press: the master's open session busy in the window, its host still saying idle.
for (const id of ["m-quiet-pressed", "m-quiet-pressed-folded"]) {
  sessionStore.mutate((prev) => [...prev.filter((s) => s.id !== id), { ...newSession("preview", "claude", "/w", undefined, undefined, { projectId: null, workspaceId: "w" }), id, status: "idle", blocks: [] }]);
  sessionStore.adopt({ id, environmentId: "preview", status: "idle", archived: false, workspaceId: "w", projectId: null, createdAt: clock, updatedAt: clock } as unknown as SessionMeta, { created: true });
  sessionStore.appendOptimisticUser(id, "Land the captions once the review passes.");
}

function Page({ id, face, width, log = true }: { id: string; face: MasterFace; width?: number; log?: boolean }) {
  keepFace("w", id, face);
  const split = useSplit(64);
  return (
    <div ref={split.rootRef} className="flex h-[760px] flex-col bg-background" style={{ width }}>
      <MasterPage
        masterId={id}
        environmentId="preview"
        workspaceId="w"
        title="Publish the guide"
        actions={<Actions log={log} />}
        held={null}
        split={split}
        board={<BoardColumn board={log ? SMALL_BOARD : { ...SMALL_BOARD, timeline: [] }} />}
        transcript={<Transcript />}
        toTranscript={0}
        onCovered={() => {}}
      />
    </div>
  );
}

const open = (face: FaceId): MasterFace => ({ open: true, face });
export const OpenOnSister = () => <Page id="m-sister" face={open("sister")} />;
export const OpenOnTranscript = () => <Page id="m-transcript" face={open("transcript")} />;
/** The sign: the master's turn runs, the transcript in front and behind the sister. */
export const WorkingOnTranscript = () => <Page id="m-working" face={open("transcript")} />;
export const WorkingBehindSister = () => <Page id="m-working-sister" face={open("sister")} />;
/** The sign: its turn ended and it watches what it left running. */
export const WatchingOnTranscript = () => <Page id="m-watching" face={open("transcript")} />;
export const WatchingBehindSister = () => <Page id="m-watching-sister" face={open("sister")} />;
export const LogHidden = () => <Page id="m-hidden" face={{ open: false, face: "sister" }} log={false} />;
export const LogHiddenOnTranscript = () => <Page id="m-hidden-transcript" face={open("transcript")} log={false} />;
export const OpenOnResources = () => <Page id="m-resources" face={open("resources")} />;
export const FoldedWithHerMark = () => <Page id="m-folded" face={{ open: false, face: "sister" }} />;
/** At 390 the page is narrow: jsdom measures nothing, so the shell reports the phone-width window's 390px here. */
const narrow = (): void => {
  Element.prototype.getBoundingClientRect = () => ({ width: 390, height: 760, x: 0, y: 0, top: 0, left: 0, right: 390, bottom: 760, toJSON: () => ({}) });
};
export const NarrowOnSister = () => {
  narrow();
  return <Page id="m-narrow" face={open("sister")} />;
};
export const NarrowOnResources = () => {
  narrow();
  return <Page id="m-narrow-resources" face={open("resources")} />;
};
export const NarrowOnTranscript = () => {
  narrow();
  return <Page id="m-narrow-transcript" face={open("transcript")} />;
};
/** Her tab while she works on an answer: with her face in front, and behind the transcript. */
export const SisterWorksInFront = () => <Page id="m-she-works" face={open("sister")} />;
export const SisterWorksBehind = () => <Page id="m-she-works-behind" face={open("transcript")} />;
/** The master's turn runs and she works on an answer: two workers, two marks. */
export const BothWork = () => <Page id="m-she-works-both" face={open("resources")} />;
/** A resource he has not seen: the dot on the Resources tab, gone with the face in front, and on the fold control. */
export const ResourceNew = () => <Page id="m-quiet-new-resource" face={open("transcript")} />;
export const ResourceNewInFront = () => <Page id="m-quiet-new-resource-front" face={open("resources")} />;
export const FoldedWithBoth = () => <Page id="m-new-resource-folded" face={{ open: false, face: "sister" }} />;
/** His send with the transcript out of view: the working sign from the press, on the tab and on the fold control. */
export const SentBehindSister = () => <Page id="m-quiet-pressed" face={open("sister")} />;
export const SentFolded = () => <Page id="m-quiet-pressed-folded" face={{ open: false, face: "transcript" }} />;
/**
 * The switcher in every combination he can meet, with each face in front in turn: all at rest, the master working,
 * the master watching, the sister working, both working, her answer unseen, a resource unseen, and all three at once.
 * A face's own unseen mark never shows with that face in front.
 */
export const ComboRestOnTranscript = () => <Page id="m-quiet-c-rest-transcript" face={open("transcript")} />;
export const ComboRestOnSister = () => <Page id="m-quiet-c-rest-sister" face={open("sister")} />;
export const ComboRestOnResources = () => <Page id="m-quiet-c-rest-resources" face={open("resources")} />;
export const ComboTranscriptWorkingOnTranscript = () => <Page id="m-quiet-c-tw-transcript" face={open("transcript")} />;
export const ComboTranscriptWorkingOnSister = () => <Page id="m-quiet-c-tw-sister" face={open("sister")} />;
export const ComboTranscriptWorkingOnResources = () => <Page id="m-quiet-c-tw-resources" face={open("resources")} />;
export const ComboTranscriptWatchingOnTranscript = () => <Page id="m-quiet-c-tv-transcript" face={open("transcript")} />;
export const ComboTranscriptWatchingOnSister = () => <Page id="m-quiet-c-tv-sister" face={open("sister")} />;
export const ComboTranscriptWatchingOnResources = () => <Page id="m-quiet-c-tv-resources" face={open("resources")} />;
export const ComboSisterWorkingOnTranscript = () => <Page id="m-c-she-works-transcript" face={open("transcript")} />;
export const ComboSisterWorkingOnSister = () => <Page id="m-c-she-works-sister" face={open("sister")} />;
export const ComboSisterWorkingOnResources = () => <Page id="m-c-she-works-resources" face={open("resources")} />;
export const ComboBothWorkingOnTranscript = () => <Page id="m-c-both-she-works-transcript" face={open("transcript")} />;
export const ComboBothWorkingOnSister = () => <Page id="m-c-both-she-works-sister" face={open("sister")} />;
export const ComboBothWorkingOnResources = () => <Page id="m-c-both-she-works-resources" face={open("resources")} />;
export const ComboSisterUnreadOnTranscript = () => <Page id="m-c-unread-transcript" face={open("transcript")} />;
export const ComboSisterUnreadOnSister = () => <Page id="m-c-unread-sister" face={open("sister")} />;
export const ComboSisterUnreadOnResources = () => <Page id="m-c-unread-resources" face={open("resources")} />;
export const ComboResourceNewOnTranscript = () => <Page id="m-quiet-c-new-resource-transcript" face={open("transcript")} />;
export const ComboResourceNewOnSister = () => <Page id="m-quiet-c-new-resource-sister" face={open("sister")} />;
export const ComboResourceNewOnResources = () => <Page id="m-quiet-c-new-resource-resources" face={open("resources")} />;
export const ComboAllThreeOnTranscript = () => <Page id="m-c-all-she-works-new-resource-transcript" face={open("transcript")} />;
export const ComboAllThreeOnSister = () => <Page id="m-c-all-she-works-new-resource-sister" face={open("sister")} />;
export const ComboAllThreeOnResources = () => <Page id="m-c-all-she-works-new-resource-resources" face={open("resources")} />;
export const NarrowWorking = () => {
  narrow();
  return <Page id="m-narrow-working" face={open("transcript")} />;
};
export const NarrowLogHidden = () => {
  narrow();
  return <Page id="m-narrow-hidden" face={{ open: false, face: "sister" }} log={false} />;
};
