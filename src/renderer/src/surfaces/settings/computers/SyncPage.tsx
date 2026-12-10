import { useEffect, useRef, useState } from "react";
import type { HarnessSyncStatus } from "@server/shared/contract-harness";
import type { MemorySyncStatus } from "@server/shared/contract-memory";
import { syncKindWords, type SyncAnswer, type SyncComputer, type SyncStatus } from "@server/shared/syncStatus";
import { Loaded, Region } from "../../../components/bones";
import { PageEmpty, PageRow, PageRowsSkeleton, PageSection } from "../../../components/page";
import { SettingSwitch } from "../../../components/setting-switch";
import { BusyLabel, Button } from "../../../components/ui/button";
import { confirmAction } from "../../../chrome/ConfirmDialog";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { LOCAL_ENVIRONMENT_ID, registry } from "../../../lib/connection";
import { useHostRead, type HostRead } from "../../../lib/connection/hostRead";
import { revealPath } from "../../../lib/fs";
import { thisDesktopInLine } from "../../../lib/native";
import { useComputerNames, computerInLine, useReadFailWords } from "../../../lib/settings/computerName";
import { refusalWords } from "../../../lib/settingsHome";
import { ago } from "../../harnessLine";
import { computerRow } from "../parts/ComputerName";
import { SettingRow, SettingSection } from "../parts/SettingRow";
import { useSaved } from "../parts/useSaved";
import { CheckoutsDialog } from "./CheckoutsDialog";
import { SectionRead } from "./read";

/** "the box", "the box and PURDUE-LT", "the box, PURDUE-LT and MacBook Air". */
export function namesWords(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** A server from before memory sync does not know the method: that alone means it has none. Any other refusal is a
 *  failed read, said with Retry. */
export const noMemorySync = (err: unknown): boolean => /\bunknown method\b/i.test(err instanceof Error ? err.message : String(err));

/** What this Mac syncs, read from this window's own server; the agents' memory is `null` only on one without it. */
function useSync(): { harness: HostRead<HarnessSyncStatus>; memory: HostRead<MemorySyncStatus | null> } {
  const link = registry.primary();
  const harness = useHostRead<HarnessSyncStatus>(link, () => link.request<HarnessSyncStatus>("harness.status", {}), "harness");
  const memory = useHostRead<MemorySyncStatus | null>(
    link,
    () =>
      link.request<MemorySyncStatus>("memory.status", {}).catch((err: unknown) => {
        if (noMemorySync(err)) return null;
        throw err;
      }),
    "memory",
  );
  return { harness, memory };
}

/** The computers the sync reaches, each in a sentence: every computer either leg names, by id, in order. */
function useSyncedNames(harness: HarnessSyncStatus | undefined, memory: MemorySyncStatus | null | undefined): { id: string; said: string }[] {
  const names = useComputerNames();
  const seen = new Map<string, string>();
  for (const env of [...(harness?.environments ?? []), ...(memory?.environments ?? [])]) if (!seen.has(env.id)) seen.set(env.id, env.name);
  return [...seen].map(([id, said]) => ({ id, said: computerInLine(names(id, said)) }));
}

/** The page's line, under its title: which computers this Mac keeps the same as itself. */
export function SyncLine() {
  const { harness, memory } = useSync();
  const names = useSyncedNames(harness.value, memory.value);
  // While the read is out the line holds its place, drawn from a sample line, so the title block does not move when it lands.
  const waiting = harness.value === undefined && !harness.error;
  if (!waiting && (!harness.value || names.length === 0)) return null;
  return (
    <Loaded inline data={waiting ? null : `${capital(thisDesktopInLine())} keeps ${namesWords(names.map((n) => n.said))} the same as itself.`} sample={SAMPLE_SYNC_LINE} label="">
      {(line) => line}
    </Loaded>
  );
}

/** A failed read's Retry on its own row: it spins until the read it asked settles. */
function RetryButton({ retry }: { retry: () => Promise<void> }) {
  const [retrying, setRetrying] = useState(false);
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={retrying}
      onClick={() => {
        setRetrying(true);
        void retry().finally(() => setRetrying(false));
      }}
    >
      <BusyLabel busy={retrying} label="Retry" />
    </Button>
  );
}

