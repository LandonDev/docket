import { createElement } from "react";
import type { MenuIcon } from "../../chrome/menuRows";
import { GalleryHorizontal, GitFork, type IconProps, ListChecks, MapIcon, MessageSquare, Milestone, Search, Telescope, Users, Wrench } from "../../chrome/icons";
import type { AgentType, ThreadType } from "../../lib/tcserver/types";
import { layoutWords } from "../../lib/layoutWords";

/** Every thread type's glyph, label, tint and hint, and each subagent role's glyph. */

type Glyph = typeof MessageSquare;

export const THREAD_TYPES: ThreadType[] = [
  "chat",
  "planning",
  "project-plan",
  "implementation",
  "orchestration",
  "research",
  "prototype",
];

export const THREAD_GLYPHS: Record<ThreadType, Glyph> = {
  chat: MessageSquare,
  planning: MapIcon,
  "project-plan": Milestone,
  implementation: ListChecks,
  orchestration: GitFork,
  research: Telescope,
  prototype: GalleryHorizontal,
};

export const THREAD_LABELS: Record<ThreadType, string> = {
  chat: "Chat",
  planning: "Plan",
  "project-plan": "Project plan",
  implementation: "Implement",
  orchestration: "Orchestrate",
  research: "Research",
  prototype: "Prototype",
};

/** Each type's tint class, written out whole so Tailwind generates it. */
const TYPE_TINTS: Record<ThreadType, string> = {
  chat: "text-type-chat",
  planning: "text-type-planning",
  "project-plan": "text-type-project-plan",
  implementation: "text-type-implementation",
  orchestration: "text-type-orchestration",
  research: "text-type-research",
  prototype: "text-type-prototype",
};

/** A type's tint class (docs/DESIGN.md "Type tints"): its glyph's colour
 *  and nothing else, never a title, fill or border. An unknown or absent
 *  type is drawn as chat. `TypeGlyph` is its one consumer. */
export function typeTint(type: ThreadType | null | undefined): string {
  return TYPE_TINTS[type && Object.hasOwn(TYPE_TINTS, type) ? type : "chat"];
}

/** Each type's glyph as a menu row's icon, tinted; module level, so a row's
 *  icon keeps its identity between renders. */
export const THREAD_MENU_ICONS = {} as Record<ThreadType, MenuIcon>;
for (const type of THREAD_TYPES) {
  const Glyph = THREAD_GLYPHS[type];
  // JSX leaves data-* unchecked; an object literal does not, so the props are cast once here.
  const props = { "aria-hidden": true, "data-type-glyph": type, className: typeTint(type) } as IconProps;
  const Icon = ({ strokeWidth }: { strokeWidth?: number }) => createElement(Glyph, { ...props, strokeWidth });
  Icon.displayName = `TypeMenuIcon(${type})`;
  THREAD_MENU_ICONS[type] = Icon;
}

/** Subagent glyph by role, for fleet rows and nested sidebar rows. */
export const AGENT_GLYPHS: Record<AgentType, Glyph> = {
  orchestrator: Users,
  implementer: Wrench,
  reviewer: ListChecks,
  explorer: Search,
};

/** A subagent's role as a word, for tooltips and accessible names. */
export const AGENT_WORDS: Record<AgentType, string> = {
  orchestrator: "Orchestrator",
  implementer: "Implementer",
  reviewer: "Reviewer",
  explorer: "Explorer",
};

/** The types Work's pickers offer. A thread may also start a Work plan or build, which the host takes (work/scope.ts `WORK_THREAD_TYPES`). */
export const WORK_THREAD_TYPES: readonly ThreadType[] = ["chat", "research"];

/** The draft types with per-run options (chrome/ThreadTune.tsx), set before the first send: a code draft's and a Work draft's alike. */
export const TUNABLE: ReadonlySet<ThreadType> = new Set(["research"]);

/** The types a new thread may take. Orchestration is retired: its old rows
 *  still open and draw, but no picker offers it (an app_start_thread that
 *  names it gets an implementation thread). */
export const STARTABLE_THREAD_TYPES: readonly ThreadType[] = THREAD_TYPES.filter((type) => type !== "orchestration");

/** The types a picker offers: a Work thread's two, else every startable one. */
export const threadTypesFor = (work: boolean): readonly ThreadType[] => (work ? WORK_THREAD_TYPES : STARTABLE_THREAD_TYPES);

/**
 * What a new code draft offers at a glance (chrome/DraftType.tsx): he types
 * chats and little else, a third of them run a batch, and most of the rest
 * show him looks. Master is a chat born pinned (`session.create { master }`),
 * said as a type; in the data it stays the pin. Prototype is a type of its
 * own (docs/agents/prototype-threads.md). A choice names the thread type it
 * starts and whether the thread is born a master. Every other startable type
 * sits behind the one control beside them (`OTHER_THREAD_TYPES`).
 */
export const DRAFT_CHOICES = [
  { id: "chat", label: "Chat", type: "chat", master: false },
  { id: "master", label: "Master", type: "chat", master: true },
  { id: "prototype", label: "Prototype", type: "prototype", master: false },
] as const satisfies readonly { id: string; label: string; type: ThreadType; master: boolean }[];
export type DraftChoice = (typeof DRAFT_CHOICES)[number];

/** The choice a draft's type and pin make, or null for a type behind the other control. */
export const draftChoiceOf = (type: ThreadType, master: boolean): DraftChoice["id"] | null =>
  DRAFT_CHOICES.find((choice) => choice.type === type && choice.master === (type === "chat" && master))?.id ?? null;

/** The startable types no draft choice starts: the rare case, behind one control. */
export const OTHER_THREAD_TYPES: readonly ThreadType[] = STARTABLE_THREAD_TYPES.filter((type) => !DRAFT_CHOICES.some((choice) => choice.type === type));

/** A Work thread's own hints, where code's speak of code: no code to explore, no project of code to survey or implement. */
const WORK_HINTS: Partial<Record<ThreadType, string>> = {
  chat: "Ask questions, talk a task through",
  planning: "Lay out the steps of a job and what each needs from you",
  "project-plan": "Survey the whole job, lay out its milestones",
};

/** A type's hint in a picker: in Classic a Work thread has its own; One Docket says one set in every thread. */
export const threadHintFor = (type: ThreadType, work: boolean): string =>
  layoutWords().oneSet ? (type === "chat" ? WORK_HINTS.chat! : THREAD_HINTS[type]) : ((work ? WORK_HINTS[type] : undefined) ?? THREAD_HINTS[type]);

export const THREAD_HINTS: Record<ThreadType, string> = {
  chat: "Ask questions, explore the code",
  planning: "Produce a plan document to implement from",
  "project-plan": "Survey the whole project, lay out its milestones",
  implementation: "Execute a task, todos in focus",
  orchestration: "Spawn and direct subagents",
  research: "Investigate with parallel explorers, produce a cited report",
  prototype: "Build several looks to pick from, nothing lands",
};
