// bun run ui:preview src/renderer/src/surfaces/transcript/UserMessage.preview.tsx#SteerLines --shot
// The line under a bubble in each of its states: a steer's word, what an unread steer is behind with that call's
// running time, and Question on a message a client marked as one (no control of this window sets that mark). The morph between two words is DOM-tested.
import { newSession, type Block, type SteerStamp } from "../../lib/session";
import { previewCwd, previewNow } from "../../lib/previewHost.preview";
import { sessionStore } from "../../lib/tcserver/store";
import { talkChunk } from "../chunks";
import { TranscriptSessionContext } from "../transcriptSession";
import { UserMessageBlock } from "./UserMessage";
import { composeForward } from "@shared/forward";
import { SelectSessionContext } from "../AgentMarkdown";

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

// bun run ui:preview src/renderer/src/surfaces/transcript/UserMessage.preview.tsx#ForwardedBubbles --shot --fresh
// A message he sent on from another thread, as the receiving thread's bubble draws it: his line under the quote, the
// message alone, a report, a long message cut at four lines, and one whose thread this window does not know.
const REPLY = "The .R files open as plain text because the Files place asks the editor by extension, and R has no entry in the list.\n\nTwo fixes: add R to the code kinds, or fall back to the code editor for any text file the list does not name.\n\nI have not changed anything yet. Say which and I will do it, with a test for both the extension and the fallback.";
const FORWARDS: { id: string; text: string }[] = [
  { id: "fwd-words", text: composeForward({ words: "Tell me exactly what is happening with R files so I can fix it in Docket", quote: "The .R files open as plain text.", from: { title: "R files", wrote: "thread", ref: { threadId: "fwd-source", seq: 12 } } }) },
  { id: "fwd-alone", text: composeForward({ words: "", quote: "Built and signed: 1.0.461 is on the feed.", from: { title: "R files", wrote: "thread", ref: { threadId: "fwd-source", seq: 14 } } }) },
  { id: "fwd-report", text: composeForward({ words: "", quote: "It asked me to press Send twice.", from: { title: "R files", wrote: "person", ref: { threadId: "fwd-source", seq: 16 } }, report: true }) },
  { id: "fwd-long", text: composeForward({ words: "Is this right?", quote: REPLY, from: { title: "R files", wrote: "thread", ref: { threadId: "fwd-source", seq: 18 } } }) },
  { id: "fwd-unknown", text: composeForward({ words: "Why did this take two tries?", quote: "The sign-in window closed before the code arrived.", from: { title: "Purdue mail triage", wrote: "thread" } }) },
];

export function ForwardedBubbles() {
  if (!sessionStore.get("fwd-source")) sessionStore.mutate((prev) => [...prev, { ...newSession("local", "claude", previewCwd, "claude:opus-5.5"), id: "fwd-source", title: "R files", blocks: [opener] }]);
  return (
    <SelectSessionContext.Provider value={() => {}}>
      <div className="flex w-full flex-col gap-4">
        {FORWARDS.map((f) => (
          <TranscriptSessionContext.Provider key={f.id} value="steer-plain">
            <UserMessageBlock block={{ id: f.id, role: "user", text: f.text, seq: 3, wroteBy: "person", forward: true }} stickyIndex={1} environmentId="local" />
          </TranscriptSessionContext.Provider>
        ))}
      </div>
    </SelectSessionContext.Provider>
  );
}