/** "1 note differs. Both copies are kept.": the conflict copies in his words. */
export const conflictWords = (count: number): string =>
  count === 1 ? "1 note differs. Both copies are kept." : `${count} notes differ. Both copies of each are kept.`;

/** "Agent settings and skills": kinds joined as a sentence, the first capitalised and the rest in lower case. */
const kindsWords = (records: readonly SyncStatus[]): string =>
  capital(namesWords(records.map((r, i) => (i === 0 ? syncKindWords(r.kind) : syncKindWords(r.kind).toLowerCase()))));

/**
 * One computer's sync as one line, from the box's records of it: what is off says nothing, the worst of the rest
 * leads ("Syncing…", "Offline", the conflict copies, "Skills behind"), else "In step, synced 2m ago". A failure or a
 * refusal is the row's red line, named by its kind.
 */
export function syncRowWords(records: readonly SyncStatus[], now = Date.now()): { words: string | null; error: string | null } {
  const on = records.filter((r) => r.state !== "off");
  if (on.length === 0) return { words: "Nothing syncs", error: null };
  const failed = on.find((r) => r.state === "failed" || r.state === "not-allowed");
  const error = !failed ? null : failed.state === "not-allowed" ? `${syncKindWords(failed.kind)}: the box does not allow it` : `${syncKindWords(failed.kind)}: ${failed.detail ?? "failed"}`;
  const rest = on.filter((r) => r.state !== "failed" && r.state !== "not-allowed");
  const of = (state: SyncStatus["state"]): SyncStatus[] => rest.filter((r) => r.state === state);
  const conflict = of("conflict")[0];
  const words =
    rest.length === 0 ? null
    : of("syncing").length ? "Syncing…"
    : of("offline").length === rest.length ? "Offline"
    : conflict ? conflictWords(conflict.pending ?? 1)
    : of("behind").length ? `${kindsWords(of("behind"))} behind`
    : of("offline").length ? `${kindsWords(of("offline"))} offline`
    : inStep(rest, now);
  return { words, error };
}

function inStep(records: readonly SyncStatus[], now: number): string {
  const at = Math.max(...records.map((r) => r.at ?? 0));
  return at ? `In step, synced ${ago(at, now)}` : "In step";
}

const COUNTS = ["", "", "", "three", "four", "five", "six", "seven", "eight", "nine"];
/** "Kept the same on all three, both ways.": the computers counted with this one; two need no count. A sentence with
 *  its stop, as the agent settings line beside it and the conflict line under it are. */
export const memoryWords = (computers: number): string =>
  computers <= 2 ? "Kept the same both ways." : `Kept the same on all ${COUNTS[computers] ?? computers}, both ways.`;

const SAMPLE_SYNC_LINE = "This Mac keeps the box and the studio PC the same as itself.";
const STILL = () => {};

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Settings › Sync (docs/agents/settings.md "The pages: computers"): this Mac's agent settings kept the same as his
 * other computers' through the box and the agents' memory kept the same both ways, each a switch on this Mac's own
 * server; on the giver, what another computer changed waiting for his Take; when each computer last synced, with
 * Sync now; the conflict copies in a dialog, only while there are any. Turning the
 * agent settings on asks first, naming every computer that receives them.
 */
export function SyncPage() {
  const { harness, memory } = useSync();
  const names = useSyncedNames(harness.value, memory.value);
  // While the first read is out the page stands in its shape: the two switches, and Last synced with its rows.
  if (harness.value === undefined && !harness.error)
    return (
      <>
        <PageSection>
          <PageRowsSkeleton rows={[{ description: true, control: "switch" }, { description: true, control: "switch" }]} />
        </PageSection>
        <SettingSection of="sync.last">
          <PageRowsSkeleton rows={2} description control="button" />
        </SettingSection>
      </>
    );
  return (
    <SectionRead read={harness} computer={LOCAL_ENVIRONMENT_ID} rows={1}>
      {(value) => <SyncBody harness={value} memoryRead={memory} names={names.map((n) => n.said)} onHarness={harness.set} onMemory={memory.set} />}
    </SectionRead>
  );
}

