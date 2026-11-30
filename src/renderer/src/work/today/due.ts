import { useMemo } from "react";
import type { SectorKey } from "@shared/work";
import type { TasksDone } from "@shared/contract-work-tasks";
import { isTodayTask, snoozeUntil } from "work-kit/lifeos/tasks";
import { formatTaskDue, isOverdue } from "work-kit/views/lib/format";
import { registry } from "../../lib/connection";
import { useMinute } from "../tasks/minute";
import { act, answerOf, mutate, useLifeosRows, type Rows } from "./lifeos";
import { goTo } from "./open";
import { useStableRows } from "./stable";
import { comeBack, leave, routeOf } from "./store";
import type { TodayAnswer, TodayEnv, TodayRow, TodaySection, TodaySource, TodayWorkspace } from "./types";

/**
 * Due: the tasks of every job that work-kit's own rule puts in its Today
 * group (pinned, or due before the next local midnight), from LifeOS's
 * `tasks:list` on the all-sector session, so this list and the Tasks view
 * never disagree. The tick is the Tasks view's: Done goes through the job's
 * host (`work.tasks.done`), so a task a thread worked completes with that
 * thread's link. Tomorrow snoozes it to the next morning. A task of a
 * LifeOS project names it on the row's second line, and Open project opens
 * its page; the names come from one `projects:list` read beside the tasks'.
 * While a job's names are out, or when they fail, Open project still opens
 * the task's project by its id; a failed read says so in one quiet line.
 */

const SECTION: TodaySection = { id: "due", title: "Due", order: 30, empty: "Nothing due today", fold: 7, lifeos: true, bones: "tick" };

export type DueTask = { _id: string; title: string; sector: SectorKey; status: string; priority?: string; dueAt?: number; dueTimed?: boolean; pinned?: boolean; projectId?: string };
export type DueProject = { _id: string; name: string };

export const taskKey = (id: string): string => `task:${id}`;
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

type Ways = {
  workspaceOf(sector: SectorKey): TodayWorkspace | null;
  open(workspace: TodayWorkspace, task: DueTask): void;
  done(workspace: TodayWorkspace, task: DueTask): Promise<void>;
  tomorrow(task: DueTask): Promise<void>;
  /** the task's project, where it has one LifeOS still lists; a name of "" while the names are not known */
  projectOf?(task: DueTask): DueProject | null;
  openProject?(workspace: TodayWorkspace, project: DueProject): void;
};

/**
 * Today's tasks as rows: the most overdue first, then today's by time, then
 * those pinned with no date. The fact is what the Tasks view says of the due
 * time, late once it has passed. A sector with no job is left out.
 */
export function dueRows(tasks: readonly DueTask[], now: number, ways: Ways, timeZone = zone): TodayRow[] {
  return tasks
    .filter((task) => isTodayTask(task, now, timeZone) && ways.workspaceOf(task.sector))
    .map((task): TodayRow => {
      const workspace = ways.workspaceOf(task.sector)!;
      const project = ways.projectOf?.(task) ?? null;
      return {
        key: taskKey(task._id),
        section: SECTION.id,
        sector: task.sector,
        title: task.title,
        ...(project?.name ? { detail: project.name } : {}),
        ...(task.dueAt !== undefined ? { at: task.dueAt, when: formatTaskDue(task.dueAt, task.dueTimed, now), ...(isOverdue(task.dueAt, task.dueTimed, now) ? { late: true } : {}) } : {}),
        workspace: { environmentId: workspace.environmentId, workspaceId: workspace.workspaceId },
        // The job is looked up when he presses, not when the row was built: a row kept from before a reopen acts on the
        // job its column names now.
        lead: {
          kind: "tick",
          label: `Mark ${task.title} done`,
          run: () => {
            const now = ways.workspaceOf(task.sector);
            return now ? ways.done(now, task) : Promise.reject(new Error("No job holds this task's sector"));
          },
        },
        open: () => {
          const now = ways.workspaceOf(task.sector);
          if (now) ways.open(now, task);
        },
        acts: [
          { label: "Tomorrow", run: () => ways.tomorrow(task) },
          ...(project && ways.openProject
            ? [
                {
                  label: "Open project",
                  run: async () => {
                    const now = ways.workspaceOf(task.sector);
                    if (now) ways.openProject!(now, project);
                  },
                },
              ]
            : []),
        ],
      };
    });
}

/**
 * A task's project as its row knows it: by name once LifeOS lists it, none once its job's names came whole without
 * it, and by its id alone while that job's names are out or failed (`projects` null, or `known` false for its sector),
 * so Open project still opens it. Another job's names having come says nothing of this one's.
 */
