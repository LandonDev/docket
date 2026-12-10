import { useEffect, useState } from "react";
import type { AdmissionState } from "@server/shared/contract-admission";
import type { HostUpdateOutcome } from "@server/shared/contract-hostUpdate";
import type { DocketUpdate } from "@server/shared/hostFacts";
import { confirmAction } from "../../../chrome/ConfirmDialog";
import { withDeadline } from "../../../lib/connection/openRead";
import { useDeployDrift } from "../../../lib/deployDrift";
import { deployConfirmText } from "../../../lib/hostJobCard";
import { refreshDeployStatus, startDeploy, useDeployStatuses, usePublishStatus, watchJob } from "../../../lib/hostJobs";
import { refusalWords } from "../../../lib/settingsHome";
import { useHostState } from "../../../lib/hostState";
import { useHost } from "../parts/hostRpc";

/** "2 releases behind", "Up to date": how far a computer's build is from master's, the count in digits. */
export function behindWords(behind: number | null): string | undefined {
  if (behind === null) return undefined;
  if (behind <= 0) return "Up to date";
  return `${behind} ${behind === 1 ? "release" : "releases"} behind`;
}

/** What an update pauses, for its confirm: "2 running threads pause about a minute.", nothing when none run, and
 *  "Running threads may pause about a minute." when the count could not be read. */
export function pauseWords(threads: number | null): string {
  if (threads === null) return "Running threads may pause about a minute.";
  if (threads <= 0) return "";
  return `${threads} running ${threads === 1 ? "thread pauses" : "threads pause"} about a minute.`;
}

/** A computer's updater as its facts say it (plan one's D2): its row's line, or nothing while no update is known. */
export function updateWords(update: DocketUpdate | undefined): string | undefined {
  if (!update) return undefined;
  const what = update.quick ? "Quick update" : (update.version ?? "Update");
  if (update.phase === "waiting") return update.quick ? "Quick update ready to install" : `Ready to install ${what}`;
  if (update.phase === "downloading") return `Downloading ${what}…`;
  if (update.phase === "installing") return `Installing ${what}…`;
  return undefined;
}

/** Why its last install or download failed, as the row's red line. */
export function failedWords(update: DocketUpdate | undefined): string | null {
  if (update?.phase !== "failed") return null;
  const head = `${update.version ?? "The update"} did not install`;
  return update.why ? `${head}: ${update.why.replace(/\.$/, "")}.` : `${head}.`;
}

/** What a press of Update… did, when it did not start an install. */
export function outcomeWords(outcome: HostUpdateOutcome): string | null {
  if (outcome === "current") return "Up to date";
  if (outcome === "unavailable") return "This build cannot update itself";
  return null;
}

export type ComputerUpdate = {
  /** The version it runs, as its hello said; null until known. */
  version: string | null;
  behind: number | null;
  /** This window may update it and the computer can be updated from here: Update… is offered. */
  offered: boolean;
  /** Its deploy status is still being read: whether Update… is offered is not known yet (the row holds a button's
   *  bone, never a chevron that turns into Update…). */
  waiting: boolean;
  /** An update runs (or this press is asking or starting one). */
  busy: boolean;
  /** Why the computer cannot be updated from here, when its deploy tool is missing. */
  notInstalled: string | null;
  /** It updates itself (a Mac or a PC whose facts carry its updater, D2), as against a deploy (the box). */
  selfUpdates: boolean;
  /** Its updater's line when it updates itself: ready to install, downloading, installing, up to date. */
  status: string | null;
  error: string | null;
  /** Update…: reads how many threads run there, asks first (it restarts, they pause about a minute), then starts it. */
  update: () => Promise<void>;
};

/**
 * One computer's update, its one confirm, for every press that offers it: the computer's own page and its row on
 * Updates (docs/agents/settings.md "Updates"). A Mac or a PC updates itself (`host.update`, D2): its facts say what
 * waits, what downloads and why an install failed, and the press asks it to install now. The box deploys: its deploy
 * status is read while the hook is mounted and the computer is in reach; an update that runs is followed.
 */
export function useComputerUpdate(environmentId: string): ComputerUpdate {
  const host = useHost(environmentId);
  const drift = useDeployDrift(environmentId);
  // Absent until its first read settles; null once a read of it failed.
  const read = useDeployStatuses()[environmentId];
  const deploy = read ?? null;
  const publish = usePublishStatus();
  // A computer whose facts carry the setting runs an updater of its own (D2); an older one, or the box, deploys.
  const docket = useHostState(environmentId)?.docket;
  const self = docket?.whenIdle !== undefined;
  const manage = !self && host.may("host.deploy");
  const updates = self && host.may("host.update");
  const [said, setSaid] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!manage || !host.connected) return;
    const refresh = (): void => void refreshDeployStatus(environmentId);
    refresh();
    const timer = window.setInterval(refresh, 5_000);
    return () => window.clearInterval(timer);
  }, [environmentId, manage, host.connected]);
  useEffect(() => {
    if (deploy && (deploy.phase === "pending" || deploy.phase === "running")) watchJob(environmentId, "deploy");
  }, [deploy, environmentId]);
  const version = drift.deployedVersion ?? deploy?.version ?? null;
  const running = deploy?.phase === "pending" || deploy?.phase === "running";
  const update = async (): Promise<void> => {
    // The confirm says what pauses, read at the press: a count it cannot get says threads may pause.
    setAsking(true);
    const threads = await withDeadline(host.request<AdmissionState>("admission.get")).then(
      (state) => state.running,
      () => null,
    );
    setAsking(false);
    const what = self
      ? docket?.update?.phase === "waiting"
        ? `Docket restarts into ${docket.update.quick ? "the quick update" : docket.update.version} on ${host.name.name}.`
        : `${host.name.name} downloads the newest Docket, then restarts into it.`
      : deployConfirmText(host.name.name, version, drift.masterVersion ?? publish?.masterVersion ?? null);
    const ok = await confirmAction({
      title: `Update ${host.name.name}?`,
      body: `${what} ${pauseWords(threads)}`.trimEnd(),
      action: "Update",
      danger: true,
    });
    if (!ok) return;
    setStarting(true);
    setError(null);
    setSaid(null);
    try {
      if (self) setSaid(outcomeWords((await host.request<{ outcome: HostUpdateOutcome }>("host.update", { when: "now" })).outcome));
      else await startDeploy(environmentId, "master");
    } catch (err) {
      setError(refusalWords(err));
    } finally {
      setStarting(false);
    }
  };
  if (self) {
    const phase = docket?.update?.phase;
    return {
      version: docket?.version ?? version,
      behind: drift.behind,
      offered: updates && host.connected,
      waiting: false,
      busy: asking || starting || phase === "downloading" || phase === "installing",
      notInstalled: null,
      selfUpdates: true,
      status: updateWords(docket?.update) ?? said,
      error: error ?? failedWords(docket?.update),
      update,
    };
  }
  return {
    version,
    behind: drift.behind,
    offered: manage && deploy?.installed === true && host.connected,
    waiting: manage && host.connected && read === undefined,
    busy: asking || starting || running,
    notInstalled: deploy && !deploy.installed ? `Run ${deploy.installHint} once from this Mac's checkout to update it from here` : null,
    selfUpdates: false,
    status: null,
    error,
    update,
  };
}
