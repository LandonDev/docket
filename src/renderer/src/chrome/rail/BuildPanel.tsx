import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTruncated } from "@renderer/components/tip";
import { useLinkMay } from "../../lib/linkMayCore";
import { useHostHeld } from "../../lib/connection/degraded";
import { HeldTip } from "../../components/heldTip";
import type { BuildRun, BuildTarget, EffectiveBuild, RemoteStatus } from "@server/shared/build";
import { ChoiceSelect, type Choice } from "@renderer/components/choice-select";
import { BusyLabel, Button } from "@renderer/components/ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "@renderer/components/ui/empty";
import { Item, ItemActions, ItemContent } from "@renderer/components/ui/item";
import { Progress } from "@renderer/components/ui/progress";
import { Region } from "@renderer/components/bones";
import { StatusMark, type ThreadState } from "@renderer/components/ui/status";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@renderer/components/ui/tooltip";
import { cn } from "@renderer/lib/cn";
import { FileRefMenu } from "../../surfaces/FileRefMenu";
import { duration, useNow } from "../../lib/duration";
import { invoke } from "../../lib/native";
import { dialogErrorWords } from "../../lib/dialogErrorWords";
import { registry } from "../../lib/connection";
import { useProjects } from "../../lib/tcserver/workspaces";
import {
  cancelBuild,
  fetchBuildStatus,
  pullBranch,
  runBuild,
  useBuild,
  useSync,
  type SyncProgress,
} from "../../lib/projectRailStore";
import { openBuildSettings } from "./buildSettings";
import { FileName, folderHints } from "./changeRows";

const targetKey = (projectId: string): string => `build-target:${projectId}`;

/**
 * The right panel's Build section: one button that runs the project's
 * build command in its checkout, one status row for the run, the log
 * streaming live under it, and the files the build produced (click →
 * Finder). The command comes from the project override, the workspace
 * setting, or detection. This is the container: hooks and requests;
 * `BuildView` draws.
 */
