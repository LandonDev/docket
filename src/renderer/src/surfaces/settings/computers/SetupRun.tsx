import { useEffect, useState, type ReactNode } from "react";
import type { SetupStep } from "@server/shared/contract-devices";
import { runCount, runDone, runTitle, type RunRow, type SetupRun } from "@server/shared/setupRun";
import { PageRow } from "../../../components/page";
import { BusyLabel, Button } from "../../../components/ui/button";
import { StatusMark } from "../../../components/ui/status";
import { registry } from "../../../lib/connection";
import { useHostRead } from "../../../lib/connection/hostRead";
import { leaveSetup, onDevicesPush, readSetupRun } from "../../../lib/devicesClient";
import { refusalWords } from "../../../lib/settingsHome";
import { stepReasonWords } from "../../setup/setupFlow";
import { SettingSection } from "../parts/SettingRow";

/**
 * One checklist on both computers (src/shared/setupRun.ts; docs/agents/pc-setup.md "One checklist"): a row a step, its
 * title, its own line where the title says too little (the kind, what is missing, where to click), and its mark. A
 * failed row says its reason under the title. The computer's setup dialog draws these rows with its own presses
 * (Retry, Add folders…); the giver's page of that computer draws them as the box keeps them.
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
export function Setup({ envId }: { envId: string }) {
  const { run, reread } = useSetupRun(envId);
  return run ? <SetupView envId={envId} run={run} reread={reread} /> : null;
}

/** The section from a record in hand (its dom test draws it so). */
export function SetupView({ envId, run, reread }: { envId: string; run: SetupRun; reread: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
          {run.rows.map((row) => (
            <ChecklistRow key={row.step} row={row} giver={run.giver} />
          ))}
          <PageRow data-setup-leave="" title="Leave setup" error={error ?? undefined}>
            {verb}
          </PageRow>
        </>
      )}
    </SettingSection>
  );
}
