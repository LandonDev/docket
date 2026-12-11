import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { HarnessSyncStatus } from "@server/shared/contract-harness";
import type { MemorySyncStatus } from "@server/shared/contract-memory";
import type { ComputerKind, HostKind, HostKinds } from "@shared/computerKind";
import { policyValueWords, type PolicyComputer, type SyncPolicyValue } from "@shared/syncPolicy";
import type { SyncAnswer, SyncComputer } from "@shared/syncStatus";
import { Minus } from "../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { confirmAction } from "../../chrome/ConfirmDialog";
import { Modal, ModalBody } from "../../chrome/Modal";
import { Region } from "../../components/bones";
import { PageError, PageRow, PageSection } from "../../components/page";
import { BusyLabel, Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { StatusMark } from "../../components/ui/status";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../components/ui/table";
import { LOCAL_ENVIRONMENT_ID, registry, useEnvironmentStatuses } from "../../lib/connection";
import type { Link } from "../../lib/connection/link";
import { useHostRead } from "../../lib/connection/hostRead";
import { cn } from "../../lib/cn";
import { revealPath } from "../../lib/fs";
import { useComputerNames, useReadFailWords } from "../../lib/settings/computerName";
import { refusalWords } from "../../lib/settingsHome";
import { FIND_PAST, SYNC_COLUMNS, cellChoice, cellMark, cellWords, findComputers, maySyncNow, syncCell, syncRowWords, type SyncCell, type SyncColumn } from "../../lib/syncView";
import { shell } from "../../stores/shell";
import { useEveryWhileVisible } from "../../hooks/paneVisibility";
import { ago } from "../harnessLine";
import { CheckoutsDialog } from "../settings/computers/CheckoutsDialog";
import { SettingRow } from "../settings/parts/SettingRow";

/**
 * The Computers place's Sync view (docs/DESIGN.md "Computers", "Sync"; plan-CX-KHTVYn5-u L3): one flat table, a row a
 * computer in his order, a column a kind of state, a cell one 14px glyph and no word (lib/syncView.ts). A press on a
 * cell opens its menu: its words, Sync now, the choice its kind of computer may have, and what waits for him there (the
 * giver's held agent settings, memory's conflict copies, the pick of checkouts). A row's Sync now is at its end; Sync
 * all is the header's verb. The box is the home and has no row. It reads the box's `sync.status` and `sync.policy.get`
 * through this computer's server, again every 10 s while shown in a window in view and at 5 s and 15 s after a Sync now, since the others
 * report through their facts.
 */

/** After a Sync now, the box's answer is read again at these times. */
const AFTER_SYNC_MS = [5_000, 15_000];
const EVERY_MS = 10_000;

type Reads = {
  answer: SyncAnswer;
  policies: PolicyComputer[];
};

/** This window's computer as the box knows it (its hello's id), and every computer's kind as any link says it. */
function useWho(): { ownId: string | null; kinds: HostKinds } {
  const statuses = useEnvironmentStatuses();
  return useMemo(() => {
    const kinds: HostKinds = {};
    for (const status of statuses.values()) Object.assign(kinds, status.lastHello?.kinds ?? {});
    return { ownId: statuses.get(LOCAL_ENVIRONMENT_ID)?.lastHello?.environmentId ?? statuses.get(registry.primaryEnvironmentId)?.lastHello?.environmentId ?? null, kinds };
  }, [statuses]);
}

/** The link that reaches a computer the box names: this window's own server for its own computer, else the registry's
 *  link listed under that id or saying it in its hello. */
function linkTo(environmentId: string, ownId: string | null): Link | undefined {
  if (environmentId === ownId) return registry.primary();
  if (registry.link(environmentId)) return registry.link(environmentId);
  const slot = registry.environments().find((e) => registry.statusOf(e.id).lastHello?.environmentId === environmentId);
  return slot ? registry.link(slot.id) : undefined;
}

function useSyncReads() {
  const link = registry.primary();
  const read = useHostRead<Reads>(
    link,
    async () => {
      const [answer, policy] = await Promise.all([
        link.request<SyncAnswer>("sync.status", {}),
        link.request<{ computers: PolicyComputer[] }>("sync.policy.get", {}).catch(() => ({ computers: [] })),
      ]);
      return { answer, policies: policy.computers };
    },
    "sync-view",
  );
  const { retry } = read;
  const timers = useRef<number[]>([]);
  useEveryWhileVisible(() => void retry(), EVERY_MS);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  /** A Sync now's answer is put in place, then read again as the others report. */
  const synced = (answer: SyncAnswer): void => {
    if (read.value) read.set({ ...read.value, answer });
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = AFTER_SYNC_MS.map((ms) => window.setTimeout(() => void retry(), ms));
  };
  return { read, synced };
}

/** The giver's held agent settings: files another computer changed, waiting for his Take. Read of this window's own
 *  server; a server that keeps none, or cannot say, holds none. */
function useHeld() {
  const link = registry.primary();
  const read = useHostRead<HarnessSyncStatus | null>(link, () => link.request<HarnessSyncStatus>("harness.status", {}).catch(() => null), "sync-held");
  const status = read.value ?? null;
  const files = status?.environments.reduce((n, e) => n + (e.held?.files ?? 0), 0) ?? 0;
  const from = [...new Set(status?.environments.flatMap((e) => e.held?.from ?? []) ?? [])];
  return { files, from: from.join(", "), set: read.set };
}

export type SyncViewProps = {
  /** The place's header, with the view choice and the end's verb given here. */
  header: (end: ReactNode) => ReactNode;
};

export function SyncView({ header }: SyncViewProps) {
  const { read, synced } = useSyncReads();
  const [all, setAll] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const syncAll = async (): Promise<void> => {
    setAll({ busy: true, error: null });
    try {
      synced(await registry.primary().request<SyncAnswer>("sync.now", {}));
      setAll({ busy: false, error: null });
    } catch (err) {
      setAll({ busy: false, error: refusalWords(err) });
    }
  };
  const readWords = useReadFailWords(LOCAL_ENVIRONMENT_ID);
  return (
    <div role="region" aria-label="Computers" data-computers-place="sync" className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground">
      {header(
        <Button variant="ghost" size="sm" disabled={all.busy || !read.value} onClick={() => void syncAll()}>
          <BusyLabel busy={all.busy} label="Sync all" />
        </Button>,
      )}
      <div className="@container/sync flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable]">
        <div className="mx-auto w-full max-w-[960px] px-6 py-6 @max-[30rem]/sync:px-4">
          {all.error ? <PageError>{all.error}</PageError> : null}
          {read.value === undefined && read.error ? (
            <PageError action={<RetryButton retry={read.retry} />}>{readWords(read.error)}</PageError>
          ) : (
            <Region loading={read.value === undefined} label="Loading sync" bones={() => <SyncTable computers={SAMPLE.computers} policies={[]} onSynced={() => {}} />}>
              {read.value ? <SyncBody reads={read.value} onSynced={synced} /> : null}
            </Region>
          )}
        </div>
      </div>
    </div>
  );
}

function RetryButton({ retry }: { retry: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void retry().finally(() => setBusy(false));
      }}
    >
      <BusyLabel busy={busy} label="Retry" />
    </Button>
  );
}

