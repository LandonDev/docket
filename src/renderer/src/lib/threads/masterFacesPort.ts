// What a layout may add to a master's page (surfaces/threads/MasterView.tsx): One Docket's board,
// its work log shown or hidden, and the pane beside it (docs/agents/one-docket.md "The master page"). Empty, the page is as it
// always was: the board beside the master's chat, its Updates read from `batch.timeline`.
import type { ComponentType, ReactNode } from "react";
import type { SplitState } from "../../surfaces/threads/SplitShell";

/** What the master's field stands under: the board beside the pane of faces, on the board's measure; the transcript in
 *  the page's one pane, on the transcript's column as it lies; another tab of the one pane, on that column centred, so
 *  the field does not move between tabs. */
export type FieldUnder = "board" | "transcript" | "tab";

/** What the master's page hands the layout's frame. */
export type MasterPageProps = {
  /** The master's session id and its host, as this window's slot for it. */
  masterId: string;
  environmentId: string;
  /** The workspace the master lives in: the window's return record keeps the face he left under it. */
  workspaceId: string;
  title: ReactNode;
  /** The view's buttons, before the frame's own. */
  actions: ReactNode;
  /** The thread's paused row, under the header (SplitShell `held`). */
  held: ReactNode;
  /** The split the page keeps across a trip into a child. */
  split: SplitState;
  /** The board's column: its head, and its list with the work log as a section (while he shows it). */
  board: ReactNode;
  /** The master's field, docked under the board's column, or under the transcript in the page's one pane. */
  foot: (under: FieldUnder) => ReactNode;
  /** The master's transcript, for watching: the pane's Transcript face, mounted only while that face is in front. */
  transcript: ReactNode;
  /** Bumped when a press asks for a moment of the master's transcript: the page brings the Transcript face forward. */
  toTranscript: number;
  /** Whether the pane beside the board lies over it (a narrow pane): the board's rows are then not before him. */
  onCovered: (covered: boolean) => void;
};

export type MasterFaces = {
  /** The page's frame around the board column and the pane beside it. */
  Page: ComponentType<MasterPageProps>;
  /** Drawn under the board's head, over its list: a run plan that waits for his Start (nothing while none does). */
  RunPlan: ComponentType<{ masterId: string; environmentId: string }>;
};

/** Filled by One Docket at load (oneDocket/features/master/faces.ts `bindMasterPage`); read by the master's page. */
export const masterFacesPort: {
  faces: MasterFaces | null;
  /** Starts loading the master page and run plan chunks beside `threadViewsChunk` when a master is on screen. */
  preload: (() => Promise<unknown>) | null;
  /** Queues the master page and run plan chunks in the idle preloader beside `threadViewsChunk`. */
  preloadIdle: (() => void) | null;
} = { faces: null, preload: null, preloadIdle: null };

/** Who hears what he types in the master's field, on One Docket's master page. */
export const TO_THE_MASTER = "Tell the master what to do";
