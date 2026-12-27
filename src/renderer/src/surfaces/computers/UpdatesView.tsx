import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { AgentAppId } from "@shared/agentApps";
import type { Caller, HostKind } from "@shared/computerKind";
import type { DoctorReport } from "@shared/contract";
import { planUpdate, type FleetItem, type FleetWants, type Hold, type PlanComputer, type WantView } from "@shared/fleetWant";
import type { HostState } from "@shared/hostState";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { Region } from "../../components/bones";
import { PageError } from "../../components/page";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../components/ui/table";
import { cn } from "../../lib/cn";
import { copyText } from "../../lib/clipboard";
import { LOCAL_ENVIRONMENT_ID, registry, useEnvironmentStatuses } from "../../lib/connection";
import { useHostRead } from "../../lib/connection/hostRead";
import { driftOf, useDeployMaster } from "../../lib/deployDrift";
import { clockTime } from "../../lib/duration";
import { hostWord, useHostStates } from "../../lib/hostState";
import { useInHisOrder } from "../../lib/hostFacts";
import { useComputerNames, useReadFailWords } from "../../lib/settings/computerName";
import { useDocumentVisible, useEveryWhileVisible } from "../../hooks/paneVisibility";
import { refusalWords } from "../../lib/settingsHome";
import { appCell, appColumns, appName, docketCell, heldWords, itemName, planComputer, wantedCell, type UpdateCell } from "../../lib/updatesView";
import { hostRequest } from "../settings/parts/hostRpc";
import { UpdateAllDialog } from "./UpdateAllDialog";

/**
 * The Computers place's Updates view (docs/DESIGN.md "Computers", "Updates"; plan-CX-KHTVYn5-u K3): one table, a row a
 * computer in his order with this one first, a column Docket and each agent app some computer has. A cell is the version
 * in tabular 12px, and the newer one after an arrow when one is out; "Not installed" where it is not; a manual install's
 * command behind a press with Copy; the spinner while its want is open, where it stands in its tip. Update all… is the
 * header's verb and a row's Update… its own, each through one dialog (UpdateAllDialog.tsx) that writes wants on the box.
 * A version that failed on one computer is held on the others, said on their rows with Try again. Each computer's
 * agent apps are read from it (doctor.get with their newest versions) while the view is on screen; Docket and threads
 * come from its facts; the wants from the box, again every 10 s.
 */

const WANTS_EVERY_MS = 10_000;
/** Under 48rem a row stacks: its name, then its cells two across, each with its column's name, as Sync does. */
const STACK = "@max-[48rem]/updates:hidden";
const STACKED_ROW = "@max-[48rem]/updates:grid @max-[48rem]/updates:grid-cols-2 @max-[48rem]/updates:gap-x-4 @max-[48rem]/updates:py-3";
const STACKED_CELL = "@max-[48rem]/updates:flex @max-[48rem]/updates:h-8 @max-[48rem]/updates:items-center @max-[48rem]/updates:px-0 @max-[48rem]/updates:py-0";
const APPS_EVERY_MS = 60_000;

type Rows = Partial<Record<string, DoctorReport>>;

/** One computer as the view draws it. */
export type UpdatesRowInput = Row;
type Row = {
  /** The window's id for it (its link), and the box's (its hello's), which the wants are kept by. */
  id: string;
  envId: string;
  name: string;
  kind: HostKind | "box";
  state: HostState;
  behind: number | null;
  master: string | null;
};

/** The caller this window's key is, as `mayAct` reads it: one of his own computers, else the giver's window. */
function useCaller(): { caller: Caller; ownEnv: string | null } {
  const statuses = useEnvironmentStatuses();
  const hello = statuses.get(registry.primaryEnvironmentId)?.lastHello ?? statuses.get(LOCAL_ENVIRONMENT_ID)?.lastHello;
  return { caller: hello?.caps?.includes("own") ? "own" : "giver", ownEnv: hello?.environmentId ?? null };
}

/** The computers in Overview's order (this one first, the rest in his order) and its names, with none of its reads:
 *  Overview's hook polls each computer's load every 5 s, which this view never shows. */
