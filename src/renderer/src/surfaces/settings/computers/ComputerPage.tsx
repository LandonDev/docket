import { useEffect, useState, useSyncExternalStore } from "react";
import type { AdmissionState } from "@server/shared/contract-admission";
import type { SavedEnvironment } from "@server/shared/contract-remote";
import { Loaded, Region } from "../../../components/bones";
import { PageActions, PageSection } from "../../../components/page";
import { ReadFailure } from "../parts/ReadFailure";
import { BusyLabel, Button } from "../../../components/ui/button";
import { confirmAction } from "../../../chrome/ConfirmDialog";
import { LOCAL_ENVIRONMENT_ID, WEB_ENVIRONMENT_ID, forgetSeen, registry, useEnvironmentStatus, useLastSeenAt } from "../../../lib/connection";
import { useHostRead } from "../../../lib/connection/hostRead";
import { originText } from "../../../lib/hostConnection";
import { refreshMacBridgeHosts } from "../../../lib/macBridge";
import type { MacBridgeHostPolicy } from "@server/shared/contract-macbridge";
import { requestSettings } from "../../../lib/monaco/debugTab";
import { useWorkspaces } from "../../../lib/tcserver/workspaces";
import { ComputerJobs } from "../Work";
import { thisDesktopInLine } from "../../../lib/native";
import { isWebMode } from "../../../lib/nativeWeb";
import { openAddComputer } from "../../../lib/settings/addComputer";
import { computerInLine } from "../../../lib/settings/computerName";
import { useKindLine } from "../../../lib/settings/computerKind";
import { useIdentityShared } from "../../../lib/settings/identityShared";
import { replaceAskWords, useReplaceAsk, type ReplaceAsk } from "../../../lib/settings/replaceRequest";
import { IDENTITY_SHARED_WORDS, machineWords } from "@server/shared/hardware";
import { openMaySheet } from "../../../lib/settings/maySheet";
import { refusalWords } from "../../../lib/settingsHome";
import { loadSavedEnvironments } from "../../../lib/tcserver/link";
import { workOnRow } from "../../../lib/settings/reveal";
import { setWorkOn, useWorkHosts } from "../../../lib/workSwitch";
import { environment as environmentSelection } from "../../../stores/environment";
import { clockWords } from "@shared/etaWords";
import { useHostWord } from "../../../lib/hostState";
import { RoutesDialog } from "../hosts/dialogs/RoutesDialog";
import { JobLog } from "./JobLog";
import { useHost, type Host } from "../parts/hostRpc";
import { SettingRow, SettingSection } from "../parts/SettingRow";
import { Advanced } from "./Advanced";
import { AgentApps } from "./AgentApps";
import { Ready } from "./Ready";
import { Setup } from "./SetupRun";
import { UserServers } from "./UserServers";
import { ExpectedTimes } from "./ExpectedTimes";
import { mayHereWords } from "./MaySheet";
import { DevSites } from "./DevSites";
import { SetUpHere, useSetUpHere } from "./SetUpHere";
import { SignIns } from "./SignIns";
import { ThreadsRows } from "./ThreadsRows";
import { behindWords, useComputerUpdate } from "./update";

export { behindWords };
import { SectionRead, useComputerRead, lacksMethod } from "./read";
import { LoadSection } from "../../computers/LoadSection";

/** How each computer's page's first read stands: out, failed, or answered. While it is out the title line and the
 *  version are bones; failed, they claim nothing (round 2, rules 1 and 4). A computer with no page open is absent. */
type Reach = "waiting" | "silent";
const reaches = new Map<string, Reach>();
const reachListeners = new Set<() => void>();
function markReach(environmentId: string, reach: Reach | null): void {
  if ((reaches.get(environmentId) ?? null) === reach) return;
  if (reach) reaches.set(environmentId, reach);
  else reaches.delete(environmentId);
  for (const listener of reachListeners) listener();
}
const useReach = (environmentId: string): Reach | null =>
  useSyncExternalStore(
    (listener) => {
      reachListeners.add(listener);
      return () => reachListeners.delete(listener);
    },
    () => reaches.get(environmentId) ?? null,
  );

/** A line that waits for the computer's answer: its words drawn from a sample until then, in their own place, so it
 *  holds the line's room and says nothing yet. */
const WaitLine = ({ words, sample }: { words: string | null; sample: string }) => (
  <Loaded inline data={words} sample={sample} label="">
    {(said) => said}
  </Loaded>
);

/** The computer this page is about, as this window reaches it: the box's own page at /ui, else a linked computer. */
const servedHere = (environmentId: string): boolean => environmentId === WEB_ENVIRONMENT_ID;


