import { useState } from "react";
import { useSectors } from "./useSectors";
import { workspaceAddress } from "@shared/oneDocket/identity";
import { Button } from "../../../components/ui/button";
import { PageEmpty, PageRow, PageSection, PageError } from "../../../components/page";
import { DialogFooter } from "../../../chrome/ConfirmDialog";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { linkMay } from "../../../lib/linkMay";
import { codeOfJob, codeToOffer, jobsOfCode } from "../../../work/links/model";
import { setWorkspaceLink } from "../../../work/links/useLinks";
import { SECTORS, linkSector, sectorName } from "../../../work/shell/actions";
import type { CatalogSnapshot, WorkspaceCopy } from "../catalog/types";
import { SectorPicker, sectorText, selectable, type Selection } from "./SectorPicker";
import { owner, same, type Workspace } from "./model";

import { useAction } from "./useChanges";

type Props = { snapshot: CatalogSnapshot; workspace: Workspace };
type Grant = { id: string; code: Parameters<typeof setWorkspaceLink>[1]; linked: boolean; location: string; impact: string };

function grants(snapshot: CatalogSnapshot, job: WorkspaceCopy): Grant[] {
  const linked = codeOfJob(snapshot.links, job);
  const copies = snapshot.repos.flatMap((r) => r.copies);
  const choices = codeToOffer(
    copies.filter((c) => !c.reason && owner(snapshot, c)),
    linked,
  );
  const name = (host: string) => snapshot.hosts.find((h) => h.host === host)?.name ?? host;
  const rows = linked.map((link) => {
    const host = snapshot.hosts.find((h) => h.host === link.codeHost);
    const code = {
      host: link.codeHost,
      workspaceId: link.codeWorkspaceId,
      environmentId: host?.environmentId ?? link.codeHost,
      name: link.codeName,
      linkId: link.codeLinkId,
    };
    const others = jobsOfCode(snapshot.links, code).filter((r) => r.workHost !== job.host || r.workWorkspaceId !== job.workspaceId);
    const own = copies.find((c) => c.host === code.host && c.workspaceId === code.workspaceId)?.sector;
    const after = others.length
      ? "Other links stay in place, including " + others.map((o) => o.workName).join(", ") + "."
      : own && SECTORS.includes(own)
        ? "With no other links, the repo uses its own sector, " + sectorName(own) + "."
        : "If this is the last link, the repo returns to its own sector settings.";
    return {
      id: JSON.stringify([link.id, link.madeAt]),
      code,
      linked: true,
      location: name(code.host),
      impact:
        "Threads lose permission to read or start threads through this link. Existing threads and repo membership stay in place. " + after,
    };
  });
  return [
    ...rows,
    ...choices.map((code) => ({
      id: workspaceAddress(code),
      code,
      linked: false,
      location: name(code.host),
      impact:
        "Threads on both sides can read and start threads across this link. The repo takes its LifeOS sectors from linked jobs. Membership stays the same.",
    })),
  ];
}

export function Access(props: Props) {
  const source = props.snapshot.workspaces.find((w) => same(w.key, props.workspace.key));
  const job = source?.copies.find((c) => c.kind === "work");
  const code = source?.copies.find((c) => c.kind === "code" && c.settingsHome);
  if (job) return <Links {...props} job={job} />;
  if (code && owner(props.snapshot, code)?.workEnabled) return <RepoSector key={workspaceAddress(code)} {...props} code={code} />;
  return null;
}

function Links({ snapshot, job, workspace }: Props & { job: WorkspaceCopy }) {
  const [review, setReview] = useState<Grant | null>(null);
  const host = owner(snapshot, job);
  const actions = useAction();
  const ready = host?.linksState === "online" && linkMay(job.environmentId, "work.links.set");
  const rows = grants(snapshot, job);
  const current = rows.find(
    (r) =>
      review &&
      r.id === review.id &&
      r.linked === review.linked &&
      r.code.host === review.code.host &&
      r.code.workspaceId === review.code.workspaceId &&
      r.code.linkId === review.code.linkId &&
      r.code.environmentId === review.code.environmentId &&
      r.code.name === review.code.name,
  );
  const close = () => {
    setReview(null);
    actions.clear();
  };
  return (
    <PageSection title="Access links" description={ready ? undefined : "Reconnect as the job’s owner to manage links."}>
      {!rows.length && <PageEmpty>No repos available</PageEmpty>}
      {rows.map((r) => (
        <PageRow key={r.id} title={r.code.name} description={r.location + (r.code.linkId ? " (all linked copies)" : "")}>
          <Button
            size="sm"
            variant="ghost"
            disabled={!ready || actions.busy}
            aria-label={(r.linked ? "Unlink " : "Link ") + r.code.name + " on " + r.location}
            onClick={() => setReview(r)}
          >
            {r.linked ? "Unlink…" : "Link…"}
          </Button>
        </PageRow>
      ))}
      {review && (
        <Modal title={review.linked ? "Unlink repository?" : "Link repository?"} onClose={close} busy={actions.busy} size="sm">
          <ModalBody>
            <p className="break-words">
              {workspace.label}
              {workspace.label !== job.name && " (" + job.name + ")"} on {host?.name ?? job.host} and {review.code.name} on{" "}
              {review.location}
              {review.code.linkId && " (all linked copies)"}
            </p>
            <p>{current?.impact ?? review.impact}</p>
            {!actions.busy && !actions.closing && (!current || !ready) && <PageError>The link changed. Check the latest list.</PageError>}
            {actions.error && <PageError>{actions.error}</PageError>}
          </ModalBody>
          <OwnerFooter
            actions={actions}
            close={close}
            label={review.linked ? "Unlink" : "Link"}
            disabled={!ready || !current}
            apply={() => setWorkspaceLink({ environmentId: job.environmentId, id: job.workspaceId }, review.code, !review.linked)}
          />
        </Modal>
      )}
    </PageSection>
  );
}

