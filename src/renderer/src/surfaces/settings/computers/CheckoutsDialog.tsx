import { layoutWords } from "../../../lib/layoutWords";
import { useState } from "react";
import { checkoutLines, checkoutWords, cloneBlock, verbWords, withPick, type CheckoutProject, type CheckoutsList } from "@server/shared/checkouts";
import type { CloneAllResult } from "@server/shared/wireSchemas";
import { PageEmpty, PageRow } from "../../../components/page";
import { SettingSwitch } from "../../../components/setting-switch";
import { BusyLabel, Button } from "../../../components/ui/button";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { LOCAL_ENVIRONMENT_ID, registry } from "../../../lib/connection";
import { useHostRead } from "../../../lib/connection/hostRead";
import { useCheckoutsFact, useHostFactsFeed } from "../../../lib/hostFacts";
import { refusalWords } from "../../../lib/settingsHome";
import { hostRequest, useHost } from "../parts/hostRpc";
import { cloneError, cloneFailures } from "./cloneResult";
import { SectionRead } from "./read";

/**
 * A computer's checkouts (L4; docs/agents/one-project-across-hosts.md "Checkouts on each computer"): every linked
 * project the box lists, each with its checkout there and a switch for his pick, which the box keeps; Clone makes the
 * picked ones it lacks and Pull fast-forwards the picked ones behind, both run on that computer. A project no computer
 * can clone (no GitHub repo on record, not a git project) says so on its line and is left out of Clone. The lines follow
 * its facts, which it sends once a round or a press moved them.
 */
export function CheckoutsDialog({ environmentId, name, onClose }: { environmentId: string; name: string; onClose: () => void }) {
  useHostFactsFeed();
  const link = registry.primary();
  const read = useHostRead<CheckoutsList>(link, () => link.request<CheckoutsList>("checkouts.list", {}), "checkouts-list");
  return (
    <Modal onClose={onClose} title="Checkouts" description={name} size="md">
      <SectionRead read={read} computer={LOCAL_ENVIRONMENT_ID} rows={[{ description: true, control: "switch" }, { description: true, control: "switch" }]}>
        {(list) => <CheckoutsBody list={list} environmentId={environmentId} onList={read.set} />}
      </SectionRead>
    </Modal>
  );
}

function CheckoutsBody({ list, environmentId, onList }: { list: CheckoutsList; environmentId: string; onList: (list: CheckoutsList) => void }) {
  const fact = useCheckoutsFact(environmentId);
  const [busy, setBusy] = useState<"clone" | "pull" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const view = checkoutLines(list, environmentId, null, fact);
  // A key without the right sees the lines alone: the pick needs admin here, Clone and Pull operate there.
  const may = { pick: useHost(LOCAL_ENVIRONMENT_ID).may("checkouts.pick.set"), act: useHost(environmentId).may("checkouts.pull") };
  const link = registry.primary();
  // One line a repo where the repo is the project: its switch is every row's under it.
  const lines = layoutWords().repoIsProject ? byRepo(view.lines) : view.lines.map((line) => ({ ...line, ids: [line.project.projectLinkId] }));
  const pick = async (ids: readonly string[], on: boolean): Promise<void> => {
    setError(null);
    try {
      onList(await link.request<CheckoutsList>("checkouts.pick.set", { host: environmentId, projects: picked(list, environmentId, ids, on) }));
    } catch (err) {
      setError(refusalWords(err));
      throw err;
    }
  };
  const run = async (kind: "clone" | "pull"): Promise<void> => {
    setBusy(kind);
    setError(null);
    setError(await (kind === "clone" ? cloneThere(environmentId, view.clone) : pullThere(environmentId, view.pull.map((r) => r.project))));
    setBusy(null);
  };
  if (list.projects.length === 0)
    return (
      <ModalBody>
        <PageEmpty>No project is linked across computers yet</PageEmpty>
      </ModalBody>
    );
  const verbs = may.act && (view.clone.length > 0 || view.pull.length > 0);
  return (
    <>
      <ModalBody className="gap-0 py-2">
        {lines.map((line) => (
          <PageRow
            key={line.project.projectLinkId}
            data-checkout={line.project.projectLinkId}
            title={<span className="block truncate">{line.project.name}</span>}
            description={fact ? checkoutWords(line.row, cloneBlock(line.project)) : "Not read yet"}
          >
            <SettingSwitch label={`Keep ${line.project.name} here`} on={line.kept} disabled={busy !== null || !may.pick} onChange={(on) => pick(line.ids, on)} />
          </PageRow>
        ))}
        {error ? (
          <div className="pt-2">
            <ErrorLine error={error} />
          </div>
        ) : null}
      </ModalBody>
      {verbs ? (
        <DialogFooter>
          {view.clone.length > 0 ? (
            <Button variant={view.pull.length > 0 ? "secondary" : "default"} disabled={busy !== null || !fact} onClick={() => void run("clone")}>
              <BusyLabel busy={busy === "clone"} label={verbWords("Clone", view.clone.map((p) => p.name))} />
            </Button>
          ) : null}
          {view.pull.length > 0 ? (
            <Button disabled={busy !== null} onClick={() => void run("pull")}>
              <BusyLabel busy={busy === "pull"} label={verbWords("Pull", view.pull.map((r) => r.name))} />
            </Button>
          ) : null}
        </DialogFooter>
      ) : null}
    </>
  );
}

type Line = ReturnType<typeof checkoutLines>["lines"][number];
/** The lines of one repo as one, by its folder's name: the row at its root speaks for it. */
function byRepo(lines: readonly Line[]): (Line & { ids: string[] })[] {
  const repos = new Map<string, Line[]>();
  for (const line of lines) repos.set(line.project.workspaceLinkId, [...(repos.get(line.project.workspaceLinkId) ?? []), line]);
  return [...repos.values()].map((rows) => {
    const lead = rows.find((r) => r.row && r.project.mode === "local") ?? rows.find((r) => r.row) ?? rows[0]!;
    const name = lead.project.callerWorkspacePath.split(/[\\/]+/).filter(Boolean).at(-1) ?? lead.project.name;
    return { ...lead, project: { ...lead.project, name }, kept: rows.some((r) => r.kept), ids: rows.map((r) => r.project.projectLinkId) };
  });
}

const picked = (list: CheckoutsList, host: string, ids: readonly string[], on: boolean): string[] =>
  ids.reduce((at, id) => ({ ...at, picks: { ...at.picks, [host]: withPick(at, host, id, on) } }), list).picks[host] ?? [];

/** Clone there the picked projects it lacks; null when each was made, else the notes of those that were not. */
async function cloneThere(environmentId: string, projects: CheckoutProject[]): Promise<string | null> {
  try {
    const done = await hostRequest<CloneAllResult>(environmentId, "project.cloneAll", { projects });
    return cloneFailures(done);
  } catch (err) {
    return cloneError(err);
  }
}

/** Pull there each project in turn, fast-forward only; the first refusal stops the rest and is said. */
async function pullThere(environmentId: string, projects: string[]): Promise<string | null> {
  try {
    for (const project of projects) await hostRequest(environmentId, "checkouts.pull", { project });
    return null;
  } catch (err) {
    return refusalWords(err);
  }
}
