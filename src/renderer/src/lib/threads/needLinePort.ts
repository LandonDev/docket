// What a layout may add to the line above a thread's composer (surfaces/threads/NeedLine.tsx):
// which needs he has put away by hand, and the control that puts one away. Empty, the line is
// as it always was: every waiting agent and every waiting send, with Open alone.
import type { ComponentType } from "react";
import type { SessionMeta } from "../tcserver/types";

/** One need the line names: an agent that asks, or a waiting send by its writer and its id (`<at>:<id>`). */
export type LineNeed = { sessionId: string; send?: string };

export type NeedLineAdds = {
  /** An agent's ask he has put away: left out of the line's words. */
  askQuiet: (asker: SessionMeta) => boolean;
  /** A waiting send he has put away: left out of the line's words. */
  sendQuiet: (writerId: string, sendId: string) => boolean;
  /** Drawn after the line's words, far from Open: puts away the needs the line names. */
  Clear: ComponentType<{ needs: readonly LineNeed[]; title: string }>;
};

export const needLinePort: { adds: NeedLineAdds | null } = { adds: null };