export function projectOfTask(task: DueTask, projects: ReadonlyMap<string, DueProject> | null, known: (sector: SectorKey) => boolean = () => true): DueProject | null {
  if (!task.projectId) return null;
  const named = projects?.get(task.projectId);
  if (named) return named;
  return projects && known(task.sector) ? null : { _id: task.projectId, name: "" };
}

/** The one quiet line when a job's names failed and a row shows its project by Open project alone. */
export const NAMES_LOST = "Project names did not load";
/** Whether the names failed: the first read, or one job's own (not one that waits on its host's LifeOS). */
export const namesFailed = (read: Pick<Rows<unknown>, "error" | "lost">): boolean => !!read.error || read.lost.some((l) => !l.waits);
export const namesNote = (namesFailed: boolean, rows: readonly TodayRow[] | null): string | undefined =>
  namesFailed && rows?.some((row) => !row.detail && row.acts?.some((a) => a.label === "Open project")) ? NAMES_LOST : undefined;

const pick = (value: DueTask[]): DueTask[] => value;
const idOf = (task: DueTask): string => task._id;
const pickProjects = (value: DueProject[]): DueProject[] => value;
const idOfProject = (project: DueProject): string => project._id;
const NO_ARGS = {};
const NONE: readonly TodayRow[] = [];

/** One of his acts on a task: the row leaves at once, and comes back if the act fails or he undoes it. */
async function away<T>(key: string, run: () => Promise<T>): Promise<T> {
  leave(key);
  try {
    return await run();
  } catch (error) {
    comeBack(key);
    throw error;
  }
}

function useDue(env: TodayEnv): TodayAnswer {
  const now = useMinute();
  const read = useLifeosRows<DueTask[], DueTask>(env, "tasks:list", NO_ARGS, pick, idOf);
  // The projects' names, for the row's second line: a row waits for none of them.
  const projectRead = useLifeosRows<DueProject[], DueProject>(env, "projects:list", NO_ARGS, pickProjects, idOfProject);
  const projectRows = projectRead.rows;
  const projects = useMemo(() => (projectRows ? new Map(projectRows.map((p) => [p._id, p])) : null), [projectRows]);
  const namesKnown = projectRead.known;
  const lifeos = env.lifeos;
  // A task is written through the session it was read through: its sector's own, where the first session lacks it.
  const sessionOf = read.sessionOf;
  // The page's route as it is when he presses (store.ts `routeOf`), where a page or its keeper runs; else this env's.
  const workspaceOf = useMemo(() => (sector: SectorKey): TodayWorkspace | null => routeOf(sector) ?? env.workspaceOf(sector), [env.workspaceOf]);
  const built = useMemo(
    () =>
      read.rows &&
      dueRows(read.rows, now, {
        workspaceOf,
        open: (workspace, task) => goTo(workspace, { view: "tasks", task: task._id }),
        done: (workspace, task) =>
          away(taskKey(task._id), () =>
            act({
              run: () => registry.linkOf(workspace.environmentId).request<TasksDone>("work.tasks.done", { workspaceId: workspace.workspaceId, taskId: task._id }),
              message: "Marked done",
              failed: "mark done",
              undo: () => mutate(sessionOf(task.sector), "tasks:reopen", { id: task._id }).finally(() => comeBack(taskKey(task._id))),
            }),
          ).then(() => undefined),
        projectOf: (task) => projectOfTask(task, projects, namesKnown),
        openProject: (workspace, project) => goTo(workspace, { view: "projects", project: project._id }),
        tomorrow: (task) =>
          away(taskKey(task._id), () =>
            act({
              run: () => mutate(sessionOf(task.sector), "tasks:snooze", { id: task._id, until: snoozeUntil("tomorrow", Date.now(), zone) }),
              message: "Snoozed until tomorrow",
              failed: "snooze",
              undo: () => mutate(sessionOf(task.sector), "tasks:unsnooze", { id: task._id }).finally(() => comeBack(taskKey(task._id))),
            }),
          ).then(() => undefined),
      }),
    [read.rows, now, workspaceOf, sessionOf, projects, namesKnown],
  );
  // What a row's presses close over: the jobs they open in and the sessions they write through.
  const ways = useMemo(() => ({}), [workspaceOf, sessionOf]);
  const rows = useStableRows(built ?? NONE, ways);
  const jobName = env.workspaceOf;
  const note = namesNote(namesFailed(projectRead), built || null);
  return useMemo<TodayAnswer>(() => answerOf(read, built && rows, lifeos, "tasks", note, (sector) => jobName(sector)?.name), [read, built, rows, lifeos, note, jobName]);
}

export const source: TodaySource = { id: "due", section: SECTION, use: useDue };
