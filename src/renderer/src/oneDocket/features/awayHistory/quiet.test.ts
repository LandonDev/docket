import { expect, it } from "vitest";
import type { Block } from "../../../lib/session";
import { accountEntries, conversationRows } from "./quiet";

it("keeps old prose, denials, failed tools, approvals and code cards intact", () => {
  const notice = (kind: string) => ({ role: "system", notice: { kind: "away", away: { kind, text: "ok" } } });
  const tool = { name: "mcp__app__note_decision", status: "completed" };
  const keep = [
    { role: "user", text: "Decisions made while you were away" },
    { role: "assistant", text: "Decisions made while you were away" },
    notice("approval"),
    { role: "tool", approval: { requestId: 3 }, tool },
    { role: "tool", question: { requestId: 7 }, tool },
    { role: "tool", tool: { ...tool, status: "failed" } },
  ];
  const all = [...keep, notice("decision"), notice("question"), notice("allowed"), { role: "tool", tool }] as Block[];
  expect(conversationRows(all)).toEqual(keep);
  expect(all).toHaveLength(10);
  const entries = [
    { kind: "decision", at: 1 },
    { kind: "errored", at: 2 },
    { kind: "message", at: 3 },
  ] as const;
  expect(accountEntries([...entries])).toEqual(entries.slice(1));
});
