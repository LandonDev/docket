import { useState } from "react";
import type { TestTask } from "@shared/modelTests";
import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { dayShort } from "../../../lib/duration";
import { cn } from "../../../lib/cn";
import { RunSheet } from "./RunSheet";

/**
 * Every test he has made, newest first. He ticks the ones to run and runs
 * them together; a press on a test opens it to edit.
 */
export function Tasks({
  tasks,
  where,
  onEdit,
  onStarted,
  initialPicked,
}: {
  tasks: readonly TestTask[];
  where: (task: TestTask) => string;
  onEdit: (task: TestTask) => void;
  onStarted: () => void;
  /** Tests ticked from the start, with the run sheet open over them (a preview's moment). */
  initialPicked?: readonly string[];
}) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(initialPicked));
  const [sheet, setSheet] = useState(!!initialPicked?.length);
  const ordered = [...tasks].sort((a, b) => b.updatedAt - a.updatedAt);
  const live = ordered.filter((t) => picked.has(t.id));
  const all = live.length === ordered.length && ordered.length > 0;
  const toggle = (id: string, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(id);
    else next.delete(id);
    setPicked(next);
  };
  return (
    <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[768px] flex-col px-6 pt-3 pb-5 max-sm:px-4">
        <div className="flex h-10 items-center gap-3 px-2">
          <Checkbox aria-label="Pick every test" checked={all} indeterminate={live.length > 0 && !all} onCheckedChange={(on) => setPicked(on ? new Set(ordered.map((t) => t.id)) : new Set())} />
          <span className="flex-1 text-xs font-medium text-muted-foreground">Test</span>
          {/* The verb comes with the first tick; the row keeps its height either way. */}
          {live.length ? (
            <Button size="sm" onClick={() => setSheet(true)}>
              {`Run ${live.length === 1 ? "1 test" : `${live.length} tests`}…`}
            </Button>
          ) : null}
        </div>
        {ordered.map((task) => (
          <div
            key={task.id}
            className={cn("grid min-h-12 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-1.5", picked.has(task.id) ? "bg-muted" : "hover:bg-foreground/5")}
          >
            <Checkbox aria-label={`Pick ${task.title}`} checked={picked.has(task.id)} onCheckedChange={(on) => toggle(task.id, on)} />
            <button type="button" className="min-w-0 text-start" onClick={() => onEdit(task)}>
              <span className="block truncate font-medium">{task.title}</span>
              <span className="block truncate text-xs text-muted-foreground">{where(task)}</span>
            </button>
            <span className="text-xs tabular-nums text-muted-foreground">{dayShort(task.updatedAt)}</span>
          </div>
        ))}
      </div>
      {sheet ? (
        <RunSheet
          taskIds={live.map((t) => t.id)}
          fenced={live.some((t) => t.fenced)}
          fencedTitles={live.filter((t) => t.fenced).map((t) => t.title)}
          onClose={() => setSheet(false)}
          onStarted={() => {
            setPicked(new Set());
            onStarted();
          }}
        />
      ) : null}
    </div>
  );
}
