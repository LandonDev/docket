// bun run ui:preview src/renderer/src/surfaces/transcript/UserMessage.preview.tsx#SteerLines --shot
// The line under a bubble in each of its states: a steer's word, what an unread steer is behind with that call's
// running time, and Question on a message sent as one. The morph between two words is DOM-tested.
import { newSession, type Block, type SteerStamp } from "../../lib/session";
import { previewCwd, previewNow } from "../../lib/previewHost.preview";
import { sessionStore } from "../../lib/tcserver/store";
import { talkChunk } from "../chunks";
import { TranscriptSessionContext } from "../transcriptSession";
import { UserMessageBlock } from "./UserMessage";

await talkChunk.load();

export const previewClock = previewNow;

const call = (id: string, name: string, kind: string, ago: number): Block => ({ id, role: "tool", text: "", ts: previewNow - ago, tool: { name, kind, status: "running" } });
const opener: Block = { id: "open", role: "user", text: "Land the batch" };

/** One thread a state: what its open turn is in the middle of. */
const THREADS: { id: string; said: string; stamp?: SteerStamp; ask?: boolean; tail: Block[] }[] = [
  { id: "steer-plain", said: "Use the other table", stamp: { state: "sent", ts: previewNow }, tail: [] },
  { id: "steer-gate", said: "Status?", stamp: { state: "sent", ts: previewNow }, tail: [call("g", "mcp__app__batch_gate", "other", 252_000)] },
  { id: "steer-command", said: "Skip the slow tests", stamp: { state: "sent", ts: previewNow }, tail: [call("c", "Bash", "execute", 47_000)] },
  { id: "steer-compact", said: "Then start the release", stamp: { state: "sent", ts: previewNow }, tail: [{ id: "k", role: "system", text: "", compaction: { phase: "start", startedAt: previewNow - 72_000 } }] },
  { id: "steer-card", said: "Use the staging key", stamp: { state: "sent", ts: previewNow }, tail: [{ id: "q", role: "tool", text: "", tool: { kind: "question", status: "running" }, question: { questions: [] } as never }] },
  { id: "steer-read", said: "Use the other table", stamp: { state: "received", how: "in-turn", ts: previewNow }, tail: [] },
  { id: "steer-queued", said: "And update the notes", stamp: { state: "queued", ts: previewNow }, tail: [] },
  { id: "steer-failed", said: "Are you there?", stamp: { state: "failed", reason: "the harness did not start", ts: previewNow }, tail: [] },
  { id: "ask-plain", said: "Is Slack connected on the box?", ask: true, tail: [] },
  { id: "ask-gate", said: "Which threads are left?", ask: true, stamp: { state: "sent", ts: previewNow }, tail: [call("g2", "mcp__app__batch_gate", "other", 95_000)] },
];

export function SteerLines() {
  for (const t of THREADS) {
    if (sessionStore.get(t.id)) continue;
    const session = { ...newSession("local", "claude", previewCwd, "claude:opus-5.5"), id: t.id, blocks: [opener, ...t.tail] };
    sessionStore.mutate((prev) => [...prev, session]);
  }
  return (
    <div className="flex w-full flex-col gap-4">
      {THREADS.map((t) => (
        <TranscriptSessionContext.Provider key={t.id} value={t.id}>
          <UserMessageBlock
            block={{ id: `${t.id}-u`, role: "user", text: t.said, ...(t.stamp ? { steerId: t.id, steer: t.stamp } : {}), ...(t.ask ? { ask: true } : {}) }}
            stickyIndex={1}
            environmentId="local"
          />
        </TranscriptSessionContext.Provider>
      ))}
    </div>
  );
}
