// A8 (action rows): the row for one call that is not a file change.
import { useContext, useEffect, useState } from "react";
import { Collapsible, CollapsibleContent } from "../../components/ui/collapsible";
import { resolveWorkspacePath } from "../../lib/paths";
import { pressLink } from "../../lib/links/press";
import type { OpenFileFn } from "../../lib/search";
import type { Block } from "../../lib/session";
import { SelectSessionContext } from "../AgentMarkdown";
import { useOpenAgentDetail } from "../agentDetailContext";
import { subagentPort } from "../../lib/subagentPort";
import { SpawnedAgentMarks } from "../AgentSpawnRow";
import { CallPortLink, ItemLink } from "../CallPortLink";
import { ServerStepLinks } from "../serverLinksChunk";
import { itemOpenedBy } from "../itemLink";
import { FileRefMenu } from "../FileRefMenu";
import { ReconnectChip, SubagentSteps } from "../ToolChips";
import { ToolDetails } from "../ToolDetails";
import { serversOn } from "../../lib/serverSteps";
import { inputOf } from "../../lib/toolDetails";
import { useTranscriptThread } from "../transcriptSession";
import { ActionLine } from "./ActionLine";
import { CommandCard } from "./CommandCard";
import { useAction, type Action } from "./actionModel";
import { ApprovalCard, heldOf } from "./ApprovalCard";
import { ToolGlyph } from "./ToolGlyph";
import { useGroupHand } from "./groupHand";
import { openedLive } from "./workingOpen";
import type { ApprovalHandler } from "./types";
import { questionChunk } from "../chunks";

/** The question card is its own chunk (surfaces/chunks.ts), warmed when the first thread opens. */
const QuestionCard = questionChunk.surface("QuestionCard");

/**
 * One call as one quiet line. A read opens its file; a command, a search,
 * a tool open their body in place under the line; a call waiting on the
 * person shows its body open, with the approval card under it. A call the
 * person opened from the working line while it ran lands open, and that
 * counts as their hand on its group.
 */