/** The box is the home of what syncs: the computers it keeps in step, its own row left out. */
const syncedComputers = (answer: SyncAnswer): SyncComputer[] => answer.computers.filter((c) => !c.own);

function SyncBody({ reads, onSynced }: { reads: Reads; onSynced: (answer: SyncAnswer) => void }) {
  const [query, setQuery] = useState("");
  const names = useComputerNames();
  const computers = syncedComputers(reads.answer);
  const named = computers.map((c) => ({ ...c, name: names(c.environmentId, c.name).name }));
  const shown = computers.length > FIND_PAST ? findComputers(named, query) : named;
  return (
    <>
      {computers.length > FIND_PAST ? (
        <Input aria-label="Find a computer" placeholder="Find a computer" value={query} onChange={(e) => setQuery(e.target.value)} className="mb-4 max-w-64" />
      ) : null}
      <SyncTable computers={shown} policies={reads.policies} onSynced={onSynced} />
    </>
  );
}

/** Under 48rem a row stacks: its name, then each cell with its column's name, as Accounts does. */
const STACK = "@max-[48rem]/sync:hidden";
const STACKED_ROW = "@max-[48rem]/sync:grid @max-[48rem]/sync:grid-cols-2 @max-[48rem]/sync:gap-x-4 @max-[48rem]/sync:py-3";
/** Stacked, a cell loses its column's padding and its ghost button hangs past the name's edge, so glyphs and verbs
 *  stand on that edge. */
