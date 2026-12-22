import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { Spinner } from "../../components/ui/spinner";
import { loadToast } from "../../components/ui/toaster";
import { ToggleGroup, ToggleGroupItem } from "../../components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { ACCESS_ICONS, accessTriggerClass } from "../../chrome/AccessPicker";
import { ROW_CONTROL } from "../../chrome/composerRow";
import { Check, ChevronDown, ChevronRight, SlidersHorizontal } from "../../chrome/icons";
import { ModelPicker } from "../../chrome/ModelPicker";
import { ROW_SELECT_TRIGGER } from "../../chrome/ModelSettings";
import { SectorDot } from "../../chrome/WorkspaceGlyph";
import { cn } from "../../lib/cn";
import { registry } from "../../lib/connection";
import type { DraftPlace } from "../../lib/projectDrafts";
import { PICKER_RUNTIME_MODES, shownRuntimeMode, type HarnessId, type RuntimeMode } from "../../lib/session";
import { sessionStore } from "../../lib/tcserver/store";
import type { ThreadType, WorkspaceMeta } from "../../lib/tcserver/types";
import { useWorkspaceCatalog } from "../../lib/tcserver/workspaces";
import { workErrorWords } from "../../lib/workErrorWords";
import { useLifeosProjects } from "../../lib/workSwitch";
import { draftTypeChunk, threadTuneChunk } from "../../surfaces/chunks";
import { THREAD_LABELS, TUNABLE, WORK_THREAD_TYPES } from "../../surfaces/threads/threadTypes";
import { WORK_PROVIDERS } from "@shared/work/providers";
import { openLifeosProject } from "../shell/actions";
import { useColumnProjects } from "../shell/columnProjects";
import { openWorkspaceSettings } from "../../lib/settings";
import { readAuto, useAutoApprove, useAutoRead } from "../outbox/store";
import { WORK_ACCESS_AUTO, WORK_ACCESS_HOLD, workAccessHint, workAccessLabel } from "./access";
import { filingOf, jobLabel, placeOf, type FilingProject } from "./filing";
import { layoutWords } from "../../lib/layoutWords";

/**
 * The row under a Work thread's or Work draft's box (docs/DESIGN.md "A Work draft"), in the code row's place and
 * size: 24px, 4px under the box, its edges the box row's. A draft's filing control at the left (job › project ▾);
 * at the right a thread's context meter, the model among Work's providers (the code row's own picker, ⌘. its key),
 * then one settings glyph whose popover holds Chat or Research (a draft) and access in Work's words. A thread whose
 * job approves everything automatically says so at the left, a press from that setting. No type picker, no Master
 * thread, no name field. With `everyType` the composer draws the code draft row under this one (type, options, name),
 * and this row ends in Access itself, in Work's words, with no glyph and no popover.
 */
export type WorkComposerRowProps = {
  sessionId?: string;
  /** Unsent, and the place does not decide where it files (the Files dock does): the filing control shows. */
  draft: boolean;
  harness: HarnessId;
  model: string;
  modelSettings: Record<string, string>;
  runtimeMode: RuntimeMode;
  environmentId: string;
  hotkeys: boolean;
  threadType?: ThreadType | null;
  onThreadTypeChange?: (type: ThreadType) => void;
  /** Where the draft row under this one holds the type and its options (lib/workspacePolicy.ts `everyType`): Access is
   *  this row's last control, as in a repo draft's row, and there is no settings glyph. */
  everyType?: boolean;
  onModelChange: (harness: HarnessId, model: string) => void;
  onModelSettingsChange: (settings: Record<string, string>) => void;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
  /** Files the unsent draft elsewhere; absent where nothing can move it. */
  onFile?: (to: DraftPlace) => void;
  /** Runs before a move: the composer writes what the field holds now into the draft's record. */
  beforeFile?: () => void;
  /** The composer's field: a filing pick hands the caret back to it. */
  fieldOf: () => HTMLElement | null;
  /** Told true while a pick waits on its project's mirror, false once the move lands or fails: Send waits for it. */
  onFiling?: (busy: boolean) => void;
  /** A thread's context meter (the composer's ContextMeter); none on a draft. */
  meter?: ReactNode;
};

