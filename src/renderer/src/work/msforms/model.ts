import type { FormListRow, MsFormResponses, MsFormView } from "@shared/contract-work-msforms";
import { isOther, type MsAnyQuestion, type MsQuestion } from "@shared/work/msforms";

/**
 * The Responses half's sums for a Microsoft form (docs/agents/work-msforms.md
 * "Answers as data in Work"), over the rows the workbook gave: the one choice
 * question drawn as bars, and the column that holds the time each answer came.
 */

const lower = (s: string): string => s.trim().toLowerCase();

/** The column the Responses table draws as the time: Completion time, else Start time. */
export function timeColumnOf(got: Pick<MsFormResponses, "columns">): number | null {
  const i = got.columns.findIndex((c) => lower(c.label) === "completion time");
  if (i >= 0) return i;
  const j = got.columns.findIndex((c) => lower(c.label) === "start time");
  return j >= 0 ? j : null;
}

/** The first single choice question whose column the workbook has: the one drawn as bars. */
export function chartOf(questions: readonly MsAnyQuestion[], got: Pick<MsFormResponses, "columns">): (MsQuestion & { label: string; column: number }) | null {
  for (const q of questions) {
    if (isOther(q) || q.type !== "choice" || q.multiple) continue;
    const column = got.columns.findIndex((c) => lower(c.label) === lower(q.title));
    if (column >= 0) return { ...q, label: q.title, column };
  }
  return null;
}

/** Each option's count in that column, in the question's order, then any answer the options do not hold. */
export function answerBarsOf(got: Pick<MsFormResponses, "rows">, chart: { options?: string[]; column: number }): { label: string; count: number }[] {
  const counts = new Map<string, number>((chart.options ?? []).map((o) => [o, 0]));
  for (const row of got.rows) {
    const v = (row[chart.column] ?? "").trim();
    if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts].map(([label, count]) => ({ label, count }));
}

/** The Forms view's one list: our forms and Microsoft's, newest change first. */
export function mergeForms(ours: readonly FormListRow[], ms: readonly MsFormView[]): FormListRow[] {
  const theirs = ms.map((f): FormListRow => ({ kind: "ms", id: f.formId, title: f.title, state: f.state, count: f.count, lastAnswerAt: f.lastAnswerAt, updatedAt: f.updatedAt, ...(f.suggestions?.length ? { waiting: f.suggestions.length } : {}) }));
  return [...ours, ...theirs].sort((a, b) => b.updatedAt - a.updatedAt);
}

const STATE_WORDS: Record<string, string> = { draft: "draft", collecting: "collecting", open: "collecting", closed: "closed" };

/** A row's one muted line, a comma sentence as every Work row's facts (never a middle dot): "Microsoft, collecting, 12 responses, 2:14 PM". */
export function rowLine(row: FormListRow, time: (at: number) => string): string {
  const parts = [row.kind === "ms" ? "Microsoft" : "Docket", STATE_WORDS[row.state] ?? row.state];
  if (row.count !== null && row.state !== "draft") parts.push(`${row.count} ${row.count === 1 ? "response" : "responses"}`);
  if (row.lastAnswerAt) parts.push(time(row.lastAnswerAt));
  // an agent's changes waiting for his Accept all, on the form's bar
  if (row.waiting) parts.push(`${row.waiting} ${row.waiting === 1 ? "change waits" : "changes wait"}`);
  return parts.join(", ");
}
