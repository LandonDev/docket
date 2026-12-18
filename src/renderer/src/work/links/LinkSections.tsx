import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { EveryThreadAnswer, WorkspaceLink } from "@shared/contract-work-links";
import { confirmAction } from "../../chrome/confirmQueue";
import { HostGlyph } from "../../chrome/HostGlyph";
import { SectorDot, WorkspaceGlyph, workspaceLook } from "../../chrome/WorkspaceGlyph";
import { PageEmpty, PageError, PageRow, PageRowsSkeleton } from "../../components/page";
import { SettingSwitch } from "../../components/setting-switch";
import { BusyLabel, Button } from "../../components/ui/button";
import { registry } from "../../lib/connection";
import { aliasKeys } from "../../lib/linkedRail";
import { useLinkMay } from "../../lib/linkMay";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { useWorkspaceCatalog, useWorkspaces } from "../../lib/tcserver/workspaces";
import { SectionRead } from "../../surfaces/settings/computers/read";
import { SettingRow, SettingSection } from "../../surfaces/settings/parts/SettingRow";
import { useSaved } from "../../surfaces/settings/parts/useSaved";
import { settingTitle } from "../../lib/settings/map";
import { useCodeWorkspaces } from "../tasks/CodeThreadDialog";
import { hostIdOfLink, linkIdOfHost } from "../shell/actions";
import { LinkDialog, refusedWords, type LinkChoice } from "./LinkDialog";
import { codeOfJob, codeToOffer, jobsOfCode, jobsToOffer, type LinkPlace } from "./model";
import { setWorkspaceLink, useLinkPlace, useLinks, useLocalHost } from "./useLinks";

/**
 * The two places he links workspaces (docs/agents/workspace-links.md "Where he makes it"): a job's page lists its
 * code workspaces, a code workspace's page its jobs. Each row unlinks; the heading's button opens the picker.
 */

/** The code workspaces the rail lists, as the picker offers them. */
function useCodeChoices(): LinkChoice[] {
  const rows = useCodeWorkspaces();
  const { workspaces } = useWorkspaceCatalog();
  const local = useLocalHost();
  return useMemo(
    () =>
      local === undefined
        ? []
        : rows.map((w) => ({ kind: "code" as const, environmentId: w.environmentId, host: hostIdOfLink(w.environmentId, local), workspaceId: w.id, linkId: workspaces.find((x) => x.id === w.id)?.linkId ?? null, name: w.name })),
    [rows, workspaces, local],
  );
}

/** Every job the window knows, as the picker offers them. */
function useJobChoices(): LinkChoice[] {
  const workspaces = useWorkspaces();
  const local = useLocalHost();
  return useMemo(
    () =>
      local === undefined
        ? []
        : workspaces
            .filter((w) => w.kind === "work")
            .map((w) => ({ kind: "work" as const, environmentId: w.environmentId, host: hostIdOfLink(w.environmentId, local), workspaceId: w.id, name: w.name, sector: w.sector ?? null })),
    [workspaces, local],
  );
}

/** "The box did not answer; links made there may not show here yet." */
export function unreachedWords(names: readonly string[]): string {
  const who = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `${who} did not answer; links made there may not show here yet.`;
}

/** The line's Retry: it spins until the read it asked settles. */
function RetryLinks({ retry }: { retry: () => Promise<void> }) {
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

/** One linked workspace: its glyph, its name, its host where the window knows two, and Unlink. */
function LinkedRow({ media, name, host, may, onUnlink, ...data }: { media: ReactNode; name: string; host: string | null; may: boolean; onUnlink: () => Promise<void> } & Record<`data-${string}`, string>) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unlink = async (): Promise<void> => {
    setPending(true);
    setError(null);
    const failed = await onUnlink().then(() => null, refusedWords);
    if (failed === null) return;
    setError(failed);
    setPending(false);
  };
  return (
    <PageRow
      {...data}
      media={media}
      title={
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate">{name}</span>
          <HostGlyph environmentId={host} />
        </span>
      }
      error={error ?? undefined}
    >
      {may ? (
        <Button variant="ghost" size="sm" disabled={pending} onClick={() => void unlink()}>
          Unlink
        </Button>
      ) : null}
    </PageRow>
  );
}