/**
 * The line under a computer's title: how this window reaches it. Not reached, its one state's word, the title naming
 * the computer (src/shared/hostState.ts; docs/DESIGN.md "A computer's state"): "Offline since 9:14 AM", "Asleep",
 * "Reconnecting…", "Signed out". `word` is the state's (`hostWord`); an offline one whose drop this window never saw
 * takes its time from when the link was last open.
 */
export function computerLineWords({
  transport,
  url,
  lastSeen,
  word,
  web,
  now = Date.now(),
}: {
  transport: string;
  url: string | undefined;
  lastSeen: number | null;
  word: string | null;
  web: boolean;
  now?: number;
}): string {
  if (web) return "This page is served from it.";
  // The socket's address as he would type it: its host, without the socket's own path.
  const where = url ? originText(url).replace(/\/ws$/, "") : null;
  if (transport === "open" && (!word || word === "Locked" || word === "In use")) return where ? `Connected at ${where}.` : "Connected.";
  const said = word && word !== "Offline" ? word : lastSeen ? `Offline since ${clockWords(lastSeen, now)}` : (word ?? (transport === "connecting" ? "Connecting…" : transport === "unauthorized" ? "Signed out" : "Offline"));
  return /[.…]$/.test(said) ? said : `${said}.`;
}

/**
 * Under a computer's title, on a line of its own in amber: the host it registers with sees another machine under its
 * id (docs/agents/several-computers.md "The hardware stamp"). Drawn only once the computer says so
 * (`useIdentityShared`).
 */
export const IdentityLine = () => (
  <span data-identity-shared="" className="block text-warning">
    {IDENTITY_SHARED_WORDS}
  </span>
);

/**
 * Under a computer's title, in the same amber: a copy asks to take this computer's identity (src/main/copyChoice.ts),
 * as the host that holds it keeps it. Allow asks once more, then moves the identity to the copy on that host; Decline
 * tells the copy at its next start. A key that may not answer there reads the line alone.
 */
export function ReplaceAskLine({ found, reread }: { found: ReplaceAsk | null; reread: () => void }) {
  const holder = useHost(found?.host ?? LOCAL_ENVIRONMENT_ID);
  const [busy, setBusy] = useState<"allow" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!found) return null;
  const answer = async (press: "allow" | "decline"): Promise<void> => {
    if (
      press === "allow" &&
      !(await confirmAction({
        title: "Let the other computer take this identity?",
        body: `Docket treats ${machineWords(found.request)} as this computer from now on. This computer then needs an identity of its own.`,
        action: "Allow",
        danger: true,
      }))
    )
      return;
    setBusy(press);
    setError(null);
    const failed = await holder.request(press === "allow" ? "identity.replace.allow" : "identity.replace.decline", { environmentId: found.environmentId }).then(
      () => null,
      (err: unknown) => (err instanceof Error ? err.message : String(err)),
    );
    setBusy(null);
    if (failed) setError(failed);
    else reread();
  };
  const may = holder.connected && holder.may("identity.replace.allow", {});
  return (
    <>
      <span data-replace-ask="" className="block text-warning">
        {replaceAskWords(found.request)}
      </span>
      {error ? <span className="block text-destructive">{error}</span> : null}
      {may ? (
        <PageActions>
          <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => void answer("decline")}>
            <BusyLabel busy={busy === "decline"} label="Decline" />
          </Button>
          <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => void answer("allow")}>
            <BusyLabel busy={busy === "allow"} label="Allow…" />
          </Button>
        </PageActions>
      ) : null}
    </>
  );
}

/**
 * The line under a computer's page title and its one press (SettingsView draws the title): connected, where; offline,
 * since when, with Retry; a key it no longer takes, Sign in again…; and `IdentityLine` under it.
 */
/** A time on the line under a computer's title, with its day when it is not today (`clockWords`). */
const onTheClock = (at: number): string => clockWords(at, Date.now());