export function BuildPanel({ projectId }: { projectId: string }) {
  const build = useBuild(projectId);
  const sync = useSync(projectId);
  const project = useProjects().find((p) => p.id === projectId);
  const workspaceId = project?.workspaceId;
  const environmentId = project?.environmentId;
  const mayBuild = useLinkMay(environmentId ?? "", "build.run");
  // Round 2: Build and Cancel go to the project's host; held while it is away.
  const held = useHostHeld(environmentId);
  const [effective, setEffective] = useState<EffectiveBuild | null | undefined>(undefined);
  // A read of the command that failed is its own state, never "No build command"; Retry asks again.
  const [readFailed, setReadFailed] = useState(false);
  const [readTry, setReadTry] = useState(0);
  // His Retry's read is out: the failed line stays, spinning, until the answer replaces it (R3-O1).
  const [retryingRead, setRetryingRead] = useState(false);
  const pressedRead = useRef(false);
  const [error, setError] = useState<string | null>(null);
  // Which branch to build: the project's own by default; another checkout
  // or local branch builds there without switching this checkout.
  const [targets, setTargets] = useState<BuildTarget[]>([]);
  // The chosen branch vs origin; undefined while loading, null when it
  // has no local ref (nothing to compare).
  const [remote, setRemote] = useState<RemoteStatus | null | undefined>(undefined);
  const [pulling, setPulling] = useState(false);
  const [pullError, setPullError] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(() => localStorage.getItem(targetKey(projectId)));

  const run = build?.run ?? null;
  const own = targets[0]?.branch ?? project?.branch ?? null;
  const chosen = target && targets.some((t) => t.branch === target) ? target : own;
  const branchArg = chosen && chosen !== own ? chosen : undefined;

  useEffect(() => {
    if (!environmentId) return;
    void fetchBuildStatus(projectId).catch(() => undefined);
    void registry.linkOf(environmentId)
      .request("build.targets", { projectId })
      .then((t) => setTargets(t as BuildTarget[]))
      .catch(() => undefined);
  }, [environmentId, projectId]);

  useEffect(() => {
    if (!environmentId) return;
    let live = true;
    const pressed = pressedRead.current;
    pressedRead.current = false;
    // Another branch or project reads afresh; his Retry keeps the failure said until its answer.
    if (!pressed) {
      setEffective(undefined);
      setReadFailed(false);
    }
    void registry.linkOf(environmentId)
      .request("build.effective", { projectId, ...(branchArg ? { branch: branchArg } : {}) })
      .then((e) => {
        if (!live) return;
        setEffective(e as EffectiveBuild | null);
        setReadFailed(false);
      })
      .catch(() => {
        if (!live) return;
        setEffective(null);
        setReadFailed(true);
      })
      .finally(() => live && setRetryingRead(false));
    return () => {
      live = false;
    };
  }, [environmentId, projectId, branchArg, readTry]);

  useEffect(() => {
    if (!chosen || !environmentId) return;
    let live = true;
    setRemote(undefined);
    setPullError(null);
    void registry.linkOf(environmentId)
      .request("build.remote", { projectId, ...(branchArg ? { branch: branchArg } : {}) })
      .then((r) => live && setRemote(r as RemoteStatus | null))
      .catch(() => live && setRemote(null));
    return () => {
      live = false;
    };
  }, [environmentId, projectId, chosen, branchArg]);

  const pull = async (): Promise<void> => {
    if (!chosen || !environmentId) return;
    setPulling(true);
    setPullError(null);
    try {
      setRemote(await pullBranch(projectId, branchArg));
    } catch (err) {
      setPullError(dialogErrorWords(err));
      void registry.linkOf(environmentId)
        .request("build.remote", { projectId, ...(branchArg ? { branch: branchArg } : {}) })
        .then((r) => setRemote(r as RemoteStatus | null))
        .catch(() => undefined);
    } finally {
      setPulling(false);
    }
  };

  const pick = (branch: string): void => {
    localStorage.setItem(targetKey(projectId), branch);
    setTarget(branch);
  };

  const start = async (): Promise<void> => {
    setError(null);
    try {
      await runBuild(projectId, branchArg);
    } catch (err) {
      setError(dialogErrorWords(err));
    }
  };

  return (
    <BuildView
      targets={targets}
      chosen={chosen}
      own={own}
      effective={effective}
      readFailed={readFailed}
      onRetryRead={() => {
        pressedRead.current = true;
        setRetryingRead(true);
        setReadTry((n) => n + 1);
      }}
      retryingRead={retryingRead}
      run={run}
      lines={build?.lines ?? []}
      remote={remote}
      pulling={pulling}
      progress={pulling ? sync : undefined}
      pullError={pullError}
      error={error}
      onPick={pick}
      held={held}
      onBuild={mayBuild ? () => void start() : undefined}
      onCancel={mayBuild ? () => void cancelBuild(projectId).catch(() => undefined) : undefined}
      onFetch={() => void pull()}
      onSetCommand={() => workspaceId && openBuildSettings(workspaceId)}
      onReveal={(path) => void invoke("reveal_path", { path })}
    />
  );
}

const STATE: Record<BuildRun["status"], ThreadState> = {
  running: "working",
  ok: "done",
  failed: "failed",
  cancelled: "stopped",
};

const TARGET_GROUP: Record<BuildTarget["kind"], string | undefined> = {
  project: undefined,
  checkout: "Other checkouts",
  branch: "Branches",
};

/** A refusal as a red line: a line, like every other red line here, ends with no full stop (R3, the refused build). */
export const redLine = (words: string): string => words.replace(/\.\s*$/, "");