export function WorkComposerRow(props: WorkComposerRowProps) {
  const { sessionId, draft, onFile } = props;
  const job = useSyncExternalStore(sessionStore.subscribe, () => (sessionId ? (sessionStore.get(sessionId)?.workspaceId ?? "") : ""));
  const auto = useJobAuto(props.environmentId, job);
  return (
    <div data-composer-bar data-work-row className="@container/composer-bar mt-1 flex h-6 min-w-0 items-center gap-1 px-1.5">
      {draft && sessionId && onFile ? <FilingControl sessionId={sessionId} onFile={onFile} beforeFile={props.beforeFile} fieldOf={props.fieldOf} onFiling={props.onFiling} /> : null}
      {!draft && auto ? (
        <Button variant="ghost" size="xs" data-work-auto onClick={() => openWorkspaceSettings(job, "job.auto")} className={cn("min-w-0 shrink px-2", ROW_CONTROL)}>
          <span className="truncate">Approving automatically</span>
        </Button>
      ) : null}
      <div className="ms-auto flex shrink-0 items-center gap-1">
        {props.meter}
        <ModelPicker
          quiet
          harness={props.harness}
          model={props.model}
          environmentId={props.environmentId}
          hotkeys={props.hotkeys}
          providers={WORK_PROVIDERS as readonly HarnessId[]}
          onChange={props.onModelChange}
          onClose={() => props.fieldOf()?.focus()}
          settings={{ values: props.modelSettings, onChange: props.onModelSettingsChange }}
        />
        {props.everyType ? (
          props.harness === "fx" ? null : <WorkAccess runtimeMode={props.runtimeMode} auto={auto} onRuntimeModeChange={props.onRuntimeModeChange} bar />
        ) : (
          <WorkSettings {...props} auto={auto} />
        )}
      </div>
    </div>
  );
}

/** Whether the thread's job approves everything automatically (outbox/AutoRow.tsx), read once per host, kept by its push. */
function useJobAuto(environmentId: string, workspaceId: string): boolean {
  const read = useAutoRead(environmentId);
  useEffect(() => {
    if (workspaceId && read === null) void readAuto(environmentId);
  }, [environmentId, workspaceId, read]);
  return useAutoApprove(environmentId, workspaceId) && !!workspaceId;
}

const hostName = (environmentId: string): string => registry.environments().find((e) => e.id === environmentId)?.name ?? environmentId;

/** A mirror that did not open, in plain words; the draft still files where the control shows. */
const sayNotOpened = (name: string, error: unknown, host: string): void =>
  void loadToast().then((toast) => toast.error(`Couldn't file it under ${name}`, { description: workErrorWords(error, { host, write: true }) || undefined }));

const draftWhere = (id: string) => {
  const s = sessionStore.get(id);
  return `${s?.workspaceId ?? ""}\n${s?.projectId ?? ""}`;
};

