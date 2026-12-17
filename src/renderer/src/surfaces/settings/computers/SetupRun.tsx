import { useEffect, useState, type ReactNode } from "react";
import type { SetupStep } from "@server/shared/contract-devices";
import type { Readiness, ReadyFix } from "@server/shared/readiness";
import { runCount, runDone, runTitle, type RunRow, type SetupRun } from "@server/shared/setupRun";
import { PageRow } from "../../../components/page";
import { BusyLabel, Button } from "../../../components/ui/button";
import { StatusMark } from "../../../components/ui/status";
import { registry } from "../../../lib/connection";
import { useHostRead } from "../../../lib/connection/hostRead";
import { leaveSetup, onDevicesPush, readSetupRun } from "../../../lib/devicesClient";
import { refusalWords } from "../../../lib/settingsHome";
import { stepReasonWords } from "../../setup/setupFlow";
import type { Host } from "../parts/hostRpc";
import { SettingSection } from "../parts/SettingRow";
import { ButtonBone, useComputerRead } from "./read";
import { pressable, useFixPress } from "./Ready";

/**
 * One checklist on both computers (src/shared/setupRun.ts; docs/agents/pc-setup.md "One checklist"): a row a step, its
 * title, its own line where the title says too little (the kind, what is missing, where to click), and its mark. A
 * failed row says its reason under the title. The computer's setup dialog draws these rows with its own presses
 * (Retry, Add folders…); the giver's page of that computer draws them as the box keeps them. On both, a row whose
 * checks Ready for work can fix from afar (Install, Sign in, Clone all, Turn on) has that one press (`FixRow`).
 */

/** A row's mark: the glyph alone, since the title says what it is. Allow and a row that needs him wait in amber. */
export function ChecklistMark({ row }: { row: Pick<RunRow, "step" | "state"> }) {
  switch (row.state) {
    case "working":
      return <StatusMark state="working" word={false} />;
    case "done":
      return <StatusMark state="done" word={false} />;
    case "failed":
      return <StatusMark state="failed" word={false} />;
    case "needs":
      return <StatusMark state="waiting" word={false} />;
    case "skipped":
      return <StatusMark state="idle" word={false} />;
    case "waiting":
      return <StatusMark state={row.step === "allow" ? "waiting" : "queued"} word={false} />;
  }
}

export function ChecklistRow({ row, giver, description, error, children }: { row: RunRow; giver: string; description?: ReactNode; error?: string; children?: ReactNode }) {
  return (
    <PageRow
      data-setup-step={row.step}
      data-state={row.state}
      title={runTitle(row.step, giver)}
      description={description ?? row.line}
      error={error ?? (row.state === "failed" ? stepReasonWords(row.step as SetupStep, row.reason) : undefined)}
    >
      {children ?? <ChecklistMark row={row} />}
    </PageRow>
  );
}

/**
 * The fixes a checklist's rows offer. The record names a row's checks (`fixes`, setupRun.ts), never a fix's params:
 * each fix is read from that computer's Ready for work as this window draws, under its rule (`pressable`). A row's
 * fixes are undefined while that read is out, and none where this key may not read it, the computer is not in reach,
 * or the read failed: the row keeps its line and mark.
 */
export function useChecklistFixes(host: Host, rows: readonly RunRow[]): { fixesOf: (row: RunRow) => ReadyFix[] | undefined; reread: () => Promise<void> } {
  const wanted = rows.some((row) => row.fixes?.length) && host.connected && host.may("host.readiness");
  const read = useComputerRead<Readiness>(host, "host.readiness", { skip: !wanted });
  const fixesOf = (row: RunRow): ReadyFix[] | undefined => {
    if (!wanted || !row.fixes?.length || read.error) return [];
    if (!read.value) return undefined;
    return pressable(
      host,
      read.value.rows.filter((r) => r.state === "needs" && row.fixes?.includes(r.check)),
    );
  };
  return { fixesOf, reread: read.retry };
}

/** A checklist row with its fixes' one press in place of its mark; a held button while the fixes are read. */
export function FixRow({ host, row, giver, fixes, onDone }: { host: Host; row: RunRow; giver: string; fixes: ReadyFix[] | undefined; onDone: () => void }) {
  const { press, error } = useFixPress(host, fixes ?? [], onDone);
  return (
    <ChecklistRow row={row} giver={giver} error={error ?? undefined}>
      {/* The bone holds a verb's room: Install, Sign in, Clone all and Turn on are near one width. */}
      {fixes === undefined ? <ButtonBone label="Install" /> : (press ?? undefined)}
    </ChecklistRow>
  );
}

/** A computer's checklist as the box keeps it, read again on each push about it. Null until it answers, and absent
 *  when there is none: the section shows only while a setup runs. */
export function useSetupRun(envId: string): { run: SetupRun | null | undefined; reread: () => Promise<void> } {
  const read = useHostRead<{ run: SetupRun | null }>(registry.primary(), () => readSetupRun(envId), envId);
  const { retry } = read;
  useEffect(() => onDevicesPush({ run: (id) => void (id === envId && retry()), computers: () => void retry() }), [envId, retry]);
  return { run: read.value === undefined ? undefined : read.value.run, reread: retry };
}

/**
 * Setup, on the giver's page of a computer being set up: the same rows the computer shows, then Leave. Left, one row
 * says how far it got with Pick up. Absent once every row is done, and for a computer set up before the checklist.
 */
export function Setup({ host }: { host: Host }) {
  const { run, reread } = useSetupRun(host.environmentId);
  return run ? <SetupView host={host} run={run} reread={reread} /> : null;
}

/** The section from a record in hand (its dom test draws it so). */
export function SetupView({ host, run, reread }: { host: Host; run: SetupRun; reread: () => Promise<void> }) {
  const envId = host.environmentId;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fixes = useChecklistFixes(host, run.rows);
  if (runDone(run.rows)) return null;
  const left = !!run.leftAt;
  const press = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    const failed = await leaveSetup(!left, envId).then(
      () => null,
      (err: unknown) => refusalWords(err),
    );
    if (failed) setError(failed);
    else await reread();
    setBusy(false);
  };
  const verb = (
    <Button variant="secondary" size="sm" disabled={busy} onClick={() => void press()}>
      <BusyLabel busy={busy} label={left ? "Pick up" : "Leave"} />
    </Button>
  );
  const { done, total } = runCount(run.rows);
  return (
    <SettingSection of="pc.setupRun">
      {left ? (
        <PageRow data-setup-left="" title="Setup left" description={`${done} of ${total} done`} error={error ?? undefined}>
          {verb}
        </PageRow>
      ) : (
        <>
          {run.rows.map((row) =>
            row.fixes?.length ? (
              <FixRow
                key={row.step}
                host={host}
                row={row}
                giver={run.giver}
                fixes={fixes.fixesOf(row)}
                onDone={() => {
                  void fixes.reread();
                  void reread();
                }}
              />
            ) : (
              <ChecklistRow key={row.step} row={row} giver={run.giver} />
            ),
          )}
          <PageRow data-setup-leave="" title="Leave setup" error={error ?? undefined}>
            {verb}
          </PageRow>
        </>
      )}
    </SettingSection>
  );
}
