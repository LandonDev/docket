import { useEffect, useRef, useState, type ReactNode } from "react";
import { deletesLine } from "@shared/work/deletes";
import { ConfirmDialog } from "../../chrome/ConfirmDialog";
import { useWorkspaces } from "../../lib/tcserver/workspaces";
import { inWords } from "../../lib/settings/workWords";
import { WORK_CHATS_KEY } from "./model";
import type { OutboxItem } from "@shared/contract-work-outbox";
import { NEVER_AUTO_KINDS } from "@shared/work";
import { registry } from "../../lib/connection";
import { loadToast } from "../../components/ui/toaster";
import { pressFailWords } from "./failWords";
import { readAuto, setAutoApprove, useAutoApprove, useAutoRead, type HostItem } from "./store";

/**
 * His "Approve everything automatically" for one job, offered where the cards appear (docs/agents/work-outbox.md
 * "Approve everything automatically"): a thread's request card and a held item's Send menu, beside its home in the
 * job's Settings (`AutoRow`). One question for all three, in plain words: what goes from now on, how much waits now,
 * and what of it deletes. Only his press reaches the host (`work.outbox.setAuto`, `mustBePerson`).
 */

/** What the switch lets go as it comes on, as the host does it (`Outbox.autoWaiting`): held and live, not scheduled, and never a kind only his own press releases. */
const goesWithAuto = (i: Pick<OutboxItem, "state" | "scheduledFor" | "kind">): boolean => (i.state === "held" || i.state === "live") && i.scheduledFor === undefined && !NEVER_AUTO_KINDS.includes(i.kind);

/**
 * What goes the moment it is on: the job's own waiting list, read from its host at the press (the list the switch
 * releases from), never from what this window happened to hold. The question shows it, and Turn on names each item
 * at the revision shown, so the host turns nothing on when anything else waits by then.
 */
export const readAutoWaiting = (environmentId: string, workspaceId: string): Promise<HostItem[]> =>
  registry
    .linkOf(environmentId)
    .request<{ items: OutboxItem[] }>("work.outbox.list", { show: "waiting", workspaceId, limit: 500 })
    .then(({ items }) => items.filter(goesWithAuto).map((i) => ({ ...i, environmentId })));

/** The one question before it turns on. `waiting`: what goes at once, counted when the question opened. */
export function AutoConfirm({ environmentId, workspaceId, name, waiting, onClose }: { environmentId: string; workspaceId: string; name: string; waiting: readonly HostItem[]; onClose: (landed: boolean) => void }) {
  const deletes = deletesLine(waiting.map((i) => i.deletes));
  return (
    <ConfirmDialog
      title={`Approve everything in ${name} automatically?`}
      body={`Everything a thread holds in ${name} will go without asking you: mail, posts, file changes and deletions. ${waiting.length === 0 ? "Nothing will go now." : `${waiting.length} ${waiting.length === 1 ? "item" : "items"} waiting now will go.`}`}
      note={deletes ? <span data-auto-deletes className="text-destructive">{deletes}</span> : undefined}
      confirmLabel="Turn on"
      danger
      onCancel={() => onClose(false)}
      onConfirm={() => inWords(environmentId, async () => void (await setAutoApprove(environmentId, workspaceId, true, waiting)))}
      onDone={() => onClose(true)}
    />
  );
}

/**
 * The offer for one job: whether to show it (a job of a host that said the switch is off; never a Work Chat, never
 * while the answer is unknown), the job's name, the press that asks, and the question to mount.
 */
export function useAutoOffer(environmentId: string, workspaceId: string | null | undefined): { offered: boolean; name: string; /** the count is being read from the host: the press waits */ busy: boolean; ask: () => void; dialog: ReactNode } {
  const job = workspaceId && workspaceId !== WORK_CHATS_KEY ? workspaceId : "";
  const read = useAutoRead(environmentId);
  const on = useAutoApprove(environmentId, job);
  const name = useWorkspaces().find((w) => w.environmentId === environmentId && w.id === job)?.name ?? "";
  const [asking, setAsking] = useState<HostItem[] | null>(null);
  const reading = useRef(false);
  const [busy, setBusy] = useState(false);
  // Asked once per host, and only for a job this window knows by name: nothing is offered for one it cannot name.
  useEffect(() => {
    if (job && name && read === null) void readAuto(environmentId);
  }, [environmentId, job, name, read]);
  return {
    offered: !!job && !!name && read === "ok" && !on,
    name,
    busy,
    // When the host does not answer nothing is asked, since nothing could be counted.
    ask: () => {
      // One read a press: a second press while it is out starts none, so no answer opens the question twice.
      if (reading.current) return;
      reading.current = true;
      setBusy(true);
      void readAutoWaiting(environmentId, job)
        .then(setAsking, (err) => void loadToast().then((t) => t.error(pressFailWords(err, "The host did not answer, so nothing was asked"))))
        .finally(() => {
          reading.current = false;
          setBusy(false);
        });
    },
    dialog: asking ? <AutoConfirm environmentId={environmentId} workspaceId={job} name={name} waiting={asking} onClose={() => setAsking(null)} /> : null,
  };
}