function useHosts(states: readonly HostState[]): { id: string; name: string }[] {
  const ordered = useInHisOrder(states);
  const nameOf = useComputerNames();
  return useMemo(() => {
    const named = ordered.map((s) => ({ id: s.id, ...nameOf(s.id) }));
    return [...named.filter((h) => h.own), ...named.filter((h) => !h.own)];
  }, [ordered, nameOf]);
}

function useRows(): Row[] {
  const states = useHostStates();
  const hosts = useHosts(states);
  const statuses = useEnvironmentStatuses();
  const master = useDeployMaster();
  const { caller } = useCaller();
  return useMemo(() => {
    const byId = new Map(states.map((s) => [s.id, s]));
    return hosts.flatMap((host): Row[] => {
      const state = byId.get(host.id);
      if (!state) return [];
      const hello = statuses.get(host.id)?.lastHello;
      const drift = driftOf(hello?.build, master);
      // The box and a worker are both brought to master; only the box is the box.
      const deploys = drift.kind === "box";
      const box = deploys && !hello?.build?.worker && !state.docket?.deploys;
      const kind: HostKind | "box" = box ? "box" : (state.kind ?? (state.own ? (caller === "own" ? "own" : "giver") : "given"));
      return [{ id: host.id, envId: hello?.environmentId ?? host.id, name: host.name, kind, state, behind: deploys ? drift.behind : null, master: deploys ? drift.masterVersion : null }];
    });
  }, [hosts, states, statuses, master, caller]);
}

/** Each computer's agent apps, read from it while the view is on screen and the window in view; a computer that does
 *  not answer has none. */
function useAppRows(ids: readonly string[], online: (id: string) => boolean): { rows: Record<string, Rows | undefined>; again: () => void } {
  const [rows, setRows] = useState<Record<string, Rows | undefined>>({});
  const [tick, setTick] = useState(0);
  const visible = useDocumentVisible();
  const key = ids.filter(online).join();
  useEffect(() => {
    if (!visible) return;
    let live = true;
    for (const id of key ? key.split(",") : []) {
      void hostRequest<Rows>(id, "doctor.get", { updates: true }).then(
        (r) => live && setRows((prev) => ({ ...prev, [id]: r })),
        () => {},
      );
    }
    const timer = window.setTimeout(() => setTick((n) => n + 1), APPS_EVERY_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [key, tick, visible]);
  return { rows, again: () => setTick((n) => n + 1) };
}

function useWants() {
  const link = registry.primary();
  const read = useHostRead<FleetWants>(link, () => link.request<FleetWants>("fleet.wants", {}), "fleet-wants");
  useEveryWhileVisible(() => void read.retry(), WANTS_EVERY_MS);
  return read;
}

export type UpdatesViewProps = {
  /** The place's header, with the view choice and the end's verb given here. */
  header: (end: ReactNode) => ReactNode;
};

export function UpdatesView({ header }: UpdatesViewProps) {
  const rows = useRows();
  const wants = useWants();
  const online = (id: string): boolean => rows.find((r) => r.id === id)?.state.link.is === "online";
  const apps = useAppRows(
    rows.map((r) => r.id),
    online,
  );
  const { caller } = useCaller();
  const [dialog, setDialog] = useState<{ only?: string; retry?: boolean } | null>(null);
  const readWords = useReadFailWords(LOCAL_ENVIRONMENT_ID);
  const holds = wants.value?.holds ?? [];
  const computers: PlanComputer[] = rows.map((r) => planComputer({ id: r.envId, name: r.name, kind: r.kind, state: r.state, behind: r.behind, master: r.master, rows: apps.rows[r.id] }));
  const anything = planUpdate(computers, { caller, when: "idle", holds }).targets.length > 0;
  const columns = appColumns(rows.map((r) => apps.rows[r.id]));
  const done = (answer: FleetWants): void => {
    wants.set(answer);
    apps.again();
  };
  const cancel = async (envId: string): Promise<void> => done(await registry.primary().request<FleetWants>("fleet.update.cancel", { environmentId: envId }));
  return (
    <div role="region" aria-label="Computers" data-computers-place="updates" className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground">
      {header(
        <Button variant="ghost" size="sm" disabled={!wants.value || !anything} onClick={() => setDialog({})}>
          Update all…
        </Button>,
      )}
      <div className="@container/updates flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable]">
        <div className="mx-auto w-full max-w-[960px] px-6 py-6 @max-[30rem]/updates:px-4">
          {wants.value === undefined && wants.error ? (
            <PageError action={<Button variant="ghost" size="sm" onClick={() => void wants.retry()}>Retry</Button>}>{readWords(wants.error)}</PageError>
          ) : (
            <Region loading={wants.value === undefined} label="Loading updates" bones={() => <UpdatesTable rows={SAMPLE} columns={[]} apps={{}} wants={{ wants: {}, holds: [] }} onUpdate={() => {}} onCancel={async () => {}} />}>
              {wants.value ? (
                <UpdatesTable
                  rows={rows}
                  columns={columns}
                  apps={apps.rows}
                  wants={wants.value}
                  onUpdate={(envId, retry) => setDialog({ only: envId, retry })}
                  onCancel={cancel}
                  updatable={(envId) => planUpdate(computers, { caller, when: "idle", holds, only: envId }).targets.length > 0}
                />
              ) : null}
            </Region>
          )}
        </div>
      </div>
      {dialog ? (
        <UpdateAllDialog
          computers={computers}
          caller={caller}
          // Try again plans the held version on that computer; the press lifts its hold everywhere.
          holds={dialog.retry ? [] : holds}
          {...(dialog.only ? { only: dialog.only } : {})}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      ) : null}
    </div>
  );
}

export function UpdatesTable({
  rows,
  columns,
  apps,
  wants,
  onUpdate,
  onCancel,
  updatable = () => false,
}: {
  rows: readonly Row[];
  columns: readonly AgentAppId[];
  apps: Record<string, Rows | undefined>;
  wants: FleetWants;
  onUpdate: (envId: string, retry: boolean) => void;
  onCancel: (envId: string) => Promise<void>;
  updatable?: (envId: string) => boolean;
}) {
  const nameOf = (envId: string): string => rows.find((r) => r.envId === envId)?.name ?? "another computer";
  return (
    <Table data-updates-table="" className="@max-[48rem]/updates:block [&_tbody]:@max-[48rem]/updates:block">
      <TableHeader className={STACK}>
        <TableRow>
          <TableHead>Computer</TableHead>
          <TableHead>Docket</TableHead>
          {columns.map((id) => (
            <TableHead key={id}>{appName(id)}</TableHead>
          ))}
          <TableHead>
            <span className="sr-only">Update</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <UpdatesRow
            key={row.id}
            row={row}
            columns={columns}
            apps={apps[row.id]}
            want={wants.wants[row.envId]}
            held={heldWords(heldOn(row, wants.holds, apps[row.id]), row.envId, nameOf)}
            updatable={updatable(row.envId)}
            onUpdate={onUpdate}
            onCancel={onCancel}
          />
        ))}
      </TableBody>
    </Table>
  );
}