function RepoSector({ code, snapshot }: Props & { code: WorkspaceCopy }) {
  const [picking, setPicking] = useState<{ from: string | null } | null>(null);
  const [selection, setValue] = useState<Selection>({ key: null });
  const value = selection.key;
  const directory = useSectors(code.environmentId);
  const actions = useAction();
  const jobs = jobsOfCode(snapshot.links, code);
  const host = owner(snapshot, code);
  const sector = code.sector;
  const supported = !sector || SECTORS.includes(sector) || directory.data?.rows.some(r => r.key === sector) === true;
  const canLink =
    !jobs.length && supported && !code.reason && host?.linksState === "online" && linkMay(code.environmentId, "work.lifeos.link");
  const close = () => {
    setPicking(null);
    actions.clear();
  };
  return (
    <PageSection title="LifeOS">
      {jobs.length ? (
        <PageRow title="Linked jobs" description={jobs.map((j) => j.workName).join(", ") + ". Manage links in each job."} />
      ) : (
        <PageRow
          title={sector ? sectorText(directory, sector) : "No sector"}
          description={host?.name}
        >
          <Button
            variant="ghost"
            size="sm"
            disabled={!canLink || actions.busy}
            onClick={() => {
              setValue({ key: sector ?? null, account: directory.account });
              setPicking({ from: sector ?? null });
            }}
          >
            Change sector…
          </Button>
        </PageRow>
      )}
      {picking && (
        <Modal
          title="Change sector"
          description={code.name}
          size="sm"
          className="data-[nested-dialog-open]:invisible"
          busy={actions.busy}
          onClose={close}
        >
          <ModalBody>
            {!actions.busy && !actions.closing && (!canLink || picking.from !== (sector ?? null)) && (
              <PageError>Access changed. Reopen the sector picker to review it.</PageError>
            )}
            <SectorPicker
              environmentId={code.environmentId}
              value={value}
              onChange={setValue}
              directory={directory}
              disabled={!canLink || actions.busy || actions.closing}
            />
            {value !== (sector ?? null) && selectable(directory, selection) && (
              <p className="break-words text-[13px]">
                {sector && "This removes the repo’s own access to " + sectorText(directory, sector) + ". "}
                {value && "Its threads can read and draft in " + sectorText(directory, value) + ". "}Existing threads stay in place.
              </p>
            )}
            {actions.error && <PageError>{actions.error}</PageError>}
          </ModalBody>
          <OwnerFooter
            actions={actions}
            close={close}
            label={value ? "Link sector" : "Unlink sector"}
            disabled={!canLink || !selectable(directory, selection) || value === (sector ?? null) || picking.from !== (sector ?? null)}
            apply={() => {
              const target = { environmentId: code.environmentId, id: code.workspaceId };
              return selection.account ? linkSector(target, value, { account: selection.account, expectedSector: picking.from }) : linkSector(target, value);
            }}
          />
        </Modal>
      )}
    </PageSection>
  );
}

function OwnerFooter({
  actions,
  close,
  label,
  apply,
  disabled,
}: {
  actions: ReturnType<typeof useAction>;
  close: () => void;
  label: string;
  apply: () => Promise<unknown>;
  disabled: boolean;
}) {
  const exit = useModalClose()!;
  return (
    <DialogFooter
      pending={actions.busy}
      onCancel={close}
      confirmLabel={label}
      disabled={disabled || actions.busy || actions.closing}
      onConfirm={() =>
        void actions.run(async () => {
          await apply();
          actions.finish();
          exit(close);
        })
      }
    />
  );
}