/** A job's page: Linked code workspaces. */
export function JobCodeSection({ workspace }: { workspace: WorkspaceMeta }) {
  const env = workspace.environmentId;
  const place = useLinkPlace(workspace);
  const read = useLinks(env);
  const may = useLinkMay(env, "work.links.set");
  const choices = useCodeChoices();
  const local = useLocalHost();
  const { workspaces } = useWorkspaceCatalog();
  const keyOf = useMemo(() => aliasKeys(workspaces).workspaceId, [workspaces]);
  const [picking, setPicking] = useState(false);
  const linked = read.value && place ? codeOfJob(read.value, place) : [];
  const codeOf = (row: WorkspaceLink): LinkChoice => {
    const environmentId = linkIdOfHost(row.codeHost, local ?? null) ?? row.codeHost;
    return { kind: "code", environmentId, host: row.codeHost, workspaceId: row.codeWorkspaceId, linkId: row.codeLinkId, name: row.codeName };
  };
  const add = may ? (
    <Button variant="ghost" size="sm" onClick={() => setPicking(true)}>
      Link a code workspace…
    </Button>
  ) : null;
  return (
    <SettingSection of="job.code" action={add}>
      <SectionRead read={read} computer={env} rows={1}>
        {() =>
          linked.length ? (
            linked.map((row) => {
              const code = codeOf(row);
              const key = keyOf(row.codeWorkspaceId);
              const look = workspaceLook(key);
              return (
                <LinkedRow
                  key={row.id}
                  data-linked-code={row.codeWorkspaceId}
                  media={<WorkspaceGlyph logoPath={look.logoPath} mascotName={look.mascotName} color={look.color} projectKey={key} workspaceId={row.codeWorkspaceId} className="size-3.5 shrink-0" mascotClassName="size-3 shrink-0" />}
                  name={row.codeName}
                  host={code.environmentId}
                  may={may}
                  onUnlink={async () => { await setWorkspaceLink(workspace, code, false); }}
                />
              );
            })
          ) : (
            <PageEmpty>No code workspaces</PageEmpty>
          )
        }
      </SectionRead>
      {picking ? (
        <LinkDialog
          title="Link a code workspace"
          description={workspace.name}
          choices={codeToOffer(choices, linked)}
          empty="Every code workspace is linked"
          onLink={async (code) => { await setWorkspaceLink(workspace, code, true); }}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </SettingSection>
  );
}

/**
 * A code workspace's Jobs: its linked jobs, each with Unlink, and Link to a job…; with no link the sector row it
 * had (`children`) stands under them. Its links live on each job's computer: a press goes there.
 */
export function CodeJobsSection({ workspace, children }: { workspace: WorkspaceMeta; children?: ReactNode }) {
  const env = workspace.environmentId;
  const place = useLinkPlace(workspace);
  const read = useLinks(env, { refresh: true });
  const choices = useJobChoices();
  const local = useLocalHost();
  const jobs = useWorkspaces().filter((w) => w.kind === "work");
  const [picking, setPicking] = useState(false);
  const linked = read.value && place ? jobsOfCode(read.value, place) : [];
  const code: (LinkChoice & { environmentId: string }) | null = place ? { kind: "code", environmentId: env, ...place } : null;
  // A press is the job's computer's: the button is shown to a key that may link on any job's.
  const may = useLinkMay(jobs[0]?.environmentId ?? env, "work.links.set");
  const jobOf = (row: WorkspaceLink) => ({ environmentId: linkIdOfHost(row.workHost, local ?? null) ?? row.workHost, id: row.workWorkspaceId });
  const add =
    may && code ? (
      <Button variant="ghost" size="sm" onClick={() => setPicking(true)}>
        Link to a job…
      </Button>
    ) : null;
  return (
    <SettingSection of="ws.job" action={add}>
      {/* A job's computer this one could not pull from: one line, named, with Retry; its links stand as last pulled. */}
      {read.unreached.length ? (
        <PageError data-links-unreached="" action={<RetryLinks retry={read.retry} />}>
          {unreachedWords(read.unreached.map((u) => u.name))}
        </PageError>
      ) : null}
      {/* Until its links are read, and with none, the sector row stands: it reads and saves on its own. */}
      {linked.length && code
        ? linked.map((row) => (
            <LinkedRow
              key={row.id}
              data-linked-job={row.workWorkspaceId}
              media={<SectorDot sector={row.workSector} />}
              name={row.workName}
              host={jobOf(row).environmentId}
              may={may}
              onUnlink={async () => { await setWorkspaceLink(jobOf(row), code, false); }}
            />
          ))
        : children}
      {place ? <EveryThreadRow environmentId={env} place={place} /> : null}
      {picking && code ? (
        <LinkDialog
          title="Link to a job"
          description={workspace.name}
          choices={jobsToOffer(choices, linked)}
          empty="Every job is linked"
          onLink={async (job) => { await setWorkspaceLink({ environmentId: job.environmentId, id: job.workspaceId }, code, true); }}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </SettingSection>
  );
}

/** One request over this window's link to a computer; one it has no link to refuses. */
const ask = <T,>(environmentId: string, method: string, params: unknown): Promise<T> => Promise.resolve().then(() => registry.linkOf(environmentId).request<T>(method, params));

/** The confirm before his press turns it on: what it grants and what it costs, once. */
export const everyThreadAsk = (name: string) => ({
  title: "Read every Work thread?",
  body: `Threads in ${name} can then read every job's threads. Their text, quoted mail included, reaches this workspace's models.`,
  action: "Turn on",
});

/**
 * Read every Work thread (docs/agents/workspace-links.md "Read every Work thread"): his switch, last in the section.
 * The workspace's computer reads it from the box and names the box, and his press goes to the box over the window's
 * own link: a computer with no box, or a key that may not read it (a given or managed computer's), shows no row, and a
 * key that may not press on the box reads On or Off. Turning it on asks first; off acts at once.
 */
function EveryThreadRow({ environmentId, place }: { environmentId: string; place: LinkPlace }) {
  const local = useLocalHost();
  const saved = useSaved();
  const [read, setRead] = useState<EveryThreadAnswer | "failed" | null>(null);
  const [asked, setAsked] = useState(0);
  // Only the newest read or press may set the row: an older answer arriving late is dropped.
  const latest = useRef(0);
  const { host, workspaceId, linkId = null } = place;
  const mayRead = useLinkMay(environmentId, "work.links.everyThread");
  useEffect(() => {
    if (!mayRead) return;
    const mine = ++latest.current;
    setRead(null);
    ask<EveryThreadAnswer>(environmentId, "work.links.everyThread", { host, workspaceId, linkId }).then(
      (answer) => mine === latest.current && setRead(answer),
      () => mine === latest.current && setRead("failed"),
    );
    return () => {
      latest.current++;
    };
  }, [environmentId, host, workspaceId, linkId, asked, mayRead]);
  const box = read && read !== "failed" && read.box ? linkIdOfHost(read.box, local ?? null) : null;
  const may = useLinkMay(box ?? environmentId, "work.links.setEveryThread") && !!box;
  if (!mayRead) return null;
  if (read === null) return <PageRowsSkeleton rows={1} control="switch" />;
  if (read === "failed")
    return (
      <PageError data-every-thread="" action={<RetryLinks retry={async () => setAsked((n) => n + 1)} />}>
        The box did not answer.
      </PageError>
    );
  if (!read.box) return null;
  const press = async (on: boolean): Promise<boolean> => {
    if (on && !(await confirmAction(everyThreadAsk(place.name)))) return false;
    const mine = ++latest.current;
    return saved.run(async () => {
      const answer = await ask<EveryThreadAnswer>(box!, "work.links.setEveryThread", { host, workspaceId, linkId, on });
      if (mine === latest.current) setRead(answer);
    });
  };
  return (
    <SettingRow id="ws.everyThread" saved={may ? saved : undefined} description={may ? undefined : read.on ? "On" : "Off"}>
      {may ? <SettingSwitch label={settingTitle("ws.everyThread")} on={read.on} onChange={press} /> : null}
    </SettingRow>
  );
}

/**
 * Link to… from a rail row's menu: the same picker as the settings rows, for a job (its code workspaces not linked
 * yet) or a code workspace (its jobs not linked yet).
 */
export function LinkPickerFor({ workspace, onClose }: { workspace: WorkspaceMeta; onClose: () => void }) {
  const job = workspace.kind === "work";
  const place = useLinkPlace(workspace);
  const read = useLinks(workspace.environmentId, { refresh: !job });
  const codeChoices = useCodeChoices();
  const jobChoices = useJobChoices();
  // Its links are read first: a list offered before them could offer one it already has. A read that failed says so in the list.
  if (!place || (read.value === undefined && !read.error)) return null;
  if (read.value === undefined)
    return <LinkDialog title={job ? "Link a code workspace" : "Link to a job"} description={workspace.name} choices={[]} empty={read.error ?? ""} onLink={async () => {}} onClose={onClose} />;
  if (job)
    return (
      <LinkDialog
        title="Link a code workspace"
        description={workspace.name}
        choices={codeToOffer(codeChoices, codeOfJob(read.value, place))}
        empty="Every code workspace is linked"
        onLink={async (code) => { await setWorkspaceLink(workspace, code, true); }}
        onClose={onClose}
      />
    );
  const code = { kind: "code" as const, environmentId: workspace.environmentId, ...place };
  return (
    <LinkDialog
      title="Link to a job"
      description={workspace.name}
      choices={jobsToOffer(jobChoices, jobsOfCode(read.value, place))}
      empty="Every job is linked"
      onLink={async (choice) => { await setWorkspaceLink({ environmentId: choice.environmentId, id: choice.workspaceId }, code, true); }}
      onClose={onClose}
    />
  );
}
