// A9 (notices): every typed notice row, through one switch.
import type { Block } from "../../lib/session";
import { errorRowOf, isErrorBlock, stopClosesTurn } from "../../lib/turnOutcome";
import { passActionsOf } from "../../lib/turnClock";
import { sessionStore, useSessionMeta } from "../../lib/tcserver/store";
import type { OpenFileFn } from "../../lib/search";
import { ErrorChip } from "../ErrorChip";
import { CompactionCard } from "../CompactionCard";
import { AgentSpawnRow } from "../AgentSpawnRow";
import { linkProposalChunk, reviewChunk } from "../chunks";
import { Bones } from "../../components/bones";
import { useTurnState } from "../turnState";
import { useTranscriptSession } from "../transcriptSession";
import { CircleHelp, GitMerge, Hourglass, Info, Lock, LockOpen, Users } from "../../chrome/icons";
import { StatusMark } from "../../components/ui/status";
import { inRun, NoticeLine } from "./NoticeLine";
import { PlanHandoffRow } from "./PlanHandoffRow";

/** A review's and a gate's notice load with their chunk, warmed with the
 *  first thread's; until then the notice's own line, drawn from sample words,
 *  holds its place. */
const NOTICE_HOLD = (
  <Bones label="">
    <NoticeLine glyph={<GitMerge />} lead="Reviewing the branch" details={["master"]} />
  </Bones>
);
const ProposalCard = linkProposalChunk.surface("ProposalCard", <Bones label="Loading proposed links"><NoticeLine glyph={<Info />} lead="Proposed links" /></Bones>);
const ReviewCard = reviewChunk.surface("ReviewCard", NOTICE_HOLD);
const GateCard = reviewChunk.surface("GateCard", NOTICE_HOLD);

/** A system row the host typed: compaction, a spawned agent, a plan handoff,
 *  a review, a gate, a batch or account notice, an error or a turn pass. */
export function isNoticeBlock(block: Block): boolean {
  return !!(
    block.notice ||
    block.compaction ||
    block.agent ||
    block.planHandoff ||
    block.review ||
    block.gate ||
    isErrorBlock(block) ||
    passActionsOf(block)
  );
}

/** The one switch over typed notice rows; null for a block that is none. */
export function NoticeRow({
  block,
  cwd,
  onOpenFile,
}: {
  block: Block;
  cwd?: string;
  onOpenFile?: OpenFileFn;
}) {
  if (block.compaction) return <CompactionCard block={block} />;
  if (block.agent) return <AgentSpawnRow block={block} />;
  if (block.planHandoff) return <PlanHandoffRow block={block} />;
  if (block.review) return <ReviewCard block={block} cwd={cwd} onOpenFile={onOpenFile} />;
  if (block.gate) return <GateCard block={block} />;
  if (block.notice?.kind === "links" && block.notice.proposal) return <ProposalCard key={block.notice.proposal.id} proposal={block.notice.proposal} />;
  if (block.notice?.kind === "batch") return <BatchNotice text={block.text} />;
  if (block.notice?.kind === "account-gone") {
    return <NoticeLine glyph={<Users />} lead={block.text} wrap />;
  }
  // The host resumed the thread after a usage limit or a dropped turn (on Opus 5.6 when Fable ran out), or stopped resuming it.
  if (block.notice?.kind === "limit") return <NoticeLine glyph={<Hourglass />} lead={block.text} wrap />;
  // What the harness did on its own: moved the turn to another model, ended a background command with its process.
  if (block.notice?.kind === "harness") return <NoticeLine glyph={<Info />} lead={block.text} wrap />;
  if (block.notice?.kind === "away") return <AwayNoticeLine block={block} />;
  if (block.notice?.kind === "plan-build") return <PlanBuildNotice text={block.text} />;
  if (block.notice?.kind === "landing") return <LandingNoticeLine block={block} />;
  if (isErrorBlock(block)) return <ErrorRowView block={block} />;
  const actions = passActionsOf(block);
  if (actions) return <PassRow actions={actions} />;
  return null;
}

/** A driver error row: the failure card with its verdict, or gray Stopped where no closing line says it. */
export function ErrorRowView({ block }: { block: Block }) {
  const session = useTurnState();
  const sessionId = useTranscriptSession();
  // The tree's continue flag lives on the meta until the projection carries it.
  const meta = useSessionMeta(sessionId);
  // The tree's pause as its root last published it; the thread's own copy only while the root is not loaded.
  const root = useSessionMeta(sessionId ? (sessionStore.ancestorsOf(sessionId).at(-1) ?? sessionId) : null);
  const outcome = session
    ? { ...session, treeCanContinue: session.treeCanContinue ?? meta?.treeCanContinue, canContinue: meta?.canContinue, treeHasPaused: root?.treeHasPaused ?? meta?.treeHasPaused }
    : { blocks: [block], status: "idle" as const, thread: undefined };
  // The turn's closing line (TurnEnd) says Stopped; the row stays only while its turn is open.
  if (!sessionId || stopClosesTurn(outcome, block)) return null;
  const row = errorRowOf(outcome, block);
  return <ErrorChip sessionId={sessionId} row={row} busy={session?.busy} />;
}

