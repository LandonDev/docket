// Fixtures for `bun run ui:preview src/renderer/src/chrome/ContextMeter.tsx#ContextMeter` (the
// meter at rest) and `#ContextBreakdown` (its popover's body): one list serves both. `compactStates` are the row's
// Compact beside the meter (ContextMeter.preview.tsx#ComposerRowPreview).
import type { ContextReading } from "../lib/contextCache";

const reading: ContextReading = {
  totalTokens: 80_000,
  maxTokens: 200_000,
  percentage: 40,
  categories: [
    { name: "System prompt", tokens: 3_100 },
    { name: "System tools", tokens: 14_800 },
    { name: "MCP tools", tokens: 6_200 },
    { name: "Memory files", tokens: 4_300 },
    { name: "Messages", tokens: 51_600 },
    { name: "Free space", tokens: 0 },
  ],
  memoryFiles: [
    { path: "/srv/agents/home/.claude/CLAUDE.md", tokens: 2_400 },
    { path: "/srv/agents/work/temp-code/CLAUDE.md", tokens: 1_200 },
    { path: "/srv/agents/work/temp-code/docs/CLAUDE.md", tokens: 310 },
    { path: "/srv/agents/work/temp-code/ios/CLAUDE.md", tokens: 180 },
    { path: "/srv/agents/work/temp-code/infra/CLAUDE.md", tokens: 90 },
    { path: "/srv/agents/work/temp-code/scripts/CLAUDE.md", tokens: 60 },
    { path: "/srv/agents/work/temp-code/src/CLAUDE.md", tokens: 40 },
    { path: "/srv/agents/work/temp-code/out/CLAUDE.md", tokens: 20 },
  ],
  mcpTools: [
    { name: "mcp__linear__list_issues", server: "linear", tokens: 1_900 },
    { name: "mcp__linear__get_issue", server: "linear", tokens: 1_400 },
    { name: "mcp__convex__run", server: "convex", tokens: 1_100 },
    { name: "mcp__convex__data", server: "convex", tokens: 900 },
    { name: "mcp__mobbin__search_screens", server: "mobbin", tokens: 600 },
    { name: "mcp__mobbin__search_flows", server: "mobbin", tokens: 300 },
  ],
};

export default [
  {
    name: "40% with the breakdown, its lists past six, and Compact",
    props: { sessionId: "s", usage: { used: 80_000, window: 200_000 }, reading, compact: { state: "now", press: "fn" } },
  },
  {
    name: "88%: amber",
    props: {
      sessionId: "s",
      usage: { used: 176_000, window: 200_000 },
      reading: { ...reading, totalTokens: 176_000, percentage: 88 },
      compact: { state: "now", press: "fn" },
    },
  },
  {
    name: "Compacting",
    props: { sessionId: "s", usage: { used: 120_000, window: 200_000 }, reading, compacting: true, busy: true },
  },
  {
    name: "Loading: before the first reading",
    props: { sessionId: "s", usage: { used: 30_000, window: 400_000 }, reading: null },
  },
  {
    name: "Mid-turn with no reading yet",
    props: { sessionId: "s", usage: { used: 30_000, window: 400_000 }, reading: null, busy: true },
  },
  {
    name: "A read that did not answer: one red line with Retry",
    props: { sessionId: "s", usage: { used: 30_000, window: 400_000 }, reading: null, read: "failed", onRetry: "fn" },
  },
  {
    name: "A later read that did not answer, under the rows it keeps",
    props: { sessionId: "s", usage: { used: 80_000, window: 200_000 }, reading, read: "failed", onRetry: "fn" },
  },
  {
    name: "A host with no breakdown for this thread",
    props: { sessionId: "s", usage: { used: 30_000, window: 400_000 }, reading: null, read: "none" },
  },
];

/** The row's Compact (`CompactNow`) by level and state: none at 30%, the state's words past it, amber with the meter. */
export const compactStates = [
  { name: "30%: no Compact", props: { usage: { used: 60_000, window: 200_000 } } },
  { name: "42% at rest: Compact", props: { usage: { used: 84_000, window: 200_000 } } },
  { name: "Mid-turn at 60%: Queue compact", props: { usage: { used: 120_000, window: 200_000 }, busy: true } },
  { name: "Queued: Compact queued, a press cancels", props: { usage: { used: 120_000, window: 200_000 }, busy: true, queued: true } },
  { name: "88%: amber with the meter", props: { usage: { used: 176_000, window: 200_000 } } },
  { name: "Compacting: the meter's spinner alone", props: { usage: { used: 150_000, window: 200_000 }, busy: true, compacting: true } },
  { name: "A 240px box: Compact's glyph", props: { usage: { used: 84_000, window: 200_000 }, width: 240 } },
];
