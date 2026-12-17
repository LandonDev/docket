import type { TimelineEntry } from "@server/shared/contract-batch";
import type { Block } from "./session";

export function conversationRows(blocks: Block[]): Block[] {
  const routine = (block: Block) => {
    if (block.approval || block.question) return false;
    if (block.role === "system" && block.notice?.kind === "away") {
      const kind = block.notice.away?.kind;
      return kind === "decision" || kind === "question" || kind === "allowed";
    }
    return (
      block.role === "tool" &&
      block.tool?.status === "completed" &&
      /^(?:mcp__app__|app\.)?note_decision$/.test(block.tool.name ?? "")
    );
  };
  return blocks.some(routine) ? blocks.filter((b) => !routine(b)) : blocks;
}

export function accountEntries(entries: TimelineEntry[]) {
  return entries.filter((entry) => entry.kind !== "decision");
}
