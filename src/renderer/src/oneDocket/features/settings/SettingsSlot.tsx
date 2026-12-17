import { useEffect, useState, useSyncExternalStore } from "react";
import { keyOf } from "@shared/oneDocket/identity";
import { IconButton } from "../../../chrome/TitleBar";
import { Settings, ArrowDownLong, ArrowUpLong, ChevronRight, ChevronLeft } from "../../../chrome/icons";
import { dayTime } from "../../../lib/duration";
import { Boundary } from "../../frame/Mount";
import { PageEmpty, PageError, PageRow, PageSection } from "../../../components/page";
import { Button } from "../../../components/ui/button";
import { JobSector } from "./SectorPicker";
import type { FramePorts } from "../../ports";
import type { CatalogSnapshot } from "../catalog/types";
import { catalogSyncOf, importCatalog, type CatalogSync } from "../catalogSync/client";
import { registerManager } from "./launcher";
import { reorder, same, newProjects, unbound, type Row } from "./model";
import { Editor, type Edit, type Context } from "./Editor";
import { Access } from "./Access";
import { useChanges } from "./useChanges";

export function SettingsSlot({ ports }: { ports: FramePorts }) {
  const catalog = ports.catalog;
  const sync = catalogSyncOf(ports.catalogSync);
  useEffect(
    () =>
      registerManager(
        <Boundary fallback={<PageError>Use the original workspace settings.</PageError>}>
          <Manager sync={sync} catalog={catalog} />
        </Boundary>,
      ),
    [sync, catalog],
  );
  return (
    <IconButton label="Settings" onClick={() => ports.navigate({ version: 1, kind: "utility", utility: "settings" })}>
      <Settings />
    </IconButton>
  );
}

const idle = () => () => {};
export function Manager({ sync, catalog }: { sync: CatalogSync | null; catalog: FramePorts["catalog"] }) {
  const snapshot = useSyncExternalStore(catalog?.subscribe ?? idle, () => catalog?.getSnapshot()) as CatalogSnapshot | undefined;
  const layout = useSyncExternalStore(sync?.subscribe ?? idle, () => sync?.getSnapshot());
  const status = useSyncExternalStore(sync?.subscribe ?? idle, () => sync?.getStatus());
  const [waiting, setWaiting] = useState(false);
  const mismatch = !!layout && (layout.revision || null) !== snapshot?.revision;
  useEffect(() => {
    if (!mismatch) {
      setWaiting(false);
      return;
    }
    const timer = setTimeout(() => setWaiting(true), 500);
    return () => clearTimeout(timer);
  }, [mismatch]);
  const writable = !!(
    status?.state === "ready" &&
    layout &&
    snapshot &&
    (layout.revision || null) === snapshot.revision &&
    (!status.pending || status.error)
  );
  const message =
    status?.state === "offline"
      ? "The box is offline." + (status.asOf ? " Last updated " + dayTime(status.asOf) + "." : "")
      : status?.state === "loading"
        ? "Waiting for the box…"
        : status?.state === "denied"
          ? "Only the box owner can edit this list."
          : !layout || !snapshot?.repos
            ? "Shared settings are unavailable. Use the original workspace settings."
            : mismatch && waiting
              ? "Waiting for the workspace list to match the box."
              : "";
  return (
    <div className="one-manager flex min-w-0 flex-col gap-6 text-[13px] [overflow-wrap:anywhere]">
      {message && (
        <PageRow title="Shared list is read only" description={message}>
          {status?.state === "offline" && (
            <Button size="sm" variant="ghost" onClick={() => void sync?.refresh()}>
              Retry
            </Button>
          )}
        </PageRow>
      )}
      {snapshot?.repos && layout && sync ? (
        <List {...{ sync, layout, snapshot, writable }} />
      ) : (
        snapshot?.workspaces.map((w) => <PageRow key={keyOf(w.key)} title={w.label} />)
      )}
    </div>
  );
}

function List(props: Context) {
  const { sync, layout, snapshot, writable } = props;
  const actions = useChanges(sync, layout, writable);
  const [selected, select] = useState("");
  const [edit, setEdit] = useState<Edit | null>(null);
  const current = layout.workspaces.find((w) => keyOf(w.key) === selected);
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
          <PageRow title="Set up shared workspaces" description="Copy names, order and repo assignments to the box. Access stays the same.">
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
          {!!extras.length && (
            <PageSection title="Included in setup">
              {extras.map((w) => (
                <PageRow
                  key={keyOf(w.key)}
                  title={w.label}
                  description={w.copies.map((c) => snapshot.hosts.find((h) => h.host === c.host)?.name ?? c.host).join(", ")}
                />
              ))}
            </PageSection>
          )}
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
            title={<span className="font-semibold">{current.label}</span>}
            description={
              <>
                {current.archived && <span className="block">Archived</span>}
                <span className="block">{describeRepos(snapshot)(current).text}</span>
              </>
            }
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
          {job && (
            <PageSection title="LifeOS">
              {job.sector ? <JobSector key={job.environmentId} environmentId={job.environmentId} sector={job.sector} /> : <PageRow title="No sector" />}
            </PageSection>
          )}
          <Access key={selected} snapshot={snapshot} workspace={current} />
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
                  description={w.copies.map((c) => snapshot.hosts.find((h) => h.host === c.host)?.name ?? c.host).join(", ")}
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
    let named = false;
    const text = (
      row.repoKeys
        ?.map((k) => {
          const repo = repos.get(keyOf(k));
          if (!repo) return "Unavailable repo";
          if (source && same(source, k)) {
            named ||= repo.copies.some(copy => copy.host === row.defaultHost);
            const computers = repo.copies.map((c) => hosts.get(c.host) ?? c.host);
            return (row.label === repo.label ? "Repository" : repo.label) + " on " + computers.join(", ");
          }
          return repo.label;
        })
        .join(", ") || (row.archived ? "no repositories" : "No repositories")
    );
    return { text, named };
  };
}

function Rows({
  layout,
  snapshot,
  rows,
  actions,
  open,
}: { rows: Row[]; actions: ReturnType<typeof useChanges>; open: (row: Row) => void } & Context) {
  const describe = describeRepos(snapshot);
  return rows.map((row, i) => {
    const project = "workspaceKey" in row;
    const move = (j: number, button: HTMLButtonElement) => {
      if (actions.blocked || !rows[j]) return;
      void actions.save(reorder(layout, row, rows[j]), () => {
        requestAnimationFrame(() => {
          if (document.activeElement !== document.body && document.activeElement !== button) return;
          const target = j === 0 ? button.nextElementSibling : j === rows.length - 1 ? button.previousElementSibling : button;
          if (target instanceof HTMLButtonElement) target.focus();
        });
      });
    };
    const { text, named } = describe(row);
    const host = !named && row.defaultHost && (snapshot.hosts.find((h) => h.host === row.defaultHost)?.name ?? "Unavailable computer");
    return (
      <PageRow
        key={keyOf(row.key)}
        title={row.label}
        description={[row.archived && "Archived", text, host].filter(Boolean).join(", ")}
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
          onClick={(e) => move(i - 1, e.currentTarget)}
        >
          <ArrowUpLong />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={actions.blocked || i === rows.length - 1}
          aria-label={"Move " + row.label + " down"}
          onClick={(e) => move(i + 1, e.currentTarget)}
        >
          <ArrowDownLong />
        </Button>
        <ChevronRight aria-hidden className="size-3.5 text-muted-foreground" />
      </PageRow>
    );
  });
}
