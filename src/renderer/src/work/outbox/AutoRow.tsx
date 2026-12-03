import { useEffect, useRef, useState } from "react";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { deletesLine } from "@shared/work/deletes";
import { ConfirmDialog } from "../../chrome/ConfirmDialog";
import { SettingSwitch } from "../../components/setting-switch";
import { SettingRow } from "../../surfaces/settings/parts/SettingRow";
import { useSaved } from "../../surfaces/settings/parts/useSaved";
import { inWords } from "../../lib/settings/workWords";
import { outboxNow, readAuto, setAutoApprove, useAutoApprove, useAutoRead, type HostItem } from "./store";
import { ReadFailure } from "../../surfaces/settings/parts/ReadFailure";
import { PageRowsSkeleton } from "../../components/page";

/**
 * His "Approve everything automatically" for one job (docs/agents/work-outbox.md "Approve everything automatically"),
 * its home in the job's Settings (`job.auto`): off by default; turning it on asks once, in plain words, what goes from
 * now on and how much waits now, with what of it deletes; turning it off is at once. Only his press reaches the host
 * (`work.outbox.setAuto`, `mustBePerson`).
 */
export function AutoRow({ workspace }: { workspace: WorkspaceMeta }) {
  const env = workspace.environmentId;
  const on = useAutoApprove(env, workspace.id);
  const read = useAutoRead(env);
  const saved = useSaved();
  // The switch's flip waits on the confirm: Turn on lands it, Cancel puts it back.
  const [asking, setAsking] = useState<HostItem[] | null>(null);
  const answer = useRef<((landed: boolean) => void) | null>(null);
  useEffect(() => void readAuto(env), [env]);
  const flip = (next: boolean): Promise<boolean> => {
    if (!next) return saved.run(() => inWords(env, async () => void (await setAutoApprove(env, workspace.id, false))));
    // What goes the moment it is on: this job's held items as the Outbox holds them now.
    setAsking(outboxNow().waiting.filter((i) => i.environmentId === env && i.workspaceId === workspace.id && (i.state === "held" || i.state === "live") && i.scheduledFor === undefined));
    return new Promise<boolean>((resolve) => (answer.current = resolve));
  };
  const close = (landed: boolean) => {
    answer.current?.(landed);
    answer.current = null;
    setAsking(null);
  };
  const deletes = asking ? deletesLine(asking.map((i) => i.deletes)) : "";
  // Not known is never shown as off: the row waits in its shape, and a failed read says so with Retry.
  if (read === null) return <PageRowsSkeleton rows={[{ description: true, control: "switch" }]} />;
  if (read === "failed") return <ReadFailure computer={env} error="The host did not answer." retry={() => void readAuto(env)} />;
  return (
    <>
      <SettingRow id="job.auto" saved={saved} description={on ? "Every act a thread holds here goes without asking you." : "Each act a thread holds here waits for your press."}>
        <SettingSwitch label="Approve everything automatically" on={on} onChange={flip} />
      </SettingRow>
      {asking ? (
        <ConfirmDialog
          title={`Approve everything in ${workspace.name} automatically?`}
          body={`Everything a thread holds in ${workspace.name} will go without asking you: mail, posts, file changes and deletions. ${asking.length === 0 ? "Nothing waits now." : `${asking.length} ${asking.length === 1 ? "item" : "items"} waiting now will go.`}`}
          note={deletes ? <span data-auto-deletes className="text-destructive">{deletes}</span> : undefined}
          confirmLabel="Turn on"
          danger
          onCancel={() => close(false)}
          onConfirm={() => inWords(env, async () => void (await setAutoApprove(env, workspace.id, true)))}
          onDone={() => close(true)}
        />
      ) : null}
    </>
  );
}
