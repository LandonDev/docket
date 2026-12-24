import { layoutWords } from "./layoutWords";
import type { ProjectMeta, WorkspaceMeta } from "./tcserver/types";

/** A host's own row, which its reader compares with that host's own workspaces, names no computer. */
type Row = Pick<ProjectMeta, "name" | "workspaceId"> & { environmentId?: string };
type Repo = Pick<WorkspaceMeta, "id" | "kind" | "name"> & { environmentId?: string };

/** The repo a row stands under, where the layout has no level there (`repoIsProject`); none for a job's project. */
export const repoOfRow = <W extends Repo>(row: Row, workspaces: readonly W[]): W | undefined =>
  layoutWords().repoIsProject ? workspaces.find((w) => w.id === row.workspaceId && w.environmentId === row.environmentId && w.kind !== "work") : undefined;

/** What a project's row goes by in a shared list: its own name, or its repo's where the repo is the project. */
export const projectLabel = (row: Row, workspaces: readonly Repo[]): string => repoOfRow(row, workspaces)?.name ?? row.name;