export function ActionRow({
  block,
  cwd,
  live,
  onOpenFile,
  onApproval,
  approval = true,
}: {
  block: Block;
  cwd?: string;
  /** False when the call's approval card is drawn by the row's parent (an edit's bookkeeping row). */
  approval?: boolean;
  /** The tense to speak in; the call's own state when not given. */
  live?: boolean;
  onOpenFile?: OpenFileFn;
  onApproval?: ApprovalHandler;
}) {
  const action = useAction(block, cwd, live);
  const [openedThere] = useState(() => openedLive(block.id));
  const [open, setOpen] = useState(openedThere);
  const hand = useGroupHand();
  useEffect(() => {
    if (openedThere) hand?.();
  }, [openedThere, hand]);
  const { sessionId, threadHost } = useTranscriptThread();
  const openThread = useThreadOpener(action);
  // A Work call the host held is one quiet line, Held then the act: the thread's head says what waits (WorkHead.tsx).
  if (approval && heldOf(block)) {
    return (
      <div data-block={block.id} className="flex min-w-0 flex-col">
        <ApprovalCard block={block} onApproval={onApproval} />
      </div>
    );
  }
  // A question is its card, then its answered lines: no "Asking a question" line over what already is the question.
  if (block.question) {
    return (
      <div data-block={block.id} className="flex min-w-0 flex-col">
        <QuestionCard question={block.question} />
      </div>
    );
  }
  const hasBody = action.opens !== "file" && action.opens !== "none";
  // While the call waits on the person its body shows what it asks, and stays open.
  const shown = open || (action.pending && hasBody);
  const filePath = action.opens === "file" && action.path ? resolveWorkspacePath(action.path, cwd) : undefined;
  // A Mac tool's path is on the computer it reached; any other tool's is on the thread's own.
  const far = /(^|__)mac_/.test(block.tool?.name ?? "");
  const there = far ? inputOf(block).host : undefined;
  const computer = typeof there === "string" ? there : undefined;
  const openFile =
    filePath && onOpenFile
      ? () => {
          if (threadHost) pressLink({ path: filePath, line: action.line, computer, cwd, sessionId, threadHost, row: !far, onOpenFile });
          else onOpenFile(filePath, action.line ? { line: action.line } : undefined);
        }
      : undefined;
  const label = [action.verb, action.object, action.on?.length ? `on ${serversOn(action.on)}` : "", action.tally].filter(Boolean).join(" ") || "Tool call";

  const line = (
    <ActionLine
      glyph={<ToolGlyph action={action} block={block} />}
      verb={action.verb}
      object={action.object}
      title={action.title}
      label={label}
      onObject={openThread}
      tally={action.tally}
      trailing={<Extras block={block} on={action.on} />}
      open={shown}
      onToggle={
        hasBody && !action.pending
          ? () => {
              // Opening a body inside a group is the person's hand on the group.
              if (!open) hand?.();
              setOpen((value) => !value);
            }
          : undefined
      }
      onActivate={openFile}
    />
  );

  return (
    <div data-block={block.id} className="flex min-w-0 flex-col">
      {filePath ? (
        <FileRefMenu row={!far} computer={computer} target={action.path ?? ""} cwd={cwd} onOpenFile={onOpenFile}>
          {line}
        </FileRefMenu>
      ) : (
        line
      )}
      {hasBody ? (
        <Collapsible open={shown} onOpenChange={setOpen}>
          <CollapsibleContent>
            <div className="pb-2 in-data-[table]:pb-0">
              <div data-row-body className={BODY_FRAME}>
              {action.opens === "command" ? (
                <CommandCard block={block} failed={action.failed} />
              ) : (
                <ToolDetails block={block} />
              )}
              </div>
            </div>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
      {/* Allow and Deny under the body while the call waits, its verdict once decided. */}
      {approval ? <ApprovalCard block={block} onApproval={onApproval} /> : null}
    </div>
  );
}

/**
 * A row's open body is a card of its own (hairline, rounded-lg, p-3) when the
 * row stands alone; in a group's table it is no card but the row's lower part,
 * across its width under one hairline, its content 12px in with 8px above and
 * below; on a surface that is already a card (the board's task card) it draws
 * nothing. No card sits within a card.
 */
export const BODY_FRAME =
  "rounded-lg border border-border bg-card p-3 in-data-[table]:rounded-none in-data-[table]:border-0 in-data-[table]:border-t in-data-[table]:bg-transparent in-data-[table]:py-2 in-[.bg-card]:rounded-none in-[.bg-card]:border-0 in-[.bg-card]:bg-transparent in-[.bg-card]:p-0";

/** The thread an app call names: a Work subagent in its thread's chat place (lib/subagentPort.ts), the agent's detail when it is another subagent, else the pane. */
function useThreadOpener(action: Action): (() => void) | undefined {
  const onSelectSession = useContext(SelectSessionContext);
  const openDetail = useOpenAgentDetail();
  const open = action.agent && openDetail ? openDetail : onSelectSession;
  const id = action.threadId;
  return id && open ? () => subagentPort.openChild(id, open) : undefined;
}

/** The trailing slot, in its order: the servers a step was for, steps, the one child a spawn made (host, state), the dev server it opened, reconnect. */
function Extras({ block, on }: { block: Block; on?: readonly string[] }) {
  const steps = block.tool?.subCount;
  const reauth = block.tool?.reauth;
  // "Spawned 3 agents" has no one child to mark; a call that asked for one does.
  const child = !Array.isArray(inputOf(block).agents) && block.tool?.spawned?.length === 1 ? block.tool.spawned[0] : null;
  // A Work call that opened an item: Show brings it back beside the chat, once the call has answered.
  const item = block.tool?.status === "completed" ? itemOpenedBy(block.tool.detail) : null;
  if (!steps && !block.tool?.callId && !reauth && !item && !on?.length) return null;
  return (
    <>
      {on?.length ? <ServerStepLinks block={block} on={on} /> : null}
      <SubagentSteps count={steps} />
      {child ? <SpawnedAgentMarks id={child} /> : null}
      <CallPortLink callId={block.tool?.callId} />
      <ItemLink itemId={item} />
      {reauth ? <ReconnectChip reauth={reauth} /> : null}
    </>
  );
}
