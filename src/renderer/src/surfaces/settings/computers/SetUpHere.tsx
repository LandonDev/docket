import { useEffect, useState } from "react";
import { kindWords } from "@server/shared/computerKind";
import { SettingSwitch } from "../../../components/setting-switch";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { useWorkspaces } from "../../../lib/tcserver/workspaces";
import { useSaved } from "../parts/useSaved";
import { GIVEN, KindChoice, kindOfDraft, type KindDraft, type KindJob } from "./kind";
import type { ComputerRow, ComputersAnswer } from "@server/shared/contract-devices";
import { PageRowsSkeleton } from "../../../components/page";
import { BusyLabel, Button } from "../../../components/ui/button";
import { LOCAL_ENVIRONMENT_ID, registry } from "../../../lib/connection";
import { useHostRead, type HostRead } from "../../../lib/connection/hostRead";
import { ReadFailure } from "../parts/ReadFailure";
import { confirmAction } from "../../../chrome/ConfirmDialog";
import { actOnComputer, onDevicesPush, readComputers, setComputerKind, setComputerOpen, setComputerWatch } from "../../../lib/devicesClient";
import { thisDesktopInLine } from "../../../lib/native";
import { refusalWords } from "../../../lib/settingsHome";
import { computerParts } from "../hosts/computersText";
import { SettingRow, SettingSection } from "../parts/SettingRow";

export type ComputerAction = "stop" | "start" | "remove";

/** The last answer this window had, so a page opened again knows at once whether its computer was set up here. */
let lastAnswer: ComputersAnswer | null = null;

/** The computers set up from a link, read on mount and again on each push about one (docs/agents/pc-setup.md): this
 *  Mac's own record, through `useHostRead` (bones while out, a failure with its reason). */
export function useComputers(): HostRead<ComputersAnswer> & { refresh: () => Promise<void> } {
  const link = registry.primary();
  const read = useHostRead<ComputersAnswer>(link, () => readComputers());
  const { retry } = read;
  useEffect(() => onDevicesPush({ computers: () => void retry() }), [retry]);
  if (read.value) lastAnswer = read.value;
  return { ...read, value: read.value ?? lastAnswer ?? undefined, refresh: retry };
}

/** Runs one act on the box and reads the list again; `ok: false` is the box out of reach. */
export async function runComputerAction(envId: string, action: ComputerAction, refresh: () => Promise<void>): Promise<void> {
  const { ok } = await actOnComputer(envId, action);
  await refresh();
  if (!ok) throw new Error("The box is not connected");
}

const CONFIRM: Record<"stop" | "remove", (name: string) => { title: string; body: string; action: string }> = {
  stop: (name) => ({ title: `Stop ${name}?`, body: "It is signed out of every account it was given until you start it again.", action: "Stop" }),
  remove: (name) => ({ title: `Remove ${name}?`, body: "Its accounts, LifeOS sign-in and setup folders go the next time it is in touch.", action: "Remove" }),
};

/**
 * Set up from this Mac: on the page of a computer he set up with a link, what it was given and when it last synced,
 * with Stop… or Start and Remove…. Absent for any other computer.
 */
export function SetUpHere({ environmentId }: { environmentId: string }) {
  const computers = useComputers();
  const answer = computers.value;
  const mac = thisDesktopInLine();
  // Not yet known: the section holds its shape. Known not to be one: absent.
  if (!answer)
    return (
      <SettingSection of="pc.setup" vars={{ mac }}>
        {computers.error ? <ReadFailure computer={LOCAL_ENVIRONMENT_ID} error={computers.error} retry={computers.refresh} /> : <PageRowsSkeleton rows={[{ description: true, control: "button" }, { control: "button" }]} />}
      </SettingSection>
    );
  const row = answer.computers.find((c) => c.envId === environmentId);
  return row ? (
    <SetUpView
      row={row}
      onAct={(action) => runComputerAction(row.envId, action, computers.refresh)}
      onKind={async (kind) => {
        const { ok } = await setComputerKind(row.envId, kind);
        await computers.refresh();
        if (!ok) throw new Error("The box is not connected");
      }}
      onOpen={async (on) => {
        await setComputerOpen(row.envId, on);
        await computers.refresh();
      }}
      onWatch={async (on) => {
        await setComputerWatch(row.envId, on);
        await computers.refresh();
      }}
    />
  ) : null;
}

/** Whether this window set the computer up (the giver's record): its Kind is drawn there, with Change…. */
export function useSetUpHere(environmentId: string): boolean {
  return !!useComputers().value?.computers.some((c) => c.envId === environmentId);
}

