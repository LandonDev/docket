import {
  CalendarCheck,
  Clock,
  Folder,
  Layers,
  ListChecks,
  MessageMultiple,
  Play,
  Users,
  type IconComponent,
} from "../../chrome/icons";
import { Calendar, Mail, Project, Receipt, Task } from "../icons";

/**
 * Lightweight static metadata for every Work view (id, label, icon, order, inside) so
 * One Docket's frame and navigation resolve Work views without pulling the full pillar
 * registry (LifeOS / Convex) into first-paint chunks. `meta.test.ts` holds this table to
 * `WORK_VIEWS` in `registry.ts` row for row.
 */
export type WorkViewId =
  | "mail"
  | "messages"
  | "tasks"
  | "projects"
  | "agenda"
  | "prep"
  | "scheduling"
  | "people"
  | "money"
  | "files"
  | "forms"
  | "templates"
  | "plays"
  | "routines";

export interface WorkViewMeta {
  id: WorkViewId;
  label: string;
  icon: IconComponent;
  order: number;
  inside?: WorkViewId;
}

/**
 * Whether the Templates row stands in the column (docs/agents/work-templates.md
 * "The row"). On since Files' new view landed: a made file opens in a Files tab
 * there. Set false and the shelf is reached from Files' New alone (the owner's
 * ruling 1 in the templates plan: the row is one line to drop).
 */
export const TEMPLATES_ROW = true;

export const WORK_VIEW_META: Record<WorkViewId, WorkViewMeta> = {
  mail: { id: "mail", label: "Mail", icon: Mail, order: 0 },
  messages: { id: "messages", label: "Messages", icon: MessageMultiple, order: 0.5 },
  tasks: { id: "tasks", label: "Tasks", icon: Task, order: 1 },
  projects: { id: "projects", label: "Projects", icon: Project, order: 1.5 },
  agenda: { id: "agenda", label: "Agenda", icon: Calendar, order: 2 },
  prep: { id: "prep", label: "Meeting", icon: Calendar, order: 2.1, inside: "agenda" },
  scheduling: { id: "scheduling", label: "Scheduling", icon: CalendarCheck, order: 2.2, inside: "agenda" },
  people: { id: "people", label: "People", icon: Users, order: 2.5 },
  money: { id: "money", label: "Money", icon: Receipt, order: 2.75 },
  files: { id: "files", label: "Files", icon: Folder, order: 3.5 },
  forms: { id: "forms", label: "Forms", icon: ListChecks, order: 3.55 },
  templates: { id: "templates", label: "Templates", icon: Layers, order: 3.6 },
  plays: { id: "plays", label: "Plays", icon: Play, order: 3.75 },
  routines: { id: "routines", label: "Routines", icon: Clock, order: 4 },
};

export const workViewRowMeta = (): WorkViewMeta[] =>
  Object.values(WORK_VIEW_META)
    .sort((a, b) => a.order - b.order)
    .filter((view) => !view.inside && (TEMPLATES_ROW || view.id !== "templates"));