function SyncBody({
  harness,
  memoryRead,
  names,
  onHarness,
  onMemory,
}: {
  harness: HarnessSyncStatus;
  /** Agents' memory, its own read: out, failed, `null` on a server without it, or its status. */
  memoryRead: HostRead<MemorySyncStatus | null>;
  names: string[];
  onHarness: (s: HarnessSyncStatus) => void;
  onMemory: (s: MemorySyncStatus | null) => void;
}) {
  const memory = memoryRead.value ?? null;
  const readWords = useReadFailWords(LOCAL_ENVIRONMENT_ID);
  const settings = useSaved();
  const memorySaved = useSaved();
  const [conflicts, setConflicts] = useState(false);
  const link = registry.primary();
  const mac = capital(thisDesktopInLine());
  const to = namesWords(names);
  const stay = harness.skipped > 0 ? ` ${harness.skipped} ${harness.skipped === 1 ? "file stays" : "files stay"} here.` : "";
  const setHarness = async (enabled: boolean): Promise<boolean> => {
    if (enabled && names.length > 0) {
      const ok = await confirmAction({
        title: `Keep agent settings the same as ${to}?`,
        body: `Claude Code, Codex and Muse settings go both ways, each time one changes. The newest file wins.`,
        action: "Keep the same",
      });
      if (!ok) return false;
    }
    return settings.run(async () => onHarness(await link.request<HarnessSyncStatus>("harness.settings.set", { enabled })));
  };
  const count = memory?.conflicts.length ?? 0;
  return (
    <>
      <PageSection>
        <SettingRow id="sync.settings" saved={settings} description={`${mac}'s Claude Code, Codex and Muse settings, the newest of each file.${stay}`}>
          <SettingSwitch label="Agent settings" on={harness.enabled} onChange={setHarness} />
        </SettingRow>
        {memoryRead.value === null ? null : memoryRead.error && !memory ? (
          // Its own read failed: the row stays, saying so with its own Retry, so the way back to the switch is here.
          <SettingRow id="sync.memory" error={readWords(memoryRead.error)}>
            <RetryButton retry={memoryRead.retry} />
          </SettingRow>
        ) : (
          // The row, with its line and its switch drawn at rest while its own read is out.
          <SettingRow
            id="sync.memory"
            saved={memorySaved}
            description={
              <Loaded inline data={memory ? memoryWords(names.length + 1) : null} sample={memoryWords(2)} label="">
                {(words) => words}
              </Loaded>
            }
          >
            <Region loading={!memory} label="" className="shrink-0" bones={<SettingSwitch label="" on={false} onChange={STILL} disabled />}>
              {memory ? (
                <SettingSwitch
                  label="Agents' memory"
                  on={memory.enabled}
                  onChange={(enabled) => memorySaved.run(async () => onMemory(await link.request<MemorySyncStatus>("memory.settings.set", { enabled })))}
                />
              ) : null}
            </Region>
          </SettingRow>
        )}
        <HeldRow harness={harness} onHarness={onHarness} />
        {count > 0 ? (
          <SettingRow id="sync.conflicts" description={conflictWords(count)} onOpen={() => setConflicts(true)} openLabel="Conflict copies" />
        ) : null}
      </PageSection>
      <LastSynced />
      {conflicts && memory ? <ConflictsDialog memory={memory} onClose={() => setConflicts(false)} /> : null}
    </>
  );
}

/**
 * On the giver: agent settings another computer changed wait for his press, one row for every link that holds some
 * ("3 files from Mac mini", Take). Anything of his own that differs is kept under the sync's conflicts.
 */
function HeldRow({ harness, onHarness }: { harness: HarnessSyncStatus; onHarness: (s: HarnessSyncStatus) => void }) {
  const taken = useSaved();
  const [busy, setBusy] = useState(false);
  const files = harness.environments.reduce((n, e) => n + (e.held?.files ?? 0), 0);
  if (files === 0) return null;
  const from = [...new Set(harness.environments.flatMap((e) => e.held?.from ?? []))];
  const take = (): void => {
    setBusy(true);
    void taken.run(async () => onHarness(await registry.primary().request<HarnessSyncStatus>("harness.take", {}))).finally(() => setBusy(false));
  };
  return (
    <SettingRow id="sync.held" vars={{ n: files, computer: namesWords(from) }} saved={taken}>
      <Button variant="ghost" size="sm" disabled={busy} onClick={take}>
        <BusyLabel busy={busy} label="Take" />
      </Button>
    </SettingRow>
  );
}