const STACKED_CELL = "@max-[48rem]/sync:px-0";

export function SyncTable({ computers, policies, onSynced }: { computers: readonly SyncComputer[]; policies: readonly PolicyComputer[]; onSynced: (answer: SyncAnswer) => void }) {
  const who = useWho();
  const held = useHeld();
  return (
    <Table data-sync-table="" className="@max-[48rem]/sync:block [&_tbody]:@max-[48rem]/sync:block">
      <TableHeader className={STACK}>
        <TableRow>
          <TableHead>Computer</TableHead>
          {SYNC_COLUMNS.map((column) => (
            <TableHead key={column.id} className="w-[1%] text-center">
              {column.label}
            </TableHead>
          ))}
          <TableHead>
            <span className="sr-only">Sync now</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {computers.map((computer) => (
          <SyncRow
            key={computer.environmentId}
            computer={computer}
            policy={policies.find((p) => p.environmentId === computer.environmentId)}
            who={who}
            held={computer.environmentId === who.ownId && held.files > 0 ? held : null}
            onSynced={onSynced}
          />
        ))}
      </TableBody>
    </Table>
  );
}

type Who = ReturnType<typeof useWho>;
type Held = ReturnType<typeof useHeld>;

function SyncRow({ computer, policy, who, held, onSynced }: { computer: SyncComputer; policy?: PolicyComputer; who: Who; held: Held | null; onSynced: (answer: SyncAnswer) => void }) {
  const names = useComputerNames();
  const name = names(computer.environmentId, computer.name).name;
  const me = who.ownId ? (who.kinds[who.ownId]?.kind ?? null) : null;
  const kind = policy?.kind ?? (() => {
    const said = who.kinds[computer.environmentId]?.kind;
    return said && said !== "admin" ? said : null;
  })();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = computer.records.some((r) => r.state === "syncing");
  const nothing = computer.records.every((r) => r.state === "off");
  const syncNow = async (kindOf?: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      onSynced(await registry.primary().request<SyncAnswer>("sync.now", { host: computer.environmentId, ...(kindOf ? { kind: kindOf } : {}) }));
    } catch (err) {
      setError(refusalWords(err));
    } finally {
      setBusy(false);
    }
  };
  const may = maySyncNow(me, kind) && computer.link === "up";
  return (
    <TableRow data-sync-row={computer.environmentId} className={STACKED_ROW}>
      <TableHead scope="row" className="h-10 text-[13px] font-medium text-foreground @max-[48rem]/sync:col-span-2 @max-[48rem]/sync:h-8">
        <span className="block max-w-56 truncate">{name}</span>
        {error ? <span className="block text-xs font-normal whitespace-normal text-destructive">{error}</span> : null}
      </TableHead>
      {SYNC_COLUMNS.map((column) => (
        <SyncCellButton
          key={column.id}
          column={column}
          computer={computer}
          name={name}
          policy={policy}
          kind={kind}
          me={me}
          who={who}
          held={column.id === "harness" ? held : null}
          maySync={may}
          onSyncNow={(k) => void syncNow(k)}
          onError={setError}
        />
      ))}
      <TableCell className={cn("text-end @max-[48rem]/sync:col-span-2 @max-[48rem]/sync:h-auto @max-[48rem]/sync:pt-2 @max-[48rem]/sync:text-start", STACKED_CELL)}>
        <Button variant="ghost" size="sm" className="@max-[48rem]/sync:-ms-2.5" disabled={nothing || !may || running || busy} onClick={() => void syncNow()}>
          <BusyLabel busy={busy || running} label="Sync now" />
        </Button>
      </TableCell>
    </TableRow>
  );
}

/** A cell's glyph: the status vocabulary's, the dash for off, nothing where nothing has reported. */
function CellGlyph({ cell, held }: { cell: SyncCell; held: boolean }) {
  const mark = cellMark(cell.state, held);
  if (mark === "off") return <Minus aria-hidden className="size-3.5 text-muted-foreground" />;
  if (mark === null) return <span aria-hidden className="size-3.5" />;
  return <StatusMark aria-hidden state={mark} word={false} still className="size-3.5 justify-center" />;
}

