// What a layout may put where a repo draft's branch is picked (chrome/Composer.tsx `DraftRow`). One Docket fills it
// with the control that says where the thread will work: the repo's folder, a worktree he made before, or a new one
// (oneDocket/features/project/WorktreeControl.tsx, docs/agents/one-docket.md "A thread's own worktree"). Classic
// leaves it empty and draws its branch picker as it always did.
import type { ComponentType, ReactNode } from "react";
import type { CodeWorkspace } from "../work/tasks/codeThread";
import type { DraftPlace } from "./projectDrafts";

export type DraftPlaceSeatProps = {
  sessionId: string;
  enabled: boolean;
  /** The draft is a chat picked as Master. */
  master: boolean;
  /** The composer takes the focus back when the control's menu or form closes. */
  onClose: () => void;
  /** Classic's branch picker: the seat draws it wherever its own control does not apply. */
  children: ReactNode;
};

/** The control that says where a draft files, at the head of the draft row, whatever the draft is of. */
export type DraftWhereProps = {
  sessionId: string;
  enabled: boolean;
  /** Files the unsent draft elsewhere (App's `onDraftFile`). */
  onFile: (to: DraftPlace) => void;
  /** Runs before a move: the composer writes what the field holds now into the draft's record. */
  beforeFile?: () => void;
  /** Told true while a pick waits on its project being made: Send waits for it. */
  onFiling?: (busy: boolean) => void;
  /** The composer takes the focus back when the control's menu closes. */
  onClose: () => void;
};

/** The places a task's thread can start in, of the job whose sector the task is of, handed to the dialog that lists them. */
export type TaskPlacesProps = { sector: string | null; children: (rows: CodeWorkspace[]) => ReactNode };

export const draftPlacePort: {
  /** One Docket's place control (oneDocket/features/project/PlaceControl.tsx). With none, the row draws the folder
   *  picker and Work's row its own filing control, as the classic app does. */
  Where: ComponentType<DraftWhereProps> | null;
  Seat: ComponentType<DraftPlaceSeatProps> | null;
  /** What a task's start dialog lists (work/tasks/CodeThreadDialog.tsx): One Docket's place menu's own list. */
  TaskPlaces: ComponentType<TaskPlacesProps> | null;
  /** The folder the draft row's folder control names: a draft in a worktree still names its repo. */
  folderOf: ((sessionId: string) => string | undefined) | null;
} = { Where: null, Seat: null, TaskPlaces: null, folderOf: null };