/** A question's, an allowed and a skipped approval's still glyph; a decision has none. */
const AWAY_GLYPH = { question: CircleHelp, allowed: LockOpen, approval: Lock } as const;

/** What happened while the person was away: a decision the thread noted, a
 *  question the host answered for them, an approval it allowed or skipped;
 *  the host's words, muted like every notice. The host's lead ("Allowed while
 *  away") is the line's lead and the ask its detail, with no colon between
 *  and no question mark after; a decision, or a row with no `away` part, is one sentence. */
export function AwayNoticeLine({ block }: { block: Block }) {
  const away = block.notice?.away;
  const kind = away?.kind;
  const Glyph = kind && kind !== "decision" ? AWAY_GLYPH[kind] : null;
  const { lead, detail } = awayParts(block.text, away?.text);
  return <NoticeLine data-away={kind ?? "decision"} glyph={Glyph ? <Glyph /> : undefined} lead={lead} details={detail ? [detail] : []} wrap />;
}

/** "Allowed while away: Run bun test?" with its text "Run bun test?" → lead "Allowed while away", detail "Run bun test". */
export function awayParts(message: string, text: string | undefined): { lead: string; detail?: string } {
  if (!text || !message.endsWith(text)) return { lead: message };
  const lead = message.slice(0, message.length - text.length).replace(/[:\s]+$/, "");
  if (!lead) return { lead: message };
  return { lead, detail: text.replace(/\?+$/, "") };
}

/** A plan's automatic build that could not start, with the host's reason. */
function PlanBuildNotice({ text }: { text: string }) {
  const why = /^The build did not start: (.*)$/s.exec(text);
  const glyph = <StatusMark state="failed" word={false} />;
  if (!why) return <NoticeLine glyph={glyph} lead={text} wrap />;
  return <NoticeLine glyph={glyph} lead="The build did not start" details={[why[1]]} wrap />;
}

/** What a landing came to, as the line's lead: nothing merged (his cancel, a refusal), or merged and left short. */
const LANDING_LEAD = {
  cancelled: "Landing cancelled",
  refused: "Landing refused",
  unpushed: "Merged but not pushed",
  unknown: "Not known whether it merged",
} as const;

/**
 * A landing that ended with no call left to answer it (he steered the thread while it ran): cancelled or refused
 * with nothing merged, merged and not pushed, or not known. The transcript's one record of it: what happened, the
 * branch and where it was going, then, for a cancel or a refusal, the host's one sentence of why. The two that left
 * his branch somewhere he must look (not pushed, not known) lead with the failed mark and say no more: their lead
 * is the whole fact, and the host's sentence for them is git's own (the branch again, a command, a commit id), as
 * the review card's "Merged but not pushed" line says none. A cancel or a refusal is the quiet merge glyph. An older
 * row with no payload says the host's own line.
 */
function LandingNoticeLine({ block }: { block: Block }) {
  const landing = block.notice?.landing;
  if (!landing) return <NoticeLine data-landing="" glyph={<GitMerge />} lead={block.text} wrap />;
  const wrong = landing.outcome === "unpushed" || landing.outcome === "unknown";
  return (
    <NoticeLine
      data-landing={landing.outcome}
      glyph={wrong ? <StatusMark state="failed" word={false} /> : <GitMerge />}
      lead={LANDING_LEAD[landing.outcome]}
      details={[`${landing.branch} into ${landing.target}`, ...(landing.detail && !wrong ? [inRun(landing.detail)] : [])]}
      wrap
    />
  );
}

/** A batch's line on the master or a child: a merge it made, or its end. */
function BatchNotice({ text }: { text: string }) {
  const merged = /^Merged by the batch: (.*)$/s.exec(text);
  if (merged) return <NoticeLine glyph={<GitMerge />} lead="Merged by the batch" details={[merged[1]]} />;
  const done = /^Batch done: (.*)$/s.exec(text);
  if (done) {
    return <NoticeLine glyph={<StatusMark state="done" word={false} />} lead="Batch done" details={[done[1]]} />;
  }
  return <NoticeLine glyph={<GitMerge />} lead={text} wrap />;
}

/** What the turn-pass did between turns: "Pass", then its actions. */
export function PassRow({ actions }: { actions: string[] }) {
  return <NoticeLine lead="Pass" details={[actions.join(", ")]} />;
}