function SyncCellButton(props: {
  column: SyncColumn;
  computer: SyncComputer;
  name: string;
  policy?: PolicyComputer;
  kind: ComputerKind | null;
  me: HostKind | null;
  who: Who;
  held: Held | null;
  maySync: boolean;
  onSyncNow: (kind: string) => void;
  onError: (error: string | null) => void;
}) {
  const { column, computer, name, policy, kind, me, who, held, maySync, onSyncNow, onError } = props;
  const [dialog, setDialog] = useState<"conflicts" | "checkouts" | null>(null);
  const [busy, setBusy] = useState(false);
  const value = column.policy && policy ? policy.row[column.policy] : undefined;
  const cell = syncCell(column, computer, kind, value);
  if (!cell.applies) return <TableCell className={cn("text-center", STACK)} data-sync-cell={column.id} data-state="" />;
  const heldNow = held && held.files > 0 ? { files: held.files, from: held.from } : null;
  const words = cellWords(column, cell, (at) => ago(at), heldNow);
  const choice = cellChoice(column, cell, policy, me);
  const conflicts = column.id === "memory" && cell.state === "conflict";
  const rows: MenuRow[] = [
    { kind: "note", id: "words", content: words },
    ...(column.kinds.length && cell.state !== "off"
      ? [{ kind: "item" as const, id: "sync", label: "Sync now", disabled: !maySync || cell.state === "syncing", ...(computer.link !== "up" ? { reason: "Offline" } : {}) }]
      : []),
    ...(heldNow ? [{ kind: "item" as const, id: "take", label: `Take ${heldNow.files} ${heldNow.files === 1 ? "file" : "files"}`, busy }] : []),
    ...(conflicts ? [{ kind: "item" as const, id: "conflicts", label: "Open conflicts…" }] : []),
    ...(column.id === "checkouts" ? [{ kind: "item" as const, id: "checkouts", label: "Choose projects…" }] : []),
    ...(choice
      ? [{ kind: "sep" as const }, { kind: "label" as const, label: choice.heading, radio: choice.value }, ...choice.values.map((v) => ({ kind: "item" as const, id: v, label: policyValueWords(v) }))]
      : []),
  ];
  const pick = async (id: string): Promise<void> => {
    onError(null);
    if (id === "sync") return onSyncNow(column.kinds[0]!);
    if (id === "conflicts" || id === "checkouts") return setDialog(id);
    setBusy(true);
    try {
      if (id === "take") held?.set(await registry.primary().request<HarnessSyncStatus>("harness.take", {}));
      else if (choice && column.policy && (choice.values as readonly string[]).includes(id) && id !== choice.value) await choose(id as SyncPolicyValue);
    } catch (err) {
      onError(refusalWords(err));
    } finally {
      setBusy(false);
    }
  };
  /** The choice is set on the box; agent settings and memory have a switch on the computer too, turned on with it. */
  const choose = async (next: SyncPolicyValue): Promise<void> => {
    const leg = column.id === "harness" || column.id === "memory" ? column.id : null;
    if (leg === "harness" && next !== "off" && cell.state === "off") {
      const ok = await confirmAction({
        title: `Keep agent settings the same on ${name}?`,
        body:
          next === "follow"
            ? "Claude Code, Codex and Muse settings come from the box, each time one changes."
            : "Claude Code, Codex and Muse settings go both ways through the box, each time one changes. The newest file wins.",
        action: "Keep the same",
      });
      if (!ok) return;
    }
    await registry.primary().request("sync.policy.set", { environmentId: computer.environmentId, kind: column.policy, value: next });
    if (leg && next !== "off" && cell.state === "off") {
      const link = linkTo(computer.environmentId, who.ownId);
      if (!link) throw new Error(`${name} is not linked to this window: turn ${leg === "harness" ? "agent settings" : "memory"} on there.`);
      await (leg === "harness" ? link.request("harness.settings.set", { enabled: true }) : link.request("memory.settings.set", { enabled: true }));
    }
    if (column.kinds.length) onSyncNow(column.kinds[0]!);
  };
  return (
    <TableCell className={cn("text-center @max-[48rem]/sync:h-8 @max-[48rem]/sync:text-start", STACKED_CELL)} data-sync-cell={column.id} data-state={heldNow ? "held" : (cell.state ?? "")}>
      <RowsMenu
        label={words}
        rows={rows}
        onPick={(id) => void pick(id)}
        align="center"
        tip={{ label: words }}
        trigger={
          <Button variant="ghost" size="icon-sm" aria-label={words} className="@max-[48rem]/sync:-ms-1.5 @max-[48rem]/sync:w-auto @max-[48rem]/sync:gap-2 @max-[48rem]/sync:px-1.5">
            <CellGlyph cell={cell} held={!!heldNow} />
            <span aria-hidden className="hidden text-xs text-muted-foreground @max-[48rem]/sync:inline">
              {column.label}
            </span>
          </Button>
        }
      />
      {dialog === "conflicts" ? <ConflictsDialog link={linkTo(computer.environmentId, who.ownId)} here={computer.environmentId === who.ownId} name={name} onClose={() => setDialog(null)} /> : null}
      {dialog === "checkouts" ? <CheckoutsDialog environmentId={computer.environmentId} name={name} onClose={() => setDialog(null)} /> : null}
    </TableCell>
  );
}

