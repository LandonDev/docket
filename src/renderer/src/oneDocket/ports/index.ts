import type { WorkspaceLinks } from "../features/combine/useWorkspaceLinks";
import type { WorkspaceIdentity, WorkspaceKey } from "../identity";
import type { ComponentType } from "react";
import type { Mode, ProjectRef, Route, ThreadRef, WorkspaceRef } from "../navigation/routes";
export type { Mode, NativeTarget, Page, ProjectRef, Route, ThreadRef, WorkspaceKey, WorkspaceRef } from "../navigation/routes";

export interface Store<T = unknown> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
  dispose(): void;
}
export type CatalogRow = {
  key: readonly [string, ...string[]];
  label: string;
  archived?: boolean;
  copies: readonly WorkspaceRef[];
  job: WorkspaceRef | null;
  repoKeys: readonly unknown[];
  projectKeys: readonly unknown[];
  state: string;
};
export type CatalogSnapshot = {
  version: 1;
  revision: number | null;
  workspaces: readonly CatalogRow[];
  repos?: readonly CatalogRow[];
  projects: readonly { key: readonly unknown[]; copies: readonly ProjectRef[] }[];
  hosts: readonly unknown[];
  links: readonly unknown[];
  aliases: readonly unknown[];
};
export type ActivityRow = {
  ref: ThreadRef;
  workspace: WorkspaceRef | null;
  project: ProjectRef | null;
  master: ThreadRef | null;
  linkFrom: unknown;
  forecast: unknown;
  currentTask?: string | null;
  latestStep?: string | null;
  needsYou?: boolean;
};
export type ActivitySnapshot = { version: 1; revision: number; hosts: readonly unknown[]; rows: readonly ActivityRow[] };
export type ResultRef = ThreadRef & { seq: number };
export interface Providers {
  // Inert pilot ports for the feature slots until their separate conversions.
  catalog: (Store<CatalogSnapshot> & { resolveTarget(ref: unknown): unknown; setShared?(snapshot: unknown): void }) | null;
  activity: (Store<ActivitySnapshot> & { setInterest(refs: readonly ThreadRef[]): void }) | null;
  catalogSync: (Store & { apply(change: unknown, baseRevision: number, operationId: string): Promise<unknown> }) | null;
  results: (Store & { set(ref: ResultRef, saved: boolean, expectedRevision: number, operationId: string): Promise<unknown> }) | null;
}

export type TitleActions = Pick<import("../../shell/AppShell").ShellParts["titleBar"], "headerEvents" | "onShowTerminal" | "onNewTerminal">;
export type RailActions = import("../../shell/AppShell").ShellParts["rail"];

export interface FramePorts extends Providers {
  rail?: RailActions;
  titleActions?: TitleActions;
  version: 1;
  identity: WorkspaceIdentity;
  workspaceOrder: readonly WorkspaceKey[];
  running?: ReadonlyMap<WorkspaceKey, number>;
  workspaceLinks: WorkspaceLinks;
  /** Native row shown in the pane, for slots that still list a single copy. */
  member?: WorkspaceRef;
  /** The route has an activity list, including Chats without a native member. */
  hasList: boolean;
  /** The thread in the pane, even while Overview covers it. */
  openRef?: ThreadRef;
  getRoute(): Route;
  navigate(route: Route, mode?: Mode): void;
  openThread(ref: ThreadRef, anchor?: number): void;
  preview(ref: ThreadRef | null): void;
  previewed: ThreadRef | null;
  back(): void;
  /** Start a thread in the workspace in front, as the top row's button does. Absent where the frame offers none. */
  newThread?(): void;
  /** Register a visible list. Release on unmount or before replacing it. */
  interest(refs: readonly ThreadRef[]): () => void;
}

export const owners = {
  doors: ["notices"],
  settings: ["settings"],
  footer: ["footer"],
  pages: ["pages", "favorites"],
  sidebar: ["sidebar"],
  overview: ["overview"],
  resources: ["resources"],
  returnControls: ["returnControls"],
  awayHistory: ["awayHistory"],
  asks: ["asks"],
  reviews: ["reviewsPage"],
  playbook: ["yourWays"],
  modelTests: ["modelTests"],
  search: ["search"],
} as const;
export type SlotName = (typeof owners)[keyof typeof owners][number];
export type Slots = Partial<Record<SlotName, ComponentType<{ ports: FramePorts }>>>;
export type Entry =
  | { version: 1; id: keyof typeof owners; slots: Slots }
  | { [K in keyof Providers]: { version: 1; id: K; connect(): NonNullable<Providers[K]> } }[keyof Providers];