export function ComputerLine({ environmentId }: { environmentId: string }) {
  const status = useEnvironmentStatus(environmentId);
  const lastSeen = useLastSeenAt(environmentId);
  const host = useHost(environmentId);
  const web = servedHere(environmentId);
  const url = registry.link(environmentId)?.transport?.url ?? registry.environment(environmentId)?.routes[status.route ?? 0]?.url;
  const reach = useReach(environmentId);
  const silent = reach === "silent";
  const waiting = reach === "waiting" && status.transport === "open";
  // Asked of the computer itself once it has answered its page's first read; at /ui that is this window's own server.
  const shared = useIdentityShared(environmentId, (web || status.transport === "open") && !silent && !waiting);
  // A copy's ask to take this computer's identity, as the hosts this window reaches hold it.
  const replace = useReplaceAsk(environmentId);
  const word = useHostWord(environmentId, onTheClock);
  const words = computerLineWords({ transport: status.transport, url, lastSeen, word, web });
  // A key that may not change it: the page's values are words, and who can is said once, here, as a sentence.
  const managed = status.transport === "open" && !silent && !host.may("remote.settings.set", {});
  // A computer whose page got no answer: the page says so once, in its body; the line claims no connection. While its
  // first read is out, the line waits as a bone.
  if (silent && status.transport === "open") return null;
  return (
    <>
        <span data-computer-line={status.transport}>
          <WaitLine words={waiting ? null : words} sample="Online at box.tail0e1f.ts.net." />
        </span>
        {managed && !waiting ? <span data-managed="">{` Its settings are changed from a computer that manages ${computerInLine(host.name)}.`}</span> : null}
        {shared ? <IdentityLine /> : null}
        <ReplaceAskLine found={replace.ask} reread={replace.reread} />
        {web ? null : status.transport === "offline" || status.transport === "reconnecting" ? (
          <PageActions>
            <Button variant="ghost" size="sm" onClick={() => registry.retry(environmentId)}>
              Retry
            </Button>
          </PageActions>
        ) : status.transport === "unauthorized" ? (
          <PageActions>
            <Button variant="ghost" size="sm" onClick={() => openAddComputer({ way: "link", computer: environmentId })}>
              Sign in again…
            </Button>
          </PageActions>
        ) : null}
    </>
  );
}

/**
 * Another computer's page (docs/agents/settings.md "The pages: computers"): every row changes that computer, asked
 * over its own link, but for the last section, On this Mac, which is this Mac's own record of it. Each section reads
 * on its own, so a key that may only read sees what it may and the rest as words, never a page that fails whole; a
 * computer out of reach shows what this Mac knows of it (its version, Work, On this Mac) and asks it nothing. At
 * /ui the one computer is the one serving the page: its sign-ins and Advanced, and no On this Mac.
 */
export function OtherComputerPage({ environmentId, advancedOpen = false }: { environmentId: string; advancedOpen?: boolean }) {
  const host = useHost(environmentId);
  const web = isWebMode();
  const transport = useEnvironmentStatus(environmentId).transport;
  // Not reached (offline, or a key it no longer takes): what this Mac knows of it, and nothing that would wait on it.
  const away = !web && (transport === "offline" || transport === "reconnecting" || transport === "unauthorized");
  if (away)
    return (
      <>
        <VersionSection host={host} />
        <Setup envId={environmentId} />
        <WorkRow environmentId={environmentId} />
        <OnThisMac host={host} />
      </>
    );
  return <InReach host={host} web={web} advancedOpen={advancedOpen} />;
}

/**
 * A computer in reach. Its first read (`admission.get`, which any key may make) stands for the whole page: while it is
 * out every section stands in its shape; when it fails the page says so once with Retry and draws nothing that hangs
 * on the computer (round 1, rule 1), keeping only this Mac's own record of it.
 */
function InReach({ host, web, advancedOpen }: { host: Host; web: boolean; advancedOpen: boolean }) {
  const environmentId = host.environmentId;
  const reach = useComputerRead<AdmissionState>(host, "admission.get");
  const failed = reach.value === undefined && reach.error !== null;
  const state: Reach | null = failed ? "silent" : reach.value === undefined ? "waiting" : null;
  useEffect(() => {
    markReach(environmentId, state);
    return () => markReach(environmentId, null);
  }, [environmentId, state]);
  if (failed)
    return (
      <>
        <ReadFailure computer={environmentId} error={reach.error ?? ""} retry={reach.retry} />
        {web ? null : <OnThisMac host={host} />}
      </>
    );
  return (
    <>
      {web ? null : <VersionSection host={host} />}
      {web ? null : <Setup envId={environmentId} />}
      <ThreadsRows host={host} rows="pc" saysWhoCan={false} />
      <AgentApps host={host} rows="pc" />
      <Ready host={host} rows="pc" />
      <UserServers host={host} rows="pc" />
      <SignIns host={host} rows="pc" saysWhoCan={false} />
      <WorkRow environmentId={environmentId} />
      {web ? null : <SetUpHere environmentId={environmentId} />}
      <ExpectedTimes host={host} />
      <LoadSection environmentId={environmentId} of="pc.load" />
      <Advanced host={host} rows="pc" saysWhoCan={false} open={advancedOpen} />
      {web ? null : <OnThisMac host={host} />}
    </>
  );
}

