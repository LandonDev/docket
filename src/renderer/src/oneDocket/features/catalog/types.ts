import type { WorkspaceLink } from "@shared/contract-work-links";
import type { HostBuild } from "@shared/linkHomes";
import type { CatalogKey, ProjectKey, ProjectRef, RepoKey, WorkspaceKey, WorkspaceRef } from "@shared/oneDocket/identity";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import type { SharedCatalog } from "./shared";

export type HostState = "online" | "offline" | "stale" | "unsupported";
export interface CatalogHost {
  host: string;
  environmentId: string;
  name: string;
  state: HostState;
  asOf: number | null;
  build?: HostBuild;
  provisional?: boolean;
  denied?: boolean;
  workEnabled?: boolean;
  linksState?: HostState;
}

export type CatalogLink = WorkspaceLink & {
  /** The answering host. Only the job host owns this row. */
  sourceHost: string;
  state: HostState;
  asOf: number | null;
};

export interface LifeosProject extends WorkspaceRef {
  ownerId: string;
  sector: string;
  id: string;
  name: string;
}

export interface CatalogInput {
  workspaces: readonly WorkspaceMeta[];
  projects: readonly ProjectMeta[];
  hosts: readonly CatalogHost[];
  links: readonly (WorkspaceLink | CatalogLink)[];
  lifeosProjects: readonly LifeosProject[];
  shared?: SharedCatalog | null;
}

type Copy = { environmentId: string; state: HostState; settingsHome: boolean; reason?: string };
export type WorkspaceCopy = WorkspaceRef & Copy & Pick<WorkspaceMeta, "path" | "kind" | "sector" | "name" | "git" | "linkId">;
export type ProjectCopy = ProjectRef & Copy & Pick<ProjectMeta, "cwd" | "branch" | "mode" | "archived" | "name" | "linkId">;

export interface CatalogWorkspace {
  key: WorkspaceKey;
  label: string;
  job: WorkspaceRef | null;
  repoKeys: readonly RepoKey[];
  projectKeys: readonly ProjectKey[];
  copies: readonly WorkspaceCopy[];
  state: HostState;
  archived?: boolean;
}
export interface CatalogProject {
  key: ProjectKey;
  label: string;
  workspaceKey: WorkspaceKey;
  kind: "code" | "lifeos" | "catalog" | "work";
  copies: readonly ProjectCopy[];
  repoKeys: readonly RepoKey[];
  lifeosProjectId: string | null;
  archived?: boolean;
}
export interface CatalogSnapshot {
  version: 1;
  revision: number | null;
  hosts: readonly CatalogHost[];
  workspaces: readonly CatalogWorkspace[];
  /** Direct Code routes, including those referenced from one or more jobs. */
  repos: readonly CatalogWorkspace[];
  projects: readonly CatalogProject[];
  /** With a shared layout, keep the original projects for exact source routes. */
  nativeProjects?: readonly CatalogProject[];
  links: readonly CatalogLink[];
  aliases: readonly { source: CatalogKey; key: CatalogKey }[];
}

export type Target = (WorkspaceRef & { projectId?: string | null }) | CatalogKey;
export type Resolution =
  | ({ status: "ready"; environmentId: string } & (WorkspaceRef | ProjectRef))
  | { status: "choose" | "offline" | "unsupported" | "missing" | "denied"; reason: string };
