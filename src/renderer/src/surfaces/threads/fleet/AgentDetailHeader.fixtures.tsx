// A18: the agent detail's header (AgentDetailHeader.tsx) in four states, for a static look.
import { setHarnessModels } from "../../../lib/models";
import { threadFinishChunk } from "../../chunks";
import { agentStatus } from "../../../lib/threads/agents";
import { FLEET, fixtureMeta } from "./fleetFixture";

// The finish is in a chunk of its own: loaded before the first render, or a static page draws its fallback.
void threadFinishChunk.load();
const now = Date.now();
const working = FLEET[0].meta;
const waiting = fixtureMeta("q", {
  title: "Choose the cache",
  agentType: "explorer",
  status: "waiting",
});
const done = FLEET[2].meta;

setHarnessModels("codex", [{ id: "codex:gpt-6.1-sol", nativeId: "gpt-6.1-sol", harness: "codex", name: "GPT-6.1 Sol" }]);
const codex = fixtureMeta("sol", { provider: "codex", model: "gpt-6.1-sol", reasoning: "xhigh", title: "Check the shared recipes" });

export default [
  { name: "Codex, shared effort word", props: { meta: codex, status: agentStatus(codex), parts: [], onOpen: "fn" } },
  {
    name: "Working, every number",
    props: {
      meta: working,
      status: agentStatus(working),
      branch: "feature-x",
      parts: [
        { key: "diff", adds: 140, dels: 12 },
        { key: "tasks", text: "3/7 tasks" },
        { key: "context", text: "42% context" },
        { key: "cost", text: "$0.12" },
      ],
      onOpen: "fn",
    },
  },
  {
    // At work with its host's time: after the word, when it is expected done and how far through it is.
    name: "Working, with its finish",
    props: {
      meta: working,
      status: agentStatus(working),
      parts: [{ key: "tasks", text: "3/7 tasks" }],
      eta: { at: now + 18 * 60_000, low: now + 10 * 60_000, high: now + 40 * 60_000, asOf: now, basis: { from: "history", samples: 40 }, progress: { worked: 29 * 60_000, total: 47 * 60_000, rate: 1 } },
      onOpen: "fn",
    },
  },
  {
    name: "Waiting on a long question",
    props: {
      meta: waiting,
      status: {
        state: "waiting",
        detail: "Should the phone's cache use bun:sqlite through the bridge, or GRDB with its own migrations and a separate write queue?",
        phrase: false,
      },
      parts: [],
      onOpen: "fn",
    },
  },
  { name: "Done, cost only", props: { meta: done, status: agentStatus(done), parts: [{ key: "cost", text: "$0.03" }], onOpen: "fn" } },
];
