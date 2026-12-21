// What a layout may put where a repo draft's branch is picked (chrome/Composer.tsx `DraftRow`). One Docket fills it
// with the control that says where the thread will work: the repo's folder, a worktree he made before, or a new one
// (oneDocket/features/project/WorktreeControl.tsx, docs/agents/one-docket.md "A thread's own worktree"). Classic
// leaves it empty and draws its branch picker as it always did.
import type { ComponentType, ReactNode } from "react";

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

export const draftPlacePort: {
  Seat: ComponentType<DraftPlaceSeatProps> | null;
  /** The folder the draft row's folder control names: a draft in a worktree still names its repo. */
  folderOf: ((sessionId: string) => string | undefined) | null;
} = { Seat: null, folderOf: null };