/** The Build section drawn from its data: the tests and ui:preview render this without a host. */
export function BuildView({
  targets,
  chosen,
  own,
  effective,
  readFailed = false,
  onRetryRead,
  retryingRead = false,
  run,
  lines,
  remote,
  pulling,
  progress,
  pullError,
  error,
  onPick,
  onBuild,
  held = null,
  onCancel,
  onFetch,
  onSetCommand,
  onReveal,
}: {
  targets: BuildTarget[];
  /** the branch the next build runs on */
  chosen: string | null;
  /** the project's own branch */
  own: string | null;
  /** the command; undefined while it loads, null when none is set or detected */
  effective: EffectiveBuild | null | undefined;
  /** the command's read failed: one red line with Retry, never "No build command" */
  readFailed?: boolean;
  onRetryRead?: () => void;
  /** His Retry's read is out: the failed line stays, its Retry spinning. */
  retryingRead?: boolean;
  run: BuildRun | null;
  lines: string[];
  remote: RemoteStatus | null | undefined;
  pulling: boolean;
  progress: SyncProgress | undefined;
  pullError: string | null;
  error: string | null;
  onPick: (branch: string) => void;
  /** Absent for a key that may not build (D5): no Build, no Cancel. */
  onBuild?: () => void;
  /** The project's host away (D5): Build and Cancel are held, this their tooltip. */
  held?: string | null;
  onCancel?: () => void;
  onFetch: () => void;
  onSetCommand: () => void;
  onReveal: (path: string) => void;
}) {
  const running = run?.status === "running";
  const options: Choice<string>[] = targets.map((t) => ({ value: t.branch, label: t.branch, group: TARGET_GROUP[t.kind] }));
  if (chosen && !options.some((o) => o.value === chosen)) options.unshift({ value: chosen, label: chosen });
  // A target with no checkout of its own says so on hover; one with a checkout needs no tip (its path never shows).
  const where = !chosen || targets.some((t) => t.branch === chosen && t.cwd) ? null : `${chosen} builds in its own worktree`;

  // The provider holds the top row alone, never the log's scroller: the lazy
  // provider remounts what it wraps when the tooltips warm.
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-slot="build-section">
      <TooltipProvider>
        <div data-slot="section-top" className="flex h-9 shrink-0 items-center gap-2 px-3">
          {chosen ? (
            where ? (
              <Tooltip>
                <TooltipTrigger render={<span className="flex min-w-0 flex-1" />}>
                  <BranchSelect chosen={chosen} options={options} disabled={running || targets.length < 2} onPick={onPick} />
                </TooltipTrigger>
                <TooltipContent>{where}</TooltipContent>
              </Tooltip>
            ) : (
              <span className="flex min-w-0 flex-1">
                <BranchSelect chosen={chosen} options={options} disabled={running || targets.length < 2} onPick={onPick} />
              </span>
            )
          ) : (
            <span className="flex-1" />
          )}
          {!onBuild ? null : running ? (
            <HeldTip held={held}>
              <Button size="sm" variant="secondary" disabled={!!held} onClick={onCancel}>
                Cancel
              </Button>
            </HeldTip>
          ) : effective === null ? null : (
            <HeldTip held={held}>
              <Button size="sm" disabled={!effective || pulling || !!held} onClick={onBuild}>
                Build
              </Button>
            </HeldTip>
          )}
        </div>
      </TooltipProvider>
      {error ? <p data-build-refused className="shrink-0 px-3 pb-2 text-xs break-words text-destructive">{redLine(error)}</p> : null}
      <OriginLine remote={remote} pulling={pulling} progress={progress} error={pullError} disabled={running} onFetch={onFetch} />
      {effective === null && readFailed ? (
        <p role="alert" className="flex h-7 shrink-0 items-center gap-2 px-3 text-xs text-destructive" data-slot="build-read-failed">
          <span className="min-w-0 flex-1 truncate">Couldn't read the build command</span>
          {onRetryRead ? (
            <Button variant="ghost" size="xs" disabled={retryingRead} focusableWhenDisabled={retryingRead} className="aria-disabled:opacity-50" onClick={onRetryRead}>
              <BusyLabel busy={retryingRead} label="Retry" />
            </Button>
          ) : null}
        </p>
      ) : effective === null ? (
        <Empty className={cn("p-4", run && "flex-none")}>
          <EmptyHeader>
            <EmptyTitle className="text-[13px]">No build command</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="link" size="sm" onClick={onSetCommand}>
              Set one
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="shrink-0 px-1">
          <StatusRow run={run} own={own} chosen={chosen} effective={effective} />
        </div>
      )}
      {run || lines.length > 0 ? <Log lines={lines} runId={run?.id ?? null} /> : null}
      {run && run.outputs.length > 0 ? <Outputs outputs={run.outputs} onReveal={onReveal} /> : null}
    </div>
  );
}