/** The holds a row says: a release of Docket on a Mac or a PC (the box and a worker deploy master, never a release), and an app's
 *  version where that is the one it would take. */
function heldOn(row: Row, holds: readonly Hold[], apps: Rows | undefined): Hold[] {
  return holds.filter((h) => (h.item === "docket" ? row.kind !== "box" && !row.state.docket?.deploys : !apps || apps[h.item]?.update?.newest === h.version));
}

function UpdatesRow(props: {
  row: Row;
  columns: readonly AgentAppId[];
  apps: Rows | undefined;
  want: WantView | undefined;
  held: string | null;
  updatable: boolean;
  onUpdate: (envId: string, retry: boolean) => void;
  onCancel: (envId: string) => Promise<void>;
}) {
  const { row, columns, apps, want, held, updatable, onUpdate, onCancel } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = row.state.link.is === "online";
  const word = hostWord(row.id, clockTime);
  const box = row.kind === "box";
  const docket = wantedCell(docketCell(row.state, box || row.state.docket?.deploys ? { behind: row.behind, master: row.master } : null), "docket", want, online);
  const line = error ?? held ?? word;
  const cancel = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await onCancel(row.envId);
    } catch (err) {
      setError(refusalWords(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <TableRow data-updates-row={row.envId} className={STACKED_ROW}>
      <TableHead scope="row" className="h-10 text-[13px] font-medium text-foreground @max-[48rem]/updates:col-span-2 @max-[48rem]/updates:h-auto">
        <span className="block max-w-56 truncate">{row.name}</span>
        {line ? <span className={error ? "block text-xs font-normal whitespace-normal text-destructive" : "block text-xs font-normal whitespace-normal text-muted-foreground"}>{line}</span> : null}
      </TableHead>
      <VersionCell cell={docket} item="docket" />
      {columns.map((id) => (
        <VersionCell key={id} cell={wantedCell(online ? appCell(apps?.[id]) : { is: "unknown" }, id, want, online)} item={id} />
      ))}
      <TableCell className="text-end @max-[48rem]/updates:col-span-2 @max-[48rem]/updates:px-0 @max-[48rem]/updates:pt-1 @max-[48rem]/updates:text-start [&>button]:@max-[48rem]/updates:-ms-2.5">
        {want ? (
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void cancel()}>
            Cancel
          </Button>
        ) : held ? (
          <Button variant="ghost" size="sm" onClick={() => onUpdate(row.envId, true)}>
            Try again
          </Button>
        ) : (
          <Button variant="ghost" size="sm" disabled={!updatable} onClick={() => onUpdate(row.envId, false)}>
            Update…
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

/** A version, the newer one after an arrow in the foreground, all in tabular 12px. */
function Version({ version, newer }: { version: string | null; newer?: string }) {
  return (
    <span className="text-xs whitespace-nowrap tabular-nums">
      <span className="text-muted-foreground">{version ?? ""}</span>
      {newer ? <span className="text-foreground">{` → ${newer}`}</span> : null}
    </span>
  );
}

/** A cell's column name, drawn only while the row stacks. */
function Stacked({ item }: { item: FleetItem }) {
  return (
    <span aria-hidden className="hidden w-24 shrink-0 text-xs text-muted-foreground @max-[48rem]/updates:inline-block">
      {itemName(item)}
    </span>
  );
}

function VersionCell({ cell, item }: { cell: UpdateCell; item: FleetItem }) {
  const data = { "data-updates-cell": item, "data-state": cell.is, className: STACKED_CELL };
  if (cell.is === "unknown") return <TableCell {...data} className={cn(STACKED_CELL, STACK)} />;
  if (cell.is === "missing")
    return (
      <TableCell {...data}>
        <Stacked item={item} />
        <span className="text-xs text-muted-foreground">Not installed</span>
      </TableCell>
    );
  if (cell.is === "updating")
    return (
      <TableCell {...data}>
        <Stacked item={item} />
        <Tip label={cell.words}>
          <span tabIndex={0} aria-label={`${itemName(item)}: ${cell.words}`} className="inline-flex items-center gap-1.5">
            <Spinner className="size-3" />
            <Version version={cell.version} />
          </span>
        </Tip>
      </TableCell>
    );
  if (!cell.command) {
    return (
      <TableCell {...data}>
        <Stacked item={item} />
        <Version version={cell.version} newer={cell.newer} />
      </TableCell>
    );
  }
  // An install Docket does not own: its command, to run there, behind a press with Copy.
  const words = cell.why ?? `${itemName(item)} is updated by hand there`;
  const rows: MenuRow[] = [
    { kind: "note", id: "why", content: words },
    { kind: "note", id: "command", content: <code className="font-mono text-xs break-all">{cell.command}</code> },
    { kind: "item", id: "copy", label: "Copy command" },
  ];
  return (
    <TableCell {...data}>
      <Stacked item={item} />
      <RowsMenu
        label={words}
        rows={rows}
        onPick={(id) => void (id === "copy" && copyText(cell.command!))}
        tip={{ label: words }}
        trigger={
          <Button variant="ghost" size="sm" aria-label={`${itemName(item)} ${cell.version}, ${words}`} className="-ms-2.5 h-7 px-2.5">
            <Version version={cell.version} newer={cell.newer} />
          </Button>
        }
      />
    </TableCell>
  );
}

const SAMPLE: Row[] = ["A computer", "Another computer", "A third"].map((name, i) => ({
  id: `sample-${i}`,
  envId: `sample-${i}`,
  name,
  kind: "own",
  behind: null,
  master: null,
  state: { id: `sample-${i}`, name, own: false, link: { is: "online" }, docket: { at: 0, version: "1.0.500", sha: "" } },
}));
