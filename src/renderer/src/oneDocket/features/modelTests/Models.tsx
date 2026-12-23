import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TestTask } from "@shared/modelTests";
import { ChevronLeft, Settings } from "../../../chrome/icons";
import { Loaded, Region } from "../../../components/bones";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "../../../components/ui/empty";
import { Tabs, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import { coverFrame, frameCovered } from "../../../lib/paneCover";
import { choose } from "../../../lib/workSwitch";
import type { WorkspaceIdentity } from "../../identity";
import type { FramePorts } from "../../ports";
import { onModelTestsDoor } from "./door";
import { Judge } from "./Judge";
import { Running } from "./Running";
import { RUN_DEFAULTS } from "@shared/modelTests";
import { refusalWords } from "../../../lib/settingsHome";
import { SwitchRow } from "./parts";
import { reload, saveSettings, useModelTests, refreshRunSettings, useRunSettingsRead, type JudgeRow, type Snapshot } from "./store";
import { TaskDialog, kindWord } from "./TaskDialog";
import { Tasks } from "./Tasks";
import "./models.css";

/**
 * Models: the page where he makes tests, runs them on several models and
 * judges what they made without knowing whose is whose. It opens from Pages
 * and covers the pane as Away history does (docs/agents/model-tests.md).
 */
export function Models({ ports }: { ports: FramePorts }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(
    () =>
      onModelTestsDoor(() => {
        const active = document.activeElement;
        opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
        choose();
        setRoot(anchor.current?.closest<HTMLElement>(".one-window") ?? null);
      }),
    [],
  );
  function close() {
    setRoot(null);
    const from = opener.current?.isConnected ? opener.current : root?.querySelector<HTMLElement>(".one-pages");
    from?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!root) return;
    root.setAttribute("data-show-models", "");
    const uncover = frameCovered() ? undefined : coverFrame(close);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.repeat || event.isComposing || event.defaultPrevented) return;
      if (!(event.target instanceof Element && event.target.closest("[data-model-tests]"))) return;
      // A field takes its own Escape first (the reason goes back to the table).
      if (event.target.closest("textarea, input")) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    const other = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".one-top")) setRoot(null);
    };
    root.addEventListener("keydown", escape, true);
    root.addEventListener("click", other, true);
    return () => {
      root.removeAttribute("data-show-models");
      uncover?.();
      root.removeEventListener("keydown", escape, true);
      root.removeEventListener("click", other, true);
    };
  }, [root]);
  return (
    <>
      <span ref={anchor} hidden />
      {root ? <Live identity={ports.identity} close={close} root={root} /> : null}
    </>
  );
}

function Live({ identity, close, root }: { identity: WorkspaceIdentity; close: () => void; root: HTMLElement }) {
  const data = useModelTests();
  return <PortalView root={root} data={data} identity={identity} close={close} />;
}

function PortalView(props: { root: HTMLElement; data: Snapshot; identity: WorkspaceIdentity; close: () => void }) {
  return createPortal(<ModelsView data={props.data} identity={props.identity} close={props.close} />, props.root);
}

export type View = "judge" | "running" | "judged" | "tests";

/** What the page shows from one read: its views' rows and counts. */
export function viewsOf(data: Snapshot, held: ReadonlySet<string>) {
  const rows = [...(data.runs ?? [])]
    .sort((a, b) => b.createdAt - a.createdAt)
    .flatMap((run) => data.judging.get(run.id) ?? []);
  const key = (row: JudgeRow) => `${row.runId}/${row.taskId}`;
  const ready = rows.filter((row) => row.letters !== null);
  return {
    toJudge: ready.filter((row) => !row.revealed || held.has(key(row))),
    judged: ready.filter((row) => row.revealed && !held.has(key(row))),
    running: (data.runs ?? []).filter((run) => run.state === "running"),
    runningTests: rows.filter((row) => row.letters === null).length,
  };
}

