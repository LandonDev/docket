import { useEffect, useState, useSyncExternalStore } from "react";
import { keyOf } from "@shared/oneDocket/identity";
import { IconButton } from "../../../chrome/TitleBar";
import { Settings, ChevronDown, ChevronUp, ChevronRight, ChevronLeft } from "../../../chrome/icons";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { PageEmpty, PageError, PageRow, PageSection } from "../../../components/page";
import { Button } from "../../../components/ui/button";
import { sectorName, SECTORS } from "../../../work/shell/actions";
import type { FramePorts } from "../../ports";
import type { CatalogSnapshot } from "../catalog/types";
import { catalogSyncOf, importCatalog, type CatalogSync } from "../catalogSync/client";
import { registerManager } from "./launcher";
import { reorder, same, newProjects, unbound, type Row } from "./model";
import { Editor, type Edit, type Context } from "./Editor";
import { Access } from "./Access";
import { useChanges, type Changes } from "./useChanges";

export function SettingsSlot({ ports }: { ports: FramePorts }) {
  const [open, setOpen] = useState(false);
  useEffect(() => registerManager(() => setOpen(true)), []);
  const sync = catalogSyncOf(ports.catalogSync);
  return (
    <>
      <IconButton label="Settings" onClick={() => ports.navigate({ version: 1, kind: "utility", utility: "settings" })}>
        <Settings />
      </IconButton>
      {open && <Manager sync={sync} catalog={ports.catalog} close={() => setOpen(false)} />}
    </>
  );
}

const idle = () => () => {};
export function Manager({ sync, catalog, close }: { sync: CatalogSync | null; catalog: FramePorts["catalog"]; close: () => void }) {
  const snapshot = useSyncExternalStore(catalog?.subscribe ?? idle, () => catalog?.getSnapshot()) as CatalogSnapshot | undefined;
  const layout = useSyncExternalStore(sync?.subscribe ?? idle, () => sync?.getSnapshot());
  const status = useSyncExternalStore(sync?.subscribe ?? idle, () => sync?.getStatus());
  const [busy, setBusy] = useState(false);
  const writable = !!(
    status?.state === "ready" &&
    layout &&
    snapshot &&
    (layout.revision || null) === snapshot.revision &&
    (!status.pending || status.error)
  );
  const message =
    status?.state === "offline"
      ? "The box is offline." + (status.asOf ? " Last updated " + new Date(status.asOf).toLocaleString() + "." : "")
      : status?.state === "loading"
        ? "Waiting for the box…"
        : status?.state === "denied"
          ? "Only the box owner can edit this list."
          : !layout || !snapshot?.repos
            ? "Shared settings are unavailable. Use the original workspace settings."
            : (layout.revision || null) !== snapshot.revision
              ? "Waiting for the workspace list to match the box."
              : "";
  return (
    <Modal title="Manage workspaces" className="data-[nested-dialog-open]:invisible" busy={busy} onClose={close}>
      <ModalBody className="gap-5 text-[13px] [overflow-wrap:anywhere]">
        {message && (
          <PageRow title="Read only" description={message}>
            {status?.state === "offline" && (
              <Button size="sm" variant="ghost" onClick={() => void sync?.refresh()}>
                Retry
              </Button>
            )}
          </PageRow>
        )}
        {snapshot?.repos && layout && sync ? (
          <List {...{ sync, layout, snapshot, writable, setBusy }} />
        ) : (
          snapshot?.workspaces.map((w) => <PageRow key={keyOf(w.key)} title={w.label} />)
        )}
      </ModalBody>
    </Modal>
  );
}