/** After a Sync now, the box's answer is read again at these times: the other computers report through their facts. */
const AFTER_SYNC_MS = [5_000, 15_000];

/**
 * Last synced: every computer that keeps a sync record, as the box answers `sync.status` (through this computer's own
 * server, which asks the box), each with its line and Sync now. A computer that syncs nothing is not listed.
 */
function LastSynced() {
  const link = registry.primary();
  const read = useHostRead<SyncAnswer>(link, () => link.request<SyncAnswer>("sync.status", {}), "sync-status");
  const { retry, set } = read;
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const synced = (answer: SyncAnswer): void => {
    set(answer);
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = AFTER_SYNC_MS.map((ms) => window.setTimeout(() => void retry(), ms));
  };
  return (
    <SettingSection of="sync.last">
      <SectionRead read={read} computer={LOCAL_ENVIRONMENT_ID} rows={[{ description: true, control: "button" }, { description: true, control: "button" }]}>
        {(answer) => {
          const computers = answer.computers.filter((c) => c.records.length > 0);
          if (computers.length === 0) return <PageEmpty>No other computer is linked</PageEmpty>;
          return computers.map((c) => <SyncedRow key={c.environmentId} computer={c} onSynced={synced} />);
        }}
      </SectionRead>
    </SettingSection>
  );
}

function SyncedRow({ computer, onSynced }: { computer: SyncComputer; onSynced: (answer: SyncAnswer) => void }) {
  const names = useComputerNames();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const link = registry.primary();
  const said = syncRowWords(computer.records);
  const running = computer.records.some((r) => r.state === "syncing");
  const nothing = computer.records.every((r) => r.state === "off");
  const [checkouts, setCheckouts] = useState(false);
  // A computer that keeps checkouts (not a given or managed one) opens them.
  const keeps = computer.records.some((r) => r.kind === "checkouts" && r.state !== "off");
  const sync = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      onSynced(await link.request<SyncAnswer>("sync.now", { host: computer.environmentId }));
    } catch (err) {
      setError(refusalWords(err));
    } finally {
      setBusy(false);
    }
  };
  const name = names(computer.environmentId, computer.name);
  return (
    <>
      <PageRow
        data-synced={computer.environmentId}
        {...computerRow(name, said.words ?? undefined)}
        error={error ?? said.error ?? undefined}
        {...(keeps ? { onOpen: () => setCheckouts(true), openLabel: `${name.name}'s checkouts` } : {})}
      >
        <Button variant="ghost" size="sm" disabled={nothing || computer.link !== "up" || running || busy} onClick={() => void sync()}>
          <BusyLabel busy={busy || running} label="Sync now" />
        </Button>
      </PageRow>
      {checkouts ? <CheckoutsDialog environmentId={computer.environmentId} name={name.name} onClose={() => setCheckouts(false)} /> : null}
    </>
  );
}

/** A note as he knows it: its file's name without the folder or `.md` ("box-dev-loop"), never its path. */
export const noteName = (of: string): string => (of.split(/[\\/]/).pop() ?? of).replace(/\.md$/i, "");

/** The conflict copies the memory sync kept on this Mac, newest first, each named as a note, with Reveal: the file
 *  manager shows where it is, since a path is never on screen (DESIGN "Typography"). */
function ConflictsDialog({ memory, onClose }: { memory: MemorySyncStatus; onClose: () => void }) {
  return (
    <Modal onClose={onClose} title="Conflict copies" description="Each was kept beside the note it differs from." size="sm">
      <ModalBody>
        {memory.conflicts.map((c) => (
          <PageRow key={c.path} title={<span className="block truncate">{noteName(c.of)}</span>} description={`${c.host}'s copy, ${ago(c.at)}`}>
            <Button variant="ghost" size="sm" onClick={() => void revealPath(c.path)}>
              Reveal
            </Button>
          </PageRow>
        ))}
      </ModalBody>
    </Modal>
  );
}
