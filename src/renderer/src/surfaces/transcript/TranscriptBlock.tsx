// A7 (turn structure): the per-block switch.
import { registry } from "../../lib/connection";
import { hostOfCwd } from "../../lib/tcserver/projects";
import { createContext, memo, useContext, useLayoutEffect, useRef, useState } from "react";
import { HTML_RENDER_COLUMN_WIDTH, htmlRenderFrameHeight, type HtmlRenderReference } from "@shared/htmlRenderReference";
import { Bone, Bones } from "../../components/bones";
import { MailCardBones, RequestCardBones } from "./cardWaits";
import type { ApprovalDecision } from "../../lib/harness";
import { TodoListBlock } from "../TodoListBlock";
import { htmlRenderChunk, mailOfferChunk, workOutboxChunk } from "../chunks";
import { isMailOfferBlock } from "../mailOfferBlock";
import { isOutboxRequestBlock } from "../outboxRequestBlock";
import { htmlRenderOf } from "../htmlRenderBlock";
import { type Block } from "../../lib/session";
import { AgentMarkdown } from "../AgentMarkdown";
import type { OpenFileFn } from "../../lib/search";
import { RowBornContext, useTranscriptHost, useTranscriptSession } from "../transcriptSession";
import { copyText } from "../../lib/clipboard";
import { storeTitleOf, threadMentionsToTitles } from "../../lib/threadMentions";
import { MessageMenu } from "./MessageMenu";
import { isTodoBlock } from "../transcriptActivity";
import { isComputerShotBlock } from "../computerShots";
import { ComputerShotRow } from "./ComputerShotRow";
import { UserMessageBlock } from "./UserMessage";
import { ToolCall } from "./ToolCall";
import { HandoffDivider, SystemRow } from "./SystemRow";

/** The page the html-render chunk is about to draw, for its placeholder. */
const PendingPage = createContext<HtmlRenderReference | null>(null);

/**
 * Where an agent's page will be while its chunk loads: the column's width
 * and the height the frame reserves at that width (HtmlRenderFrame's
 * `htmlRenderFrameHeight` and `my-1`), one still block with the lg radius,
 * so nothing moves when the page lands.
 */
export function HtmlPagePlaceholder({ reference: given }: { reference?: HtmlRenderReference }) {
  const pending = useContext(PendingPage);
  const reference = given ?? pending;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(HTML_RENDER_COLUMN_WIDTH);
  useLayoutEffect(() => {
    const measured = box.current?.clientWidth ?? 0;
    if (measured > 0) setWidth(measured);
  }, []);
  const height = reference ? htmlRenderFrameHeight(reference, width) : undefined;
  return (
    <div ref={box} role="status" aria-label="Loading page" aria-busy data-page-placeholder className="my-1 w-full select-none" style={{ height }}>
      <Bone className="size-full rounded-lg" />
    </div>
  );
}

// An agent's HTML page renders from the html-render chunk (surfaces/chunks.ts).
export const HtmlRenderRow = htmlRenderChunk.surface("HtmlRenderRow", <HtmlPagePlaceholder />);
/** A chat card's wait while its chunk comes: the card's own drawing, with the hold, so the bones that follow (its read's)
 *  are the same shape and height and never a block standing for it. */
export function CardWait({ card }: { card: "mail" | "outbox" }) {
  return card === "mail" ? (
    <MailCardBones />
  ) : (
    <Bones label="">
      <RequestCardBones />
    </Bones>
  );
}
/** A mail chat's card (`mail_offer`), drawn by the mail pillar's chunk. */
const MailOfferRow = mailOfferChunk.surface("MailOfferRow", <CardWait card="mail" />);
/** A thread's request for his press (`outbox_request`), drawn by the Outbox's chunk. */
const OutboxRequestRow = workOutboxChunk.surface("OutboxRequestRow", <CardWait card="outbox" />);

export const TranscriptBlock = memo(function TranscriptBlock({
  block,
  stickyIndex,
  cwd,
  onApproval,
  onOpenFile,
  onOpenDiff,
}: {
  block: Block;
  stickyIndex: number;
  cwd?: string;
  onApproval?: (requestId: string | number, decision: ApprovalDecision) => void;
  onOpenFile?: OpenFileFn;
  onOpenDiff?: (path: string) => void;
}) {
  // The thread's own host: its attachments and pages live there, whatever the cwd says.
  const threadHost = useTranscriptHost() ?? (cwd ? hostOfCwd(cwd) : registry.primary().environmentId);
  const bornLive = useContext(RowBornContext);
  const sessionId = useTranscriptSession();
  if (block.role === "user") {
    return (
      <UserMessageBlock
        block={block}
        stickyIndex={stickyIndex}
        environmentId={threadHost}
      />
    );
  }

  if (isTodoBlock(block)) {
    return <TodoListBlock block={block} />;
  }

  const page = htmlRenderOf(block);
  if (page) {
    return (
      <PendingPage.Provider value={page}>
        <HtmlRenderRow
          reference={page}
          host={threadHost}
        />
      </PendingPage.Provider>
    );
  }

  if (isMailOfferBlock(block)) {
    return <MailOfferRow block={block} />;
  }

  if (isOutboxRequestBlock(block)) {
    return <OutboxRequestRow block={block} />;
  }

  // A computer call with a picture the model asked for: its line, then the picture.
  if (isComputerShotBlock(block)) {
    return <ComputerShotRow block={block} host={threadHost} cwd={cwd} onApproval={onApproval} onOpenFile={onOpenFile} onOpenDiff={onOpenDiff} />;
  }

  if (block.role === "tool") {
    return (
      <ToolCall
        block={block}
        cwd={cwd}
        onApproval={onApproval}
        onOpenFile={onOpenFile}
        onOpenDiff={onOpenDiff}
      />
    );
  }

  if (block.role === "reasoning") {
    return null;
  }

  if (block.role === "plan") {
    return (
      <div className="min-w-0">
        <AgentMarkdown
          text={block.text}
          streaming={block.streaming}
          cwd={cwd}
          onOpenFile={onOpenFile}
        />
      </div>
    );
  }

  if (block.role === "approval") {
    return (
      <ToolCall
        block={block}
        cwd={cwd}
        onApproval={onApproval}
        onOpenFile={onOpenFile}
        onOpenDiff={onOpenDiff}
      />
    );
  }

  if (block.role === "handoff") {
    return <HandoffDivider block={block} />;
  }

  if (block.role === "system") {
    return <SystemRow block={block} cwd={cwd} onOpenFile={onOpenFile} />;
  }

  if (!block.text && block.streaming) return null;

  return (
    // A thread's message has the menu his own has: Copy, Send to thread…, Report to Docket… (a message still landing only copies).
    <MessageMenu
      source={() => (sessionId && block.role === "assistant" && !block.streaming && block.text.trim() ? { sessionId, seq: block.seq, text: block.text, wrote: "thread" } : null)}
      onCopy={() => void copyText(threadMentionsToTitles(block.text, storeTitleOf)).catch(() => {})}
    >
      <div
        data-block={block.id}
        data-selectable-agent-response={block.streaming ? undefined : block.id}
        className="min-w-0 text-foreground"
      >
        <AgentMarkdown
          text={block.text}
          streaming={block.streaming}
          revealFromStart={bornLive && block.role === "assistant"}
          cwd={cwd}
          onOpenFile={onOpenFile}
        />
      </div>
    </MessageMenu>
  );
});