function List(props: Context & { setBusy: (busy: boolean) => void }) {
  const { sync, layout, snapshot, writable, setBusy } = props;
  const actions = useChanges(sync, layout, writable);
  const [selected, select] = useState("");
  const [edit, setEdit] = useState<Edit | null>(null);
  const current = layout.workspaces.find((w) => keyOf(w.key) === selected);
  useEffect(() => {
    setBusy(actions.busy);
    return () => setBusy(false);
  }, [actions.busy, setBusy]);
  const change = (id: string) => {
    select(id);
    actions.clear();
  };
  const blocked = actions.blocked;
  const extras = unbound(snapshot);
  const projects = current && layout.projects.filter((p) => same(p.workspaceKey, current.key));
  const additions = current ? newProjects(layout, snapshot, current) : [];
  const job = current && snapshot.workspaces.find((w) => same(w.key, current.key))?.copies.find((c) => c.kind === "work");
  return (
    <>
      {actions.error && (
        <PageError
          action={
            actions.retry && (
              <Button size="sm" variant="ghost" disabled={!writable || actions.busy} onClick={actions.retry}>
                Retry
              </Button>
            )
          }
        >
          {actions.error}
        </PageError>
      )}
      {!layout.revision ? (
        <>
          <PageRow
            title="Set up shared workspaces"
            description="Copy names, order and repo assignments to the box. Folders, access and original settings stay as they are."
          >
            <Button
              size="sm"
              disabled={blocked}
              onClick={() => {
                void actions.save(() => importCatalog(snapshot));
              }}
            >
              Set up
            </Button>
          </PageRow>
          <PageSection title="On your computers">
            {extras.map((w) => (
              <PageRow key={keyOf(w.key)} title={w.label} />
            ))}
          </PageSection>
        </>
      ) : current && projects ? (
        <>
          <div className="-mb-4">
            <Button className="-ms-2" size="sm" variant="ghost" disabled={!!actions.retry || actions.busy} onClick={() => change("")}>
              <ChevronLeft />
              All workspaces
            </Button>
          </div>
          <PageRow
            title={current.label}
            description={[
              current.archived && "Archived",
              job &&
                (job.sector
                  ? SECTORS.includes(job.sector)
                    ? sectorName(job.sector) + " sector"
                    : "Unavailable sector (" + job.sector + ")"
                  : "No sector"),
              describeRepos(snapshot)(current),
            ]
              .filter(Boolean)
              .join(", ")}
          >
            <Button size="sm" variant="ghost" disabled={blocked} onClick={() => setEdit({ row: current })}>
              Edit workspace…
            </Button>
          </PageRow>
          <PageSection
            title="Projects"
            action={
              <Button variant="ghost" size="sm" disabled={blocked || !!current.archived} onClick={() => setEdit({ parent: current })}>
                New project…
              </Button>
            }
          >
            <Rows {...props} actions={actions} rows={projects} open={(row) => setEdit({ row })} />
            {!projects.length && <PageEmpty>No projects yet</PageEmpty>}
          </PageSection>
          {!!additions.length && (
            <PageSection title="On your computers">
              {additions.map((add) => (
                <PageRow key={keyOf(add.source!)} title={add.label}>
                  <Button variant="ghost" size="sm" disabled={blocked} onClick={() => void actions.save(add)}>
                    Add
                  </Button>
                </PageRow>
              ))}
            </PageSection>
          )}
          <Access key={selected} {...props} workspace={current} writable={!blocked} />
        </>
      ) : (
        <>
          <PageSection
            title="Workspaces"
            action={
              <Button size="sm" variant="ghost" disabled={blocked} onClick={() => setEdit({ create: true })}>
                New workspace…
              </Button>
            }
          >
            <Rows {...props} actions={actions} rows={layout.workspaces} open={(row) => change(keyOf(row.key))} />
            {!layout.workspaces.length && <PageEmpty>Create a workspace to group projects and repos.</PageEmpty>}
          </PageSection>
          {!!extras.length && (
            <PageSection title="On your computers" description="Add an existing workspace to the shared list.">
              {extras.map((w) => (
                <PageRow
                  key={keyOf(w.key)}
                  title={w.label}
                  description={w.copies.map((c) => snapshot.hosts.find((h) => h.host === c.host)?.name).join(", ")}
                >
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={blocked}
                    onClick={() => {
                      const k = w.key;
                      if (k[0] !== "workspace") void actions.save({ type: "workspace.create", label: w.label, source: [...k] });
                    }}
                  >
                    Add
                  </Button>
                </PageRow>
              ))}
            </PageSection>
          )}
        </>
      )}
      {edit && <Editor {...props} edit={edit} close={() => setEdit(null)} select={select} />}
    </>
  );
}

function describeRepos(snapshot: CatalogSnapshot) {
  const repos = new Map(snapshot.repos.map((repo) => [keyOf(repo.key), repo]));
  const sources = new Map(snapshot.aliases.map((a) => [keyOf(a.key), a.source]));
  const hosts = new Map(snapshot.hosts.map((h) => [h.host, h.name]));
  return (row: Row) => {
    const source = sources.get(keyOf(row.key));
    return (
      row.repoKeys
        ?.map((k) => {
          const repo = repos.get(keyOf(k));
          if (!repo) return "Unavailable repo";
          if (source && same(source, k)) {
            const computers = repo.copies.map((c) => hosts.get(c.host) ?? c.host);
            return (row.label === repo.label ? "Repository" : repo.label) + " on " + computers.join(", ");
          }
          return repo.label;
        })
        .join(", ") || "No repositories"
    );
  };
}

function Rows({ layout, snapshot, rows, actions, open }: { rows: Row[]; actions: Changes; open: (row: Row) => void } & Context) {
  const describe = describeRepos(snapshot);
  return rows.map((row, i) => {
    const project = "workspaceKey" in row;
    const move = (j: number) => void actions.save(reorder(layout, row, rows[j]));
    const host = row.defaultHost && (snapshot.hosts.find((h) => h.host === row.defaultHost)?.name ?? "Unavailable computer");
    return (
      <PageRow
        key={keyOf(row.key)}
        title={row.label}
        description={[row.archived && "Archived", describe(row), host].filter(Boolean).join(", ")}
        onOpen={() => open(row)}
        openDisabled={project ? actions.blocked : actions.busy || !!actions.retry}
        openLabel={(project ? "Edit " : "Open ") + row.label}
        openTip={row.label}
      >
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={actions.blocked || i === 0}
          aria-label={"Move " + row.label + " up"}
          onClick={() => move(i - 1)}
        >
          <ChevronUp />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={actions.blocked || i === rows.length - 1}
          aria-label={"Move " + row.label + " down"}
          onClick={() => move(i + 1)}
        >
          <ChevronDown />
        </Button>
        <ChevronRight aria-hidden className="size-3.5 text-muted-foreground" />
      </PageRow>
    );
  });
}