function BranchSelect({ chosen, options, disabled, onPick }: { chosen: string; options: Choice<string>[]; disabled: boolean; onPick: (branch: string) => void }) {
  return <ChoiceSelect label="Build branch" size="sm" value={chosen} options={options} disabled={disabled} onChange={onPick} className="w-full min-w-0" />;
}

/** Where a command not set on the project came from, said on its hover alone (never a word after it). */
const COMMAND_ORIGIN: Partial<Record<EffectiveBuild["source"], string>> = { detected: "Found in this checkout", workspace: "From the workspace's Build settings" };

/** The run's state in the status vocabulary with its detail, the command under it. Before a run, the command alone.
 *  The detail is one comma run ("exit 1, 1m 2s"), and names the run's branch only when the select above does not. */
function StatusRow({ run, own, chosen, effective }: { run: BuildRun | null; own: string | null; chosen: string | null; effective: EffectiveBuild | undefined }) {
  const running = run?.status === "running";
  const now = useNow(running);
  const command = effective?.command ?? run?.command;
  const origin = effective ? COMMAND_ORIGIN[effective.source] : undefined;
  // The whole command on hover only while it is cut; where it came from, when not the project's.
  const { ref: commandRef, cut } = useTruncated(command ?? "");
  const tip = cut && origin ? `${origin}: ${command}` : cut ? command : origin;
  const commandText = <span ref={commandRef} className="min-w-0 truncate font-mono" data-build-command />;
  // While the command is read, its own line holds a sample command in the command's type.
  const commandLine = (
    <span className="flex min-w-0 items-baseline text-xs text-muted-foreground">
      <Region inline loading={!command} label="" className="min-w-0" bones={<span className="min-w-0 truncate font-mono">./gradlew shadowJar</span>}>
        {!command ? null : tip ? (
          <Tooltip>
            <TooltipTrigger render={commandText}>{command}</TooltipTrigger>
            <TooltipContent>{tip}</TooltipContent>
          </Tooltip>
        ) : (
          <span ref={commandRef} className="min-w-0 truncate font-mono" data-build-command>
            {command}
          </span>
        )}
      </Region>
    </span>
  );
  if (!run) {
    return (
      <Item size="xs" className="min-h-7 flex-nowrap py-0">
        <ItemContent className="min-w-0">{commandLine}</ItemContent>
      </Item>
    );
  }
  const took = duration((run.endedAt ?? (running && now > 0 ? now : Date.now())) - run.startedAt);
  const facts: string[] = [];
  if (run.status === "running" || run.status === "ok") facts.push(took);
  if (run.status === "failed") {
    if (run.exitCode !== undefined) facts.push(`exit ${run.exitCode}`);
    facts.push(took);
  }
  if (run.branch && run.branch !== own && run.branch !== chosen) facts.push(run.branch);
  return (
    <Item size="xs" className="min-h-7 flex-nowrap py-1" data-build-status={run.status}>
      <ItemContent className="min-w-0">
        <StatusMark
          state={STATE[run.status]}
          className="text-[13px]"
          detail={facts.length > 0 ? facts.join(", ") : undefined}
        />
        <span className="mt-0.5 block">{commandLine}</span>
      </ItemContent>
    </Item>
  );
}

/** Git's own line while fetching. The bar under it is the share done, so the line drops git's percent when the bar
 *  has one: "Receiving objects (812/1268)", never 64% in words over 64% drawn. */
export function fetchLine(progress: SyncProgress | undefined): string {
  if (!progress?.line) return "Fetching…";
  return progress.percent == null ? progress.line : progress.line.replace(/:?\s+\d{1,3}%(?=\s|$)/, "");
}

/** The chosen branch against origin, said only when origin has commits
 *  this checkout lacks; git's own progress while fetching. */