/** A note as he knows it: its file's name without the folder or `.md` ("box-dev-loop"), never its path. */
export const noteName = (of: string): string => (of.split(/[\\/]/).pop() ?? of).replace(/\.md$/i, "");

/** The conflict copies memory sync kept on a computer, newest first, each named as a note; on this one with Reveal, as
 *  the file manager shows where it is (a path is never on screen, DESIGN "Typography"). */
function ConflictsDialog({ link, here, name, onClose }: { link: Link | undefined; here: boolean; name: string; onClose: () => void }) {
  const read = useHostRead<MemorySyncStatus>(link, () => (link ? link.request<MemorySyncStatus>("memory.status", {}) : Promise.reject(new Error(`${name} is not linked to this window.`))), "conflicts");
  const words = useReadFailWords(link?.environmentId ?? LOCAL_ENVIRONMENT_ID);
  return (
    <Modal onClose={onClose} title="Conflict copies" description="Each was kept beside the note it differs from." size="sm">
      <ModalBody>
        {read.value === undefined && read.error ? (
          <PageError action={<RetryButton retry={read.retry} />}>{words(read.error)}</PageError>
        ) : (
          <Region loading={read.value === undefined} label="Loading conflict copies" bones={() => <PageRow title="a-note" description="Mac mini's copy, 2m ago" />}>
            {read.value?.conflicts.map((c) => (
              <PageRow key={c.path} title={<span className="block truncate">{noteName(c.of)}</span>} description={`${c.host}'s copy, ${ago(c.at)}`}>
                {here ? (
                  <Button variant="ghost" size="sm" onClick={() => void revealPath(c.path)}>
                    Reveal
                  </Button>
                ) : null}
              </PageRow>
            ))}
          </Region>
        )}
      </ModalBody>
    </Modal>
  );
}

const rec = (kind: string, state: "in-step" | "off") => ({ kind, host: "sample", state, at: null, tried: null, pending: null, detail: null });
/** The bones' sample: three computers in step. */
const SAMPLE: SyncAnswer = {
  computers: ["A computer", "Another computer", "A third"].map((name, i) => ({
    environmentId: `sample-${i}`,
    name,
    link: "up" as const,
    records: ["accounts", "skills", "addons", "rules", "harness", "memory", "projects", "checkouts"].map((k) => rec(k, "in-step")),
  })),
};

/**
 * A computer's Sync row on its page: its sync in one line (`syncRowWords`), opening the Sync view. Read of the box's
 * `sync.status` through this computer's server; a computer the box keeps no record of has no row.
 */
export function SyncSection({ environmentId }: { environmentId: string }) {
  const link = registry.primary();
  const read = useHostRead<SyncAnswer>(link, () => link.request<SyncAnswer>("sync.status", {}), "sync-status");
  const statuses = useEnvironmentStatuses();
  // The box names it by its id, which is the slot's, or the one its own hello gives.
  const ids = [environmentId, statuses.get(environmentId)?.lastHello?.environmentId];
  const computer = read.value?.computers.find((c) => ids.includes(c.environmentId));
  if (!computer || computer.records.length === 0) return null;
  const said = syncRowWords(computer.records, (at) => ago(at));
  return (
    <PageSection>
      <SettingRow id="pc.sync" description={said.words ?? undefined} error={said.error ?? undefined} onOpen={() => shell.showComputersView("sync")} openLabel="Sync" />
    </PageSection>
  );
}