/** The page drawn from a read; `Models` gives it the live one. */
export function ModelsView({
  data,
  identity,
  close,
  initial,
  initialAt,
  initialEditing,
  initialPicked,
  initialSettings,
}: {
  data: Snapshot;
  identity: WorkspaceIdentity;
  close: () => void;
  initial?: View;
  /** Where the judging cursor starts (a preview's moment). */
  initialAt?: { taskId: string; letter: string; open?: boolean; record?: boolean };
  initialEditing?: "new";
  initialPicked?: readonly string[];
  /** The settings popover open (a preview's moment). */
  initialSettings?: boolean;
}) {
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set());
  const [chosen, setView] = useState<View | null>(initial ?? null);
  const [editing, setEditing] = useState<TestTask | "new" | null>(initialEditing ?? null);
  const views = useMemo(() => viewsOf(data, held), [data, held]);
  const tasks = data.tasks ?? [];
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const label = (key: string | null) => (key ? identity.groups.get(key as never)?.label : undefined);
  const whereTask = (task: Pick<TestTask, "kind" | "workspace">) => [kindWord(task.kind), label(task.workspace)].filter(Boolean).join(", ");
  const whereRow = (row: JudgeRow) => {
    const task = byId.get(row.taskId);
    return task ? whereTask(task) : kindWord(row.kind);
  };
  const loading = data.tasks === null && !data.error;
  const empty = data.tasks !== null && tasks.length === 0 && !data.runs?.length;
  const view: View = chosen ?? (views.toJudge.length ? "judge" : views.running.length ? "running" : "tests");
  const counts: Record<View, number> = { judge: views.toJudge.length, running: views.runningTests, judged: views.judged.length, tests: tasks.length };
  const words: Record<View, string> = { judge: "To judge", running: "Running", judged: "Judged", tests: "Tests" };
  const tabs = (
    <Tabs value={view} onValueChange={(v) => setView(v as View)}>
      <TabsList>
        {(Object.keys(words) as View[]).map((v) => (
          <TabsTrigger key={v} value={v} className="gap-1.5 px-2.5">
            {words[v]}
            {counts[v] ? <span className="font-normal tabular-nums text-muted-foreground">{counts[v]}</span> : null}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
  return (
    <section aria-label="Models" data-model-tests="" className="z-20 col-span-full row-start-2 row-end-3 flex min-h-0 min-w-0 flex-col bg-background text-[13px] leading-5">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <Button size="icon-sm" variant="ghost" aria-label="Back from Models" onClick={close}>
          <ChevronLeft />
        </Button>
        <h2 className="m-0 font-medium">Models</h2>
        {empty || loading ? null : <div className="ms-3 max-sm:hidden">{tabs}</div>}
        <div className="ms-auto flex items-center gap-1">
          {empty ? null : (
            <Button variant="ghost" size="sm" onClick={() => setEditing("new")}>
              New test…
            </Button>
          )}
          <TestSettings initialOpen={initialSettings} />
        </div>
      </header>
      {empty || loading ? null : <div className="flex h-12 shrink-0 items-center px-4 sm:hidden">{tabs}</div>}
      <Region loading={loading} label="Loading the tests" fill bones={() => <ViewBones />}>
        {data.error && data.tasks === null ? (
          <div className="flex flex-col items-start gap-2 px-6 py-5">
            <p className="m-0 text-muted-foreground">{data.error}</p>
            <Button variant="secondary" size="sm" onClick={() => void reload()}>
              Retry
            </Button>
          </div>
        ) : empty ? (
          <Empty className="flex-1">
            <EmptyHeader>
              <EmptyTitle>No tests yet</EmptyTitle>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => setEditing("new")}>New test…</Button>
            </EmptyContent>
          </Empty>
        ) : view === "judge" || view === "judged" ? (
          (view === "judge" ? views.toJudge : views.judged).length ? (
            <Judge
              key={view}
              rows={view === "judge" ? views.toJudge : views.judged}
              judged={view === "judged"}
              initial={initialAt}
              where={whereRow}
              onDone={(row) => {
                const next = new Set(held);
                next.delete(`${row.runId}/${row.taskId}`);
                setHeld(next);
              }}
              onRevealed={(row) => setHeld(new Set([...held, `${row.runId}/${row.taskId}`]))}
            />
          ) : (
            <Quiet>{view === "judge" ? "Nothing to judge" : "Nothing judged yet"}</Quiet>
          )
        ) : view === "running" ? (
          views.running.length ? <Running runs={views.running} tasks={tasks} where={whereTask} /> : <Quiet>Nothing running</Quiet>
        ) : (
          <Tasks tasks={tasks} where={whereTask} onEdit={setEditing} onStarted={() => setView("running")} initialPicked={initialPicked} />
        )}
      </Region>
      {editing ? (
        <TaskDialog
          task={editing === "new" ? null : editing}
          identity={identity}
          kinds={tasks.map((t) => t.kind)}
          onStarted={() => setView("running")}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}

/**
 * His settings for tests, behind the header's gear: one switch, whether a new test starts fenced. It is kept as he
 * flips it (`tests.settings.set`); a refusal puts the switch back and says why under it.
 */
function TestSettings({ initialOpen = false }: { initialOpen?: boolean }) {
  const [open, setOpen] = useState(initialOpen);
  const { settings, failed, retry } = useRunSettingsRead();
  const [error, setError] = useState("");
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // His default as the host has it now.
        if (next) refreshRunSettings();
        setOpen(next);
      }}
    >
      <Tip label="Test settings">
        <PopoverTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Test settings" />}>
          <Settings />
        </PopoverTrigger>
      </Tip>
      <PopoverContent align="end" aria-label="Test settings" className="w-64 gap-0 p-3">
        <Loaded
          data={settings}
          sample={RUN_DEFAULTS}
          label="Loading the settings"
          failed={
            failed ? (
              <div className="flex min-h-7 items-center justify-between gap-3">
                <span className="text-muted-foreground">The settings could not be read.</span>
                <Button variant="ghost" size="sm" onClick={retry}>
                  Retry
                </Button>
              </div>
            ) : null
          }
        >
          {(s) => (
            <SwitchRow
              setting
              label="Fence new tests"
              checked={s.fenced}
              onCheckedChange={(on) => {
                setError("");
                // The switch goes back by itself when this rejects (`SettingSwitch`); the line says why.
                return saveSettings({ fenced: on }).catch((err) => {
                  setError(refusalWords(err) || "It could not be saved.");
                  throw err;
                });
              }}
              description={error ? <span role="alert" className="text-destructive">{error}</span> : undefined}
            />
          )}
        </Loaded>
      </PopoverContent>
    </Popover>
  );
}

function Quiet({ children }: { children: string }) {
  return <p className="m-0 px-6 py-5 text-muted-foreground max-sm:px-4">{children}</p>;
}

/** The judging table's shape while the tests are read. */
function ViewBones() {
  return (
    <div className="flex flex-col px-6 pt-4">
      {["Pricing page for the shop", "Reply to a refund request", "Review the checkout change", "Plan the move"].map((title) => (
        <div key={title} className="flex flex-col py-1.5">
          <span className="font-medium">{title}</span>
          <span className="text-xs">Web screen, a workspace</span>
        </div>
      ))}
    </div>
  );
}
