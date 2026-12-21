// bun run ui:preview src/renderer/src/oneDocket/features/sister/SisterOptions.preview.tsx#SisterFieldPreview --fresh --shot
// Her field as the master page draws it, at the pane's narrow width (400px, beside the master's log) and its wide one,
// the picker open (SisterOptions.preview.fixtures.tsx). Choosing in it is covered by SisterOptions.dom.test.tsx.
import type { SisterExchange, SisterMeter, SisterView } from "@shared/contract-sister";
import { CATALOG } from "@server/shared/catalog";
import { registerBuiltinHarnesses } from "../../../lib/harness/register";
import { addPreviewHost } from "../../../lib/previewHost.preview";
import { saveModelPickerTab } from "../../../lib/models";
import { refreshCatalog } from "../../../lib/tcserver/catalog";
import { Loaded } from "./SisterFace";

const HOST = "preview-sister";
registerBuiltinHarnesses();
// Fable 5.2 serves fast mode on this host, as the probed CLI says (applyClaudeTiers); Opus 5.5 does not.
const claude = { ...CATALOG.claude, models: CATALOG.claude.models.map((m) => (m.id === "claude-fable-5-2" ? { ...m, speedTiers: ["fast"] } : m)) };
// Her harness's breakdown, as `sister.context` answers it: her prompt and tools are small, her reads are the weight.
const breakdown = {
  totalTokens: 151_000,
  maxTokens: 200_000,
  percentage: 76,
  categories: [
    { name: "Messages", tokens: 139_400 },
    { name: "MCP tools", tokens: 2_900 },
    { name: "System prompt", tokens: 800 },
    { name: "System tools", tokens: 7_900 },
  ],
  mcpTools: [
    { name: "mcp__sister__thread_read", serverName: "sister", tokens: 720 },
    { name: "mcp__sister__log", serverName: "sister", tokens: 610 },
    { name: "mcp__sister__file_page", serverName: "sister", tokens: 560 },
    { name: "mcp__sister__batch_now", serverName: "sister", tokens: 420 },
    { name: "mcp__sister__find", serverName: "sister", tokens: 380 },
    { name: "mcp__sister__cannot_know", serverName: "sister", tokens: 210 },
  ],
};
await addPreviewHost({ id: HOST, name: "This computer", answers: { "doctor.get": () => ({ claude: { found: true } }), "catalog.get": () => ({ claude }), "sister.context": () => breakdown } });
await refreshCatalog(HOST);
saveModelPickerTab("claude");

const runs: Record<"following" | "fable", Pick<SisterView, "pick" | "runsOn">> = {
  following: { pick: { same: true }, runsOn: { provider: "claude", model: "claude-opus-5-5", reasoning: "high", context1m: false, fast: false } },
  fable: { pick: { same: false, model: "claude-fable-5-2", reasoning: "max", context1m: true, fast: true }, runsOn: { provider: "claude", model: "claude-fable-5-2", reasoning: "max", context1m: true, fast: true } },
};

const clock = new Date(2026, 11, 21, 14, 40).getTime();
const meters: Record<"low" | "mid" | "near" | "queue" | "queued" | "compacting" | "compacted", SisterMeter> = {
  low: { usage: { used: 41_000, window: 200_000 }, compact: "now", compacting: false, compactedAt: null },
  mid: { usage: { used: 88_400, window: 200_000 }, compact: "now", compacting: false, compactedAt: null },
  near: { usage: { used: 151_000, window: 200_000 }, compact: "now", compacting: false, compactedAt: null },
  queue: { usage: { used: 151_000, window: 200_000 }, compact: "queue", compacting: false, compactedAt: null },
  queued: { usage: { used: 151_000, window: 200_000 }, compact: "queued", compacting: false, compactedAt: null },
  compacting: { usage: { used: 151_000, window: 200_000 }, compact: null, compacting: true, compactedAt: null },
  compacted: { usage: { used: 9_200, window: 200_000 }, compact: "now", compacting: false, compactedAt: clock - 26_000 },
};

/** `narrow`: the pane beside the master's log (400px); else the pane alone, its field at full width. `meter`: her
 *  context level and Compact as the host carries them. */
export function SisterFieldPreview({ pick = "following", narrow = false, meter }: { pick?: keyof typeof runs; narrow?: boolean; meter?: keyof typeof meters }) {
  const view: SisterView = { masterId: "m", exists: false, refusal: null, ...runs[pick], exchanges: [], more: false, seenTo: 0, ...(meter ? { meter: meters[meter] } : {}) };
  return (
    <div className="flex flex-col justify-end bg-background pt-[420px]" style={{ width: narrow ? 400 : 860, height: 640 }}>
      <Loaded view={view} masterId="m" environmentId={HOST} />
    </div>
  );
}

const answer: SisterExchange = {
  id: 4, question: "Which threads are left, and when do they finish?", askedAt: clock - 4 * 60_000, endedAt: clock - 4 * 60_000 + 11_000, firstWordAt: clock - 4 * 60_000 + 6_000,
  answer: "Five are left. Two are moving, one waits on you, and two are queued behind the map work.",
  state: "done", model: "claude-opus-5-5", sources: [], unknown: null, reading: null, error: null,
};

/** Her page with a compaction under the answer it followed: running, landed, or failed. */
export function SisterCompactedPreview({ phase = "done", narrow = false }: { phase?: "start" | "done" | "failed"; narrow?: boolean }) {
  const compaction =
    phase === "start"
      ? // The row's clock is the window's own: 12 s ago by it.
        { id: 9, phase, startedAt: Date.now() - 12_000, endedAt: null }
      : phase === "done"
        ? { id: 9, phase, startedAt: clock - 30_000, endedAt: clock - 26_000, trigger: "manual" as const, preTokens: 151_000, postTokens: 9_200, durationMs: 4_000 }
        : { id: 9, phase, startedAt: clock - 30_000, endedAt: clock - 30_000, trigger: "manual" as const, error: "The model is at its limit until 3:10 PM." };
  const view: SisterView = {
    masterId: "m2", exists: true, refusal: null, ...runs.following, more: false, seenTo: 4,
    exchanges: [{ ...answer, compactions: [compaction] }],
    meter: phase === "start" ? meters.compacting : phase === "done" ? meters.compacted : meters.near,
  };
  return (
    <div className="flex flex-col bg-background" style={{ width: narrow ? 400 : 860, height: 420 }}>
      <Loaded view={view} masterId="m2" environmentId={HOST} now={clock} />
    </div>
  );
}
