import type { SisterExchange } from "@shared/contract-sister";
import { UnreadMark } from "../../../components/ui/status";
import { useSplit } from "../../../surfaces/threads/SplitShell";
import type { FramePorts } from "../../ports";
import { holdPorts } from "../resources/place";
import ResourcesFace from "../resources/ResourcesFace";
import { Loaded } from "../sister/SisterFace";
import { keepFace, type MasterFace } from "./faceMemory";
import { bindSideFace, type SideFaceId } from "./faces";
import { MasterPage } from "./MasterPage";

/**
 * A master's page with both faces bound, as OneApp binds them: open on the sister, open on Resources, and folded with
 * her unseen answer on the fold control. Made-up words (a trail guide's batch). The board is a stand-in log; Resources
 * draws its first frame, its bones, since its rows come from the hosts.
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
const view = { masterId: "m", exists: true, refusal: null, pick: { same: true }, runsOn: { provider: "claude", model: "claude-opus-5-5", reasoning: "high" }, exchanges, more: false, seenTo: 2 } as const;
const Dot = () => (
  <>
    <span className="sr-only">: a new answer</span>
    <UnreadMark className="absolute top-0 right-0" />
  </>
);
// The Resources slot holds the frame's ports in the app; here a stand-in holds them, so the face draws its screen.
holdPorts({ identity: { environmentId: "preview" }, getRoute: () => ({ tab: "w" }) } as unknown as FramePorts);
bindSideFace("sister", {
  Body: ({ masterId, environmentId }) => <Loaded view={view as never} masterId={masterId} environmentId={environmentId} now={clock} />,
  Mark: () => <UnreadMark />,
  Unseen: Dot,
});
bindSideFace("resources", { Body: ResourcesFace });

const LOG = [
  ["2:31 PM", "Check the map links", "Landed"],
  ["2:12 PM", "Redraw the ridge map", "Round 2 started"],
  ["1:58 PM", "Review the captions", "Sent back with two findings"],
  ["1:20 PM", "Translate the safety page", "Started"],
  ["12:47 PM", "Choose a cover photo", "Needs you"],
] as const;
const Board = () => (
  <div className="flex flex-col gap-1 px-6 py-4">
    {LOG.map(([at, name, what]) => (
      <div key={name} className="grid grid-cols-[72px_1fr] gap-3 py-1.5 text-sm">
        <span className="text-muted-foreground tabular-nums">{at}</span>
        <span>
          <span className="font-medium text-foreground">{name}</span>
          <span className="block text-muted-foreground">{what}</span>
        </span>
      </div>
    ))}
  </div>
);

function Page({ id, face, width }: { id: string; face: MasterFace; width?: number }) {
  keepFace("w", id, face);
  const split = useSplit(64);
  return (
    <div ref={split.rootRef} className="flex h-[760px] flex-col bg-background" style={{ width }}>
      <MasterPage
        masterId={id}
        environmentId="preview"
        workspaceId="w"
        title="Publish the guide"
        actions={null}
        held={null}
        split={split}
        board={<Board />}
        chat={null}
        showBoard
        onCovered={() => {}}
      />
    </div>
  );
}

const open = (face: SideFaceId): MasterFace => ({ open: true, face });
export const OpenOnSister = () => <Page id="m-sister" face={open("sister")} />;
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
