import type { RailActions } from "../ports";

export type WorkspaceActions = Pick<RailActions, "onOpenChats" | "onSelectProject" | "onOpenProject" | "onRemoveProject" | "onPickFolder">;
