import { useEffect, useId, useRef, useState } from "react";
import { keepsThreads, ONE_KIND_WITHHELD, type WorkspaceWorkSettings } from "@shared/work";
import { oneKindOn } from "@shared/work/oneKind";
import { ConfirmDialog, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { Switch } from "../../../components/ui/switch";
import { registry, useEnvironmentStatuses } from "../../../lib/connection";
import { useLinkMay } from "../../../lib/linkMayCore";
import { PROJECT_KEEP_THREADS, PROJECT_ONE_KIND, type SettingEntry } from "../../../lib/settings/map";
import { SaveMark } from "../../../surfaces/settings/parts/SaveMark";
import { useSaved } from "../../../surfaces/settings/parts/useSaved";
import type { JobKey } from "../../identity";
import { putOneKind } from "./oneKind";

/** `name` as he knows the job; `jobKey` names the job whose screens follow its flip (oneKind.ts). */
type Job = { environmentId: string; workspaceId: string; sector: string; name: string; jobKey?: JobKey };
type Settings = Pick<WorkspaceWorkSettings, "oneKind" | "keepThreads">;

const OLD_HOME = "Update its home computer first.";

function homeLink(env: string) {
  const link = registry.link(env);
  if (!link?.connected) throw new Error("Workspace offline");
  return link;
}

/**
 * A job's switches (docs/agents/workspace-links.md), both limits of his, off by default: one kind of thread, and who
 * reads its threads. Both are read once from the job's home and set there (`work.workspace.get`, `.set`), which takes
 * them from his press alone. Drawn only where this window's key may set them.
 */
export function JobSwitches(job: Job) {
  const may = useLinkMay(job.environmentId, "work.workspace.set");
  return may ? <Switches {...job} /> : null;
}

function Switches({ environmentId, workspaceId, sector, name, jobKey }: Job) {
  // What the home last confirmed: the read, then each change it took.
  const [settings, confirm] = useState<Settings>();
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const ownRules = ONE_KIND_WITHHELD.includes(sector);
  const turnOff = useTurnOff(PROJECT_KEEP_THREADS, ownRules, `${name}’s threads and your others can then read each other, quoted mail included.`);
  const transport = useEnvironmentStatuses().get(environmentId)?.transport;
  const read = settings !== undefined;
  useEffect(() => {
    if (read) return;
    let current = true;
    fail(false);
    void (async () => homeLink(environmentId).request<Settings>("work.workspace.get", { workspaceId }, { retry: false }))()
      .then(answer => {
        if (!current) return;
        confirm(answer ?? {});
        if (jobKey) putOneKind(jobKey, oneKindOn(answer));
      }, () => { if (current) fail(true); });
    return () => { current = false; };
    // A read that failed asks again as the home comes back.
  }, [environmentId, workspaceId, jobKey, read, transport, attempt]);

  async function set(patch: Settings) {
    const answer = await homeLink(environmentId).request<Settings>("work.workspace.set", { workspaceId, patch }, { retry: false });
    // A home on an older version answers without the setting it did not know.
    if (Object.entries(patch).some(([key, value]) => answer?.[key as keyof Settings] !== value)) throw new Error(OLD_HOME);
    confirm(answer);
    if (jobKey) putOneKind(jobKey, oneKindOn(answer));
  }

  if (failed) return (
    <div className="flex min-h-9 items-center justify-between gap-2">
      <span role="alert">Couldn’t read these switches.</span>
      <Button size="sm" variant="secondary" onClick={() => retry(n => n + 1)}>Retry</Button>
    </div>
  );
  return (
    <div className="grid gap-2">
      {!ownRules && (
        // The switch is the limit: on stores `oneKind: false`, off stores `true` (absent reads the same). On, it
        // holds for threads started from then on (a thread keeps the tools it has); off, it reaches every thread.
        <Row setting={PROJECT_ONE_KIND} on={settings && !oneKindOn(settings)} line={apart => apart ? "New threads do work or code" : "Threads do work and code"}
          set={apart => set({ oneKind: !apart })} />
      )}
      <Row setting={PROJECT_KEEP_THREADS} on={settings && keepsThreads(settings, sector)}
        // A job with its own rules has the wall both ways, so its line speaks of both.
        line={on => ownRules ? on ? "Only this job and its linked repos read each other" : "Its threads and others read each other"
          : on ? "Only this job and its linked repos read them" : "Every thread can read them"}
        before={turnOff.before}
        set={keepThreads => set({ keepThreads })} />
      {turnOff.dialog}
    </div>
  );
}

/** Turned off for a job with its own rules (Purdue), a switch opens what those rules kept: asked once, and in no other job. Shared with the Servers list's fence. */
export function useTurnOff(setting: SettingEntry, ownRules: boolean, body: string) {
  const [opening, ask] = useState<(yes: boolean) => void>();
  return {
    before: (on: boolean) => on || !ownRules ? true : new Promise<boolean>(answer => ask(() => answer)),
    dialog: opening && (
      <ConfirmDialog title={`Turn off ${setting.title}?`} body={body} confirmLabel="Turn off"
        onCancel={() => { opening(false); ask(undefined); }}
        onConfirm={() => {}} onDone={() => { opening(true); ask(undefined); }} />
    ),
  };
}

/** One switch of a job on this sheet: its name, the line that says what holds now, and the home's answer. Shared with the Servers list's own switches (WorkspaceServers.tsx). */
export function Row({ setting, on, line, before, set, disabled = false }: {
  setting: SettingEntry;
  /** Shown, and not his to press: another switch decides it for now. */
  disabled?: boolean;
  /** As the home last confirmed it; undefined while it is read. */
  on: boolean | undefined;
  /** What holds with it on, and off. */
  line(on: boolean): string;
  before?(on: boolean): boolean | Promise<boolean>;
  set(on: boolean): Promise<void>;
}) {
  const described = useId();
  const [asked, show] = useState<boolean>();
  const saved = useSaved();
  // Only the newest press owns the thumb: when it ends, what the home confirmed stands.
  const press = useRef(0);
  async function change(next: boolean) {
    const mine = ++press.current;
    if (!(await (before?.(next) ?? true)) || mine !== press.current) return;
    show(next);
    await saved.run(() => set(next));
    if (mine === press.current) show(undefined);
  }
  const { id, title } = setting;
  const value = asked ?? on;
  return (
    <section data-setting={id} aria-label={title} className="min-w-0 shrink-0">
      {value === undefined ? (
        <Bones label="Loading setting">
          <div className="py-2">{title}</div>
        </Bones>
      ) : (
        <>
          <div className="flex min-h-9 items-center gap-3">
            <span className="grid min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span>{title}</span>
              <span id={described} className="text-xs text-muted-foreground">{line(value)}</span>
            </span>
            <SaveMark state={saved.state} />
            <Switch aria-label={title} aria-describedby={described} checked={value} disabled={disabled}
              aria-busy={saved.state === "saving" || saved.state === "slow"} onCheckedChange={next => void change(next)} />
          </div>
          {saved.error && (
            <div role="alert">
              <ErrorLine error={saved.error} />
            </div>
          )}
        </>
      )}
    </section>
  );
}