function OriginLine({
  remote,
  pulling,
  progress,
  error,
  disabled,
  onFetch,
}: {
  remote: RemoteStatus | null | undefined;
  pulling: boolean;
  progress: SyncProgress | undefined;
  error: string | null;
  disabled: boolean;
  onFetch: () => void;
}) {
  const behind = !!remote && remote.upstream && remote.behind > 0;
  const stale = !!remote && remote.stale === true;
  if (!behind && !stale && !pulling) {
    return error ? <p data-fetch-refused className="shrink-0 px-3 pb-2 text-xs break-words text-destructive">{redLine(error)}</p> : null;
  }
  const text = pulling ? fetchLine(progress) : behind ? `${remote!.behind} behind origin` : "Origin has new commits";
  return (
    <div className="shrink-0 px-3 pb-2" data-slot="build-origin">
      <div className="flex h-7 items-center gap-2">
        <span className={cn("min-w-0 flex-1 truncate text-xs tabular-nums", pulling ? "font-mono text-muted-foreground" : "text-foreground")}>
          {text}
        </span>
        <Button size="xs" variant="secondary" disabled={disabled || pulling} aria-busy={pulling || undefined} onClick={onFetch}>
          <BusyLabel busy={pulling} label="Fetch" />
        </Button>
      </div>
      {pulling && progress?.percent != null ? <Progress value={progress.percent} fill="muted" aria-label="Fetching" className="mt-1" /> : null}
      {error && !pulling ? <p data-fetch-refused className="mt-1 text-xs break-words text-destructive">{redLine(error)}</p> : null}
    </div>
  );
}

/** Follows the tail while the reader sits at the bottom; scrolling up parks it, scrolling back down re-arms it. */
function Log({ lines, runId }: { lines: string[]; runId: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onScroll = (): void => {
      stick.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 12;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines.length, runId]);

  return (
    <div
      ref={box}
      tabIndex={0}
      className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto focus-ring"
      data-slot="build-log"
    >
      <div className="px-3 py-2 font-mono text-xs leading-5 text-muted-foreground">
        {lines.map((line, i) => (
          <div key={i} className="break-words whitespace-pre-wrap">
            {line}
          </div>
        ))}
      </div>
    </div>
  );
}

const fmtSize = (n: number): string =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`;

function Outputs({ outputs, onReveal }: { outputs: BuildRun["outputs"]; onReveal: (path: string) => void }) {
  const hints = folderHints(outputs.map((o) => o.path));
  return (
    <div className="flex max-h-44 shrink-0 flex-col pt-2 pb-3" data-slot="build-outputs">
      <h3 className="flex h-6 shrink-0 items-center px-3 text-xs font-medium text-muted-foreground">
        Outputs
      </h3>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className="flex flex-col px-1">
          {outputs.map((o) => (
            <OutputRow key={o.abs} output={o} hint={hints.get(o.path)} onReveal={onReveal} />
          ))}
        </div>
      </div>
    </div>
  );
}

function OutputRow({ output, hint, onReveal }: { output: BuildRun["outputs"][number]; hint?: string; onReveal: (path: string) => void }) {
  const reveal = (): void => onReveal(output.abs);
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    reveal();
  };
  // The output's place in the checkout is the row's name and its tooltip (never its absolute path), not a folder after its name.
  return (
    <FileRefMenu target={output.abs}>
      <Tooltip>
        <TooltipTrigger
          render={
            <Item
              size="xs"
              role="button"
              tabIndex={0}
              aria-label={output.path}
              data-output={output.path}
              onClick={reveal}
              onKeyDown={onKeyDown}
              className="min-h-7 flex-nowrap py-0 hover:bg-foreground/5"
            />
          }
        >
          <ItemContent className="min-w-0">
            <FileName relative={output.path} muted={!output.fresh} hint={hint} />
          </ItemContent>
          <ItemActions>
            <span className="text-xs text-muted-foreground tabular-nums">{output.fresh ? fmtSize(output.size) : "Not rebuilt"}</span>
          </ItemActions>
        </TooltipTrigger>
        <TooltipContent>{output.path}</TooltipContent>
      </Tooltip>
    </FileRefMenu>
  );
}