/** Docket <version>, how far behind, Update… asking first (`useComputerUpdate`: the one confirm Updates' row uses
 *  too), and the log; then its kind, as the box says it, in words alone (only the giver sets it). While the computer
 *  has not answered its first read, the version row waits as bones. */
function VersionSection({ host }: { host: Host }) {
  const id = host.environmentId;
  const up = useComputerUpdate(id);
  const waiting = useReach(id) === "waiting";
  const said = up.notInstalled ?? behindWords(up.behind);
  const kind = useKindLine(id);
  const setUpHere = useSetUpHere(id);
  const version = !!(up.version || up.notInstalled || up.offered || up.waiting);
  if (!version && !kind) return null;
  return (
    <PageSection>
      {version ? (
        <SettingRow
          id="pc.version"
          vars={{ version: waiting ? "" : (up.version ?? "") }}
          description={waiting || said ? <WaitLine words={waiting ? null : (said ?? null)} sample="2 releases behind" /> : undefined}
          error={up.error ?? undefined}
        >
          {waiting || up.waiting || up.offered ? (
            // Whether it offers Update… is the computer's to say: the button itself, held, until then.
            <Region
              loading={waiting || up.waiting}
              label=""
              className="shrink-0"
              bones={
                // One block the button's own size, spinner's room and all, as Updates draws it (read.tsx `ButtonBone`).
                <Button data-skeleton-control variant="secondary" size="sm" disabled skullet-block="">
                  <BusyLabel busy={false} label="Update…" />
                </Button>
              }
            >
              {up.offered ? (
                <Button variant="secondary" size="sm" disabled={up.busy} onClick={() => void up.update()}>
                  <BusyLabel busy={up.busy} label="Update…" />
                </Button>
              ) : null}
            </Region>
          ) : null}
        </SettingRow>
      ) : null}
      {version ? <JobLog environmentId={id} job="deploy" hostName={host.name.name} /> : null}
      {/* Where this window set the computer up, its Kind is in that section with Change…: said once. */}
      {kind && !setUpHere ? <SettingRow id="pc.kind" description={kind} /> : null}
    </PageSection>
  );
}

/** Work's last answer from each computer, kept across launches, so an offline computer's row says what it last said
 *  and an empty cache never says Off. */
const WORK_SEEN_KEY = "docket.settings.workSeen";
function workSeen(): Record<string, boolean> {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(WORK_SEEN_KEY) ?? "{}") as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}
function rememberWork(environmentId: string, enabled: boolean): void {
  const seen = workSeen();
  if (seen[environmentId] === enabled) return;
  try {
    globalThis.localStorage?.setItem(WORK_SEEN_KEY, JSON.stringify({ ...seen, [environmentId]: enabled }));
  } catch {
    // private mode / quota
  }
}

/** A host from before Work cannot answer `work.get`: it has no Work. */
const noWork = lacksMethod;

/**
 * Whether Work is on there, opening the Work page at its switch: the switch's one home. Its own read of the computer
 * (`work.get`), so the row claims nothing before that answer: bones while it is out, the page's one line if it fails;
 * then the switch as the `work` push keeps it. Not reached, the last answer it gave, said as such, or no state at all.
 */
function WorkRow({ environmentId }: { environmentId: string }) {
  const host = useHost(environmentId);
  const status = useEnvironmentStatus(environmentId);
  const open = status.transport === "open";
  const read = useComputerRead<{ enabled: boolean }>(host, "work.get", { skip: !open });
  const answered = read.value !== undefined ? !!read.value.enabled : noWork(read.error) ? false : null;
  const on = useWorkHosts().has(environmentId);
  useEffect(() => {
    if (answered !== null) setWorkOn(environmentId, answered);
  }, [environmentId, answered]);
  const known = open && answered !== null;
  useEffect(() => {
    if (known) rememberWork(environmentId, on);
  }, [environmentId, known, on]);
  const computer = computerInLine(host.name);
  const last = open ? null : (workSeen()[environmentId] ?? (on ? true : null));
  const description = known ? (on ? "On" : "Off") : open ? null : last === null ? undefined : `${last ? "On" : "Off"} when last seen`;
  const jobs = useWorkspaces().filter((w) => w.kind === "work" && w.environmentId === environmentId).length;
  return (
    <>
    <SettingSection of="pc.work">
      {open && !known && read.error ? (
        <ReadFailure computer={environmentId} error={read.error} retry={read.retry} />
      ) : (
        <SettingRow
          id="pc.work"
          vars={{ computer }}
          description={description === undefined ? undefined : <WaitLine words={description} sample="Off" />}
          // Setup, at this computer's own switch row (and why this key cannot press it, where it cannot).
          onOpen={() => requestSettings("work", workOnRow(environmentId))}
          openLabel={`Work on ${computer}`}
        />
      )}
    </SettingSection>
    {/* Its own jobs, each opening the New threads dialog that holds its Access, as Work's own rows do. */}
    {on && jobs > 0 ? <ComputerJobs computer={environmentId} /> : null}
    </>
  );
}