/** The section with its row passed in (the dom test and the preview draw this). */
export function SetUpView({
  row,
  onAct,
  onKind = async () => {},
  onOpen = async () => {},
  onWatch = async () => {},
  now = Date.now(),
}: {
  row: ComputerRow;
  onAct: (action: ComputerAction) => Promise<void>;
  onKind?: (kind: NonNullable<ReturnType<typeof kindOfDraft>>) => Promise<void>;
  onOpen?: (on: boolean) => Promise<void>;
  onWatch?: (on: boolean) => Promise<void>;
  now?: number;
}) {
  const [kindOpen, setKindOpen] = useState(false);
  const saved = useSaved();
  const watchSaved = useSaved();
  const mac = thisDesktopInLine();
  const kind = row.kind ?? "given";
  const [busy, setBusy] = useState<ComputerAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: ComputerAction): Promise<void> => {
    if (action !== "start" && !(await confirmAction({ ...CONFIRM[action](row.name), danger: true }))) return;
    setBusy(action);
    setError(null);
    try {
      await onAct(action);
    } catch (err) {
      setError(refusalWords(err));
    } finally {
      setBusy(null);
    }
  };
  const stopped = row.state === "stopped";
  return (
    <SettingSection of="pc.setup" vars={{ mac: thisDesktopInLine() }}>
      {/* One act a row; Remove…, which takes everything back, sits last. */}
      <SettingRow id="pc.setup" description={computerParts(row, now).join(", ")} error={error ?? row.lastError ?? undefined}>
        {row.waitingForContact ? null : (
          <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => void run(stopped ? "start" : "stop")}>
            <BusyLabel busy={busy === "start" || busy === "stop"} label={stopped ? "Start" : "Stop…"} />
          </Button>
        )}
      </SettingRow>
      <SettingRow id="pc.setupKind" description={kindWords(kind, row.managed)}>
        {row.waitingForContact ? null : (
          <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => setKindOpen(true)}>
            Change…
          </Button>
        )}
      </SettingRow>
      {/* The giver's fence: one of his own computers starts threads here, and watches this Mac's screen, only once he says so. */}
      {kind === "own" ? (
        <>
          <SettingRow id="pc.setupOpen" vars={{ mac }} saved={saved}>
            <SettingSwitch label={`Starts threads on ${mac}`} on={!!row.open} onChange={(on) => saved.run(() => onOpen(on))} />
          </SettingRow>
          <SettingRow id="pc.setupWatch" vars={{ mac }} saved={watchSaved}>
            <SettingSwitch label={`Watches ${mac}'s screen`} on={!!row.watch} onChange={(on) => watchSaved.run(() => onWatch(on))} />
          </SettingRow>
        </>
      ) : null}
      {kindOpen ? <KindDialog row={row} onKind={onKind} onClose={() => setKindOpen(false)} /> : null}
      {/* While it leaves: what it wrote that stays (skills, add-ons, harness files), so he can look. */}
      {row.waitingForContact && row.wrote?.length ? <SettingRow id="pc.setupWrote" description={row.wrote.join(", ")} /> : null}
      {row.waitingForContact ? null : (
        <SettingRow id="pc.setupRemove">
          <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" disabled={busy !== null} onClick={() => void run("remove")}>
            <BusyLabel busy={busy === "remove"} label="Remove…" />
          </Button>
        </SettingRow>
      )}
    </SettingSection>
  );
}

/** Change…: the kind the box holds for the computer; Save sets it there and a manifest tells the computer. */
function KindDialog({ row, onKind, onClose }: { row: ComputerRow; onKind: (kind: NonNullable<ReturnType<typeof kindOfDraft>>) => Promise<void>; onClose: () => void }) {
  const [pending, setPending] = useState(false);
  return (
    <Modal onClose={onClose} busy={pending} title={`Kind of ${row.name}`} size="sm">
      <KindBody row={row} onKind={onKind} onClose={onClose} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function KindBody({ row, onKind, onClose, pending, setPending }: { row: ComputerRow; onKind: (kind: NonNullable<ReturnType<typeof kindOfDraft>>) => Promise<void>; onClose: () => void; pending: boolean; setPending: (on: boolean) => void }) {
  const close = useModalClose();
  const jobs: KindJob[] = useWorkspaces().flatMap((w) => (w.kind === "work" && w.sector ? [{ sector: w.sector, name: w.name }] : []));
  const [draft, setDraft] = useState<KindDraft>(() => (row.kind === "own" ? { kind: "own" } : row.kind === "managed" && row.managed ? { kind: "managed", ...row.managed } : GIVEN));
  const [error, setError] = useState<string | null>(null);
  const chosen = kindOfDraft(draft);
  const save = async (): Promise<void> => {
    if (!chosen) return;
    setPending(true);
    setError(null);
    try {
      await onKind(chosen);
      setPending(false);
      if (close) close(onClose);
      else onClose();
    } catch (err) {
      setError(refusalWords(err));
      setPending(false);
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending) void save();
      }}
    >
      <ModalBody>
        <KindChoice value={draft} onChange={setDraft} jobs={jobs} />
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Save" pending={pending} disabled={!chosen} />
    </form>
  );
}