function FilingControl({
  sessionId,
  onFile,
  beforeFile,
  fieldOf,
  onFiling,
}: {
  sessionId: string;
  onFile: (to: DraftPlace) => void;
  beforeFile?: () => void;
  fieldOf: () => HTMLElement | null;
  onFiling?: (busy: boolean) => void;
}) {
  // One string of the two ids, so a push that moves anything else renders nothing here.
  const where = useSyncExternalStore(sessionStore.subscribe, () => draftWhere(sessionId));
  const [workspaceId, projectId] = where.split("\n");
  const { workspaces, projects: catalog } = useWorkspaceCatalog();
  const jobRow = workspaces.find((w) => w.id === workspaceId && w.kind === "work");
  const lifeos = useLifeosProjects(jobRow?.sector ? jobRow.id : null);
  // The targets the column sorts by, where its head keeps them; the menu lists the projects in the column's order.
  const targets = useColumnProjects(jobRow?.id ?? "");
  const filing = filingOf({ workspaceId: workspaceId || null, projectId: projectId || null }, workspaces, catalog, lifeos, targets);
  const { job, project } = filing;
  // A LifeOS project with no mirror yet is made at the pick (`work.project.open`, as the column does): its name shows,
  // with a spinner after the control, until the mirror lands; Send waits until the move lands or fails.
  const [opening, setOpening] = useState<string | null>(null);
  useEffect(() => {
    if (!opening || !onFiling) return;
    onFiling(true);
    return () => onFiling(false);
  }, [opening, onFiling]);

  // A filing picked hands the caret to the field (a Work draft goes on being written); Escape gives the button its focus back.
  const picked = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const file = (to: DraftPlace) => {
    picked.current = true;
    beforeFile?.();
    onFile(to);
  };
  const pickProject = (p: FilingProject | null) => {
    if (!job) return;
    picked.current = true;
    if (!p) return file(placeOf(job, null));
    if (!p.card || !p.lifeosProjectId) return file(placeOf(job, p.id));
    setOpening(p.name);
    void openLifeosProject(job, p.lifeosProjectId, p.name)
      .then(
        (mirror) => file(placeOf(job, mirror.id)),
        (error) => sayNotOpened(p.name, error, hostName(job.environmentId)),
      )
      .finally(() => setOpening(null));
  };

  const label = job ? jobLabel(job, workspaces, hostName) : layoutWords().chats;
  const shownProject = opening ?? project?.name ?? null;
  return (
    <DropdownMenu onOpenChange={(open) => void (open && (picked.current = false))}>
      <DropdownMenuTrigger
        render={
          <Button
            ref={trigger}
            variant="ghost"
            size="xs"
            data-filing
            aria-label={`Files in ${label}${shownProject ? `, ${shownProject}` : ""}`}
            disabled={!!opening}
            className={cn("min-w-0 shrink gap-0 px-2 disabled:opacity-100", ROW_CONTROL)}
          />
        }
      >
        {job ? <SectorDot sector={job.sector} className="size-3.5" /> : null}
        <span className={cn("min-w-0 truncate", job && "ms-1")}>{label}</span>
        {shownProject ? (
          <>
            <ChevronRight aria-hidden className="mx-1 size-3 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate">{shownProject}</span>
          </>
        ) : null}
        <ChevronDown aria-hidden className="ms-2 size-3 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      {opening ? <Spinner role="status" aria-label={`Opening ${opening}`} className="size-3 text-muted-foreground" /> : null}
      <DropdownMenuContent side="top" align="start" finalFocus={() => (picked.current ? fieldOf() : trigger.current)} className="w-60" aria-label="Where it files">
        {job ? (
          <>
            <DropdownMenuGroup>
              <DropdownMenuLabel className="truncate">{label}</DropdownMenuLabel>
              {filing.projects.map((p) => (
                <FilingItem key={p.id} checked={p.id === project?.id} onClick={() => pickProject(p)}>
                  {p.name}
                </FilingItem>
              ))}
              <FilingItem checked={!project} onClick={() => pickProject(null)}>
                No project
              </FilingItem>
            </DropdownMenuGroup>
            {filing.others.length ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>Another job</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-56" aria-label="Another job">
                    <JobItems jobs={filing.others} all={workspaces} onPick={(w) => file(placeOf(w, null))} />
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </>
            ) : null}
          </>
        ) : (
          <DropdownMenuGroup>
            <DropdownMenuLabel>File in a job</DropdownMenuLabel>
            <JobItems jobs={filing.others} all={workspaces} onPick={(w) => file(placeOf(w, null))} />
          </DropdownMenuGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function FilingItem({ checked, onClick, children }: { checked: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <DropdownMenuItem data-checked={checked || undefined} onClick={onClick}>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {checked ? <Check aria-hidden className="ms-auto size-3.5" /> : null}
    </DropdownMenuItem>
  );
}

function JobItems({ jobs, all, onPick }: { jobs: readonly WorkspaceMeta[]; all: readonly WorkspaceMeta[]; onPick: (job: WorkspaceMeta) => void }) {
  return jobs.map((w) => (
    <DropdownMenuItem key={w.id} onClick={() => onPick(w)}>
      <SectorDot sector={w.sector} className="-ms-0.5 size-3.5" />
      <span className="min-w-0 flex-1 truncate">{jobLabel(w, all, hostName)}</span>
    </DropdownMenuItem>
  ));
}

const DraftTune = draftTypeChunk.surface("DraftTune");

function WorkSettings({
  sessionId,
  draft,
  harness,
  runtimeMode,
  threadType,
  onThreadTypeChange,
  onRuntimeModeChange,
  auto,
}: WorkComposerRowProps & { auto: boolean }) {
  const typed = draft && !!threadType && !!onThreadTypeChange && WORK_THREAD_TYPES.includes(threadType);
  const accessed = harness !== "fx";
  // A research draft's per-run options, as a code draft's: the dialog sits outside the popover, which closes as it opens.
  const tunable = typed && !!sessionId && TUNABLE.has(threadType);
  const tuned = useSyncExternalStore(sessionStore.subscribe, () => !!(tunable && sessionId && sessionStore.get(sessionId)?.threadRules));
  const [tuning, setTuning] = useState(false);
  const [open, setOpen] = useState(false);
  // The model lives in the row; with neither a type to pick nor access to set, there is nothing to open.
  if (!typed && !accessed) return null;

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <Tooltip>
          <TooltipTrigger
            render={
              <PopoverTrigger
                render={<Button variant="ghost" size="icon-xs" aria-label="Thread settings" data-work-settings-trigger className={cn("size-6 shrink-0", ROW_CONTROL)} />}
              />
            }
          >
            <SlidersHorizontal className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent>Thread settings</TooltipContent>
        </Tooltip>
        <PopoverContent side="top" align="end" data-work-settings aria-label="Thread settings" className="w-72 gap-0 p-1">
          {typed ? (
            <ToggleGroup
              spacing={0}
              size="sm"
              aria-label="Thread type"
              value={[threadType]}
              onValueChange={(next: unknown[]) => {
                const type = next[0] as ThreadType | undefined;
                if (type && type !== threadType) onThreadTypeChange?.(type);
              }}
              className={cn("w-full", (accessed || tunable) && "mb-1")}
            >
              {WORK_THREAD_TYPES.map((type) => (
                <ToggleGroupItem key={type} value={type} className="flex-1">
                  {THREAD_LABELS[type]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          ) : null}
          {tunable ? (
            <SettingRow label="Options">
              <Button
                variant="ghost"
                size="sm"
                data-draft-options
                className={cn(ROW_SELECT_TRIGGER, "font-normal")}
                onPointerEnter={() => {
                  draftTypeChunk.preload();
                  threadTuneChunk.preload();
                }}
                onClick={() => {
                  setOpen(false);
                  setTuning(true);
                }}
              >
                {tuned ? "Custom" : "Default"}
                <ChevronRight />
              </Button>
            </SettingRow>
          ) : null}
          {accessed ? (
            <SettingRow label="Access">
              <WorkAccess runtimeMode={runtimeMode} auto={auto} onRuntimeModeChange={onRuntimeModeChange} />
            </SettingRow>
          ) : null}
        </PopoverContent>
      </Popover>
      {tuning && sessionId && threadType ? <DraftTune sessionId={sessionId} threadType={threadType} onClose={() => setTuning(false)} /> : null}
    </>
  );
}

/**
 * Access in Work's words: the code picker's three modes, each with what a Work thread does on its own, and the hold
 * said once under them. In the settings popover it is a row's select; with `bar` it is the row's own last control, the
 * code row's quiet trigger (the mode's glyph and, while the row has room, its words).
 */
function WorkAccess({ runtimeMode, auto, onRuntimeModeChange, bar = false }: Pick<WorkComposerRowProps, "runtimeMode" | "onRuntimeModeChange"> & { auto: boolean; bar?: boolean }) {
  const access = shownRuntimeMode(runtimeMode);
  const Icon = ACCESS_ICONS[access];
  const name = `Access: ${workAccessLabel(access)}`;
  return (
    <Select
      items={PICKER_RUNTIME_MODES.map((mode) => ({ value: mode, label: workAccessLabel(mode) }))}
      value={access}
      onValueChange={(next) => {
        if (next !== null && next !== access) onRuntimeModeChange(next as RuntimeMode);
      }}
    >
      {bar ? (
        <Tooltip>
          <TooltipTrigger render={<SelectTrigger size="sm" aria-label={name} data-work-access className={accessTriggerClass(true)} />}>
            <SelectValue>
              <Icon className="size-3.5" />
              {/* Work's row also names where the draft files: under 26rem the mode's words go before that name does. */}
              <span className="@max-[26rem]/composer-bar:hidden">{workAccessLabel(access)}</span>
            </SelectValue>
          </TooltipTrigger>
          <TooltipContent>{name}</TooltipContent>
        </Tooltip>
      ) : (
        <SelectTrigger size="sm" aria-label={name} className={ROW_SELECT_TRIGGER}>
          <SelectValue>{workAccessLabel(access)}</SelectValue>
        </SelectTrigger>
      )}
      <SelectContent side="top" align="end" alignItemWithTrigger={false} data-access-picker className="w-72 p-1">
        {PICKER_RUNTIME_MODES.map((mode) => (
          <SelectItem key={mode} value={mode} label={workAccessLabel(mode)} className="items-start py-1.5">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span>{workAccessLabel(mode)}</span>
              <span className="whitespace-normal text-xs text-muted-foreground">{workAccessHint(mode)}</span>
            </span>
          </SelectItem>
        ))}
        <p data-access-hold className="px-2 pt-2 pb-1.5 text-xs text-muted-foreground">
          {auto ? WORK_ACCESS_AUTO : WORK_ACCESS_HOLD}
        </p>
      </SelectContent>
    </Select>
  );
}

/** One of the popover's rows, as the model menu's foot draws them (ModelSettings `SettingRow`). */
function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex h-8 items-center gap-2 ps-3 pe-1">
      <span className="text-[13px] text-muted-foreground">{label}</span>
      <span className="ms-auto flex min-w-0 items-center">{children}</span>
    </div>
  );
}
