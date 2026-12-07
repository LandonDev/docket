import type { ActViews } from "../acts/registry";

/**
 * How the meet pillar's held act is shown (`meet.publish`; docs/agents/work-meet.md "The hold"): an agent's poll or
 * booking page waiting for his Publish. The payload's `content` is the poll or page in words, a line each.
 */
export const meetActs = {
  "meet.publish": { kind: "meet.publish", chunk: null },
} satisfies ActViews;