/** This Mac's own record of the computer: what it may do here, its name, the addresses tried, and Forget…. */
function OnThisMac({ host }: { host: Host }) {
  const id = host.environmentId;
  const local = registry.primary();
  const saved = useHostRead<SavedEnvironment[]>(local, () => local.request<SavedEnvironment[]>("remote.environments.list", {}), "saved");
  // What it may do here, read of this Mac's own server, and put where the sheet reads it once known.
  const policies = useHostRead<MacBridgeHostPolicy[]>(local, () => refreshMacBridgeHosts(), "macBridge.policy");
  const env = saved.value?.find((e) => e.id === id);
  const [routes, setRoutes] = useState(false);
  const [forgetError, setForgetError] = useState<string | null>(null);
  const computer = computerInLine(host.name);
  const mac = thisDesktopInLine();
  if (id === LOCAL_ENVIRONMENT_ID) return null;
  const changed = async (): Promise<void> => {
    await saved.retry();
    await loadSavedEnvironments();
  };
  const forget = async (): Promise<void> => {
    const ok = await confirmAction({
      title: `Forget ${computer}?`,
      body: `${mac.charAt(0).toUpperCase()}${mac.slice(1)} drops its link. ${host.name.name} still lets ${mac} in until you remove it there.`,
      action: "Forget",
      danger: true,
    });
    if (!ok) return;
    setForgetError(null);
    try {
      await local.request("remote.environments.remove", { id });
      environmentSelection.forget(id);
      forgetSeen(id);
      await loadSavedEnvironments();
    } catch (err) {
      setForgetError(refusalWords(err));
    }
  };
  // This Mac's two reads of its own record (the saved link, and what the computer may do here) stand or fall as one:
  // their rows wait in their shape, and a failure is one line naming this Mac, with one Retry.
  const record = {
    value: saved.value && policies.value ? { saved: saved.value, policies: policies.value } : undefined,
    error: saved.error ?? policies.error,
    retry: () => Promise.all([saved.retry(), policies.retry()]).then(() => undefined),
    set: () => {},
  };
  const policy = policies.value?.find((h) => h.environmentId === id);
  return (
    <>
      <SettingSection of="pc.may" vars={{ computer, mac }}>
        <SectionRead read={record} computer={LOCAL_ENVIRONMENT_ID} rows={[{ description: true, control: "none" }, { description: true, control: "none" }, { control: "button" }]}>
          {() => (
            <>
              <SettingRow
                id="pc.may"
                vars={{ computer, mac }}
                description={policy ? mayHereWords(policy) : "Nothing"}
                {...(policy ? { onOpen: () => openMaySheet(id), openLabel: `What ${computer} may do on ${mac}` } : {})}
              />
              {env ? (
                <>
                  <SettingRow
                    id="pc.addresses"
                    vars={{ mac }}
                    description={env.routes.map((route) => originText(route.url)).join(", then ") || "None"}
                    onOpen={() => setRoutes(true)}
                    openLabel={`Addresses ${mac} tries`}
                  />
                </>
              ) : null}
              {/* The record of the link, with its one act; what Forget… loses is the confirm's to say. */}
              <SettingRow id="pc.forget" vars={{ computer, mac }} error={forgetError ?? undefined}>
                <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" onClick={() => void forget()}>
                  Forget…
                </Button>
              </SettingRow>
            </>
          )}
        </SectionRead>
        {routes && env ? <RoutesDialog env={env} onClose={() => setRoutes(false)} onChanged={changed} /> : null}
      </SettingSection>
      {/* Another of his own computers' dev sites, through the box (lane N4); a linked host's are in its sheet. The section
          hides while nothing of it reaches this Mac. */}
      {policies.value && !policy ? (
        <SettingSection of="pc.devSites">
          <DevSites environmentId={id} id="pc.devSitesOpen" />
        </SettingSection>
      ) : null}
    </>
  );
}
