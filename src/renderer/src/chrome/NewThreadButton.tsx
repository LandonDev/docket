import { registry } from "../lib/connection";
import { useWorkspaces, WORK_CHATS } from "../lib/tcserver/workspaces";
import type { WorkspaceMeta } from "../lib/tcserver/types";
import { workHome } from "../lib/workSwitch";
import { Plus } from "./icons";
import { Button } from "../components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";

/**
 * The host a new thread of this place starts on: a workspace's own; Work Chats (`WORK_CHATS`, a key that names no
 * workspace) the host a Work Chat goes to (the box by default, `workHome`, as App's `environmentForContext` sends its
 * draft); a loose thread outside every workspace this machine. No host: no button (a workspace not in the catalog yet).
 */
export function newThreadHost(workspaceId: string | null, workspace: Pick<WorkspaceMeta, "environmentId"> | undefined): string | undefined {
  if (workspaceId === WORK_CHATS) return workHome(registry.environments(), registry.primaryEnvironmentId) ?? registry.primary().environmentId;
  return workspaceId === null ? registry.primary().environmentId : workspace?.environmentId;
}

const QUIET = "text-muted-foreground hover:text-foreground";

/**
 * The strip's Plus: a press opens the place's draft at once, a chat until he says otherwise. He picks a type, when he
 * wants one, in the draft itself (chrome/DraftType.tsx; a Work draft's own row): of the threads he types, nearly all
 * are chats, so no list stands between the press and the composer.
 */
export function NewThreadButton({
  workspaceId,
  empty,
  onStart,
}: {
  workspaceId: string | null;
  /** No chips yet: the button says so in words. */
  empty: boolean;
  onStart: () => void;
}) {
  const workspace = useWorkspaces().find((w) => w.id === workspaceId);
  if (!newThreadHost(workspaceId, workspace)) return null;

  if (empty)
    return (
      <Button variant="ghost" size="sm" data-tauri-drag-region="false" className={QUIET} onClick={onStart}>
        <Plus />
        New thread
      </Button>
    );
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="New thread" data-tauri-drag-region="false" className={QUIET} onClick={onStart} />}>
        <Plus />
      </TooltipTrigger>
      <TooltipContent side="bottom">New thread</TooltipContent>
    </Tooltip>
  );
}
