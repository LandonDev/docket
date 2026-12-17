import type { ComputersAnswer, OfferedSignIn, RekeyOutcome, RekeyPreview, RekeyStart, SetupItems, SetupKind, SetupLinkRow, SetupPeek, SetupState, SetupStep, SetupStepRow } from "@server/shared/contract-devices";
import { registry } from "./connection";
import type { SetupRun } from "@server/shared/setupRun";
import type { ServerPush } from "./tcserver/types";

/**
 * The window's one way to the computers and the setup link (contract-devices.ts):
 * every method and push name lives here, so the screens never spell them. Each
 * is local to the window's own host. The link travels in a request body and is
 * kept nowhere here.
 */

type Link = { request<T>(method: string, params?: unknown): Promise<T>; onPush(fn: (push: ServerPush) => void): () => void };

/** The link the screens speak on: this window's own host. Tests swap `get`. */
export const devicesLink = { get: (): Link => registry.primary() };

const call = <T>(method: string, params: unknown = {}): Promise<T> => devicesLink.get().request<T>(method, params);

export const readComputers = (): Promise<ComputersAnswer> => call("devices.computers");
export const actOnComputer = (envId: string, action: "stop" | "start" | "remove" | "retry"): Promise<{ ok: boolean }> =>
  call("devices.computer", { envId, action });

// The giver's side.
export type MadeLink = { link: string; expiresAt: number; pairingId: string };
export const makeSetupLink = (params: { name: string; items: SetupItems; workspaces: string[]; kind?: SetupKind }): Promise<MadeLink> =>
  call("devices.setup.make", params);
/** The giver's own window: a computer's kind (the box's `devices.kind`, then a manifest tells it) and the fence here. */
export const setComputerKind = (envId: string, kind: SetupKind): Promise<{ ok: boolean }> => call("devices.setKind", { envId, kind });
/** The giver's own window: a full key's computer swapped in place for a managed computer's device key (devices/rekey.ts). */
export const previewManaged = (envId: string): Promise<RekeyPreview> => call("devices.managed", { op: "preview", envId });
export const startManaged = (params: RekeyStart): Promise<RekeyOutcome> => call("devices.managed", { op: "start", ...params });
export const setComputerOpen = (envId: string, on: boolean): Promise<{ ok: boolean }> => call("devices.setOpen", { envId, on });
/** The giver's own window: one of his own computers may watch this Mac's screen (giverDevices.ts `watchOpen`). */
export const setComputerWatch = (envId: string, on: boolean): Promise<{ ok: boolean }> => call("devices.setWatch", { envId, on });
/** Sign-ins his own computers offered this Mac, and his press on one: Add to all computers (`add`) or Decline. */
export const readOffered = (): Promise<OfferedSignIn[]> => readComputers().then((a) => a.offers ?? []);
export const answerOffer = (offer: Pick<OfferedSignIn, "envId" | "id">, add: boolean): Promise<{ ok: true } | { ok: false; reason: string }> =>
  call("devices.computer", { envId: offer.envId, action: add ? "add" : "decline", offer: offer.id });
/** Setup over SSH: this computer's ssh installs Docket on `target` and opens it with the link (devices/setup/overSsh.ts). */
export type OverSshAnswer = { ok: true; lines: string[] } | { ok: false; reason: string; lines: string[] };
export const installOverSsh = (target: string, link: string): Promise<OverSshAnswer> => call("devices.setup.ssh", { target, link });
export const cancelSetupLink = (pairingId: string): Promise<unknown> => call("devices.setup.cancel", { pairingId });
export const allowComputer = (pairingId: string): Promise<unknown> => call("devices.setup.allow", { pairingId });
export const denyComputer = (pairingId: string): Promise<unknown> => call("devices.setup.deny", { pairingId });
/** This Mac's open links: a claim still waiting for Allow comes back after a reload. */
export const readSetupLinks = (): Promise<{ links: SetupLinkRow[] }> => call("devices.setup.links");

// The computer's side.
export const peekSetupLink = (link: string): Promise<SetupPeek> => call("devices.setup.peek", { link });
export const startSetup = (link: string): Promise<unknown> => call("devices.setup.start", { link });
export const readSetupState = (): Promise<SetupState | null> => call("devices.setup.state");
export const retrySetupStep = (step: SetupStep): Promise<unknown> => call("devices.setup.retry", { step });
export const giveSetupFolders = (paths: string[]): Promise<unknown> => call("devices.setup.folders", { paths });

// One checklist (src/shared/setupRun.ts): a computer's record on the box, read and left from the giver; left here on the computer.
export const readSetupRun = (envId: string): Promise<{ run: SetupRun | null }> => call("devices.setup.run", { op: "read", envId });
export const readSetupRuns = (): Promise<{ runs: SetupRun[] }> => call("devices.setup.run", { op: "list" });
/** The setup link Docket was opened with (`--setup-link`, `docket://setup`), once; or why this computer refuses it. */
export const takeLaunchLink = (): Promise<{ launch: { link: string } | { refused: string } | null }> => call("devices.setup.run", { op: "launch" });
/** Leave the checklist, or pick it up (`left: false`): with `envId` the giver's of that computer, without it this computer's own. */
export const leaveSetup = (left: boolean, envId?: string): Promise<unknown> => call("devices.setup.run", envId ? { op: "leave", envId, left } : { op: "leave", left });

export type AllowNotice = { pairingId: string; name: string; words: string[] };
/** A step that moved; the Allow step brings the three words once the claim is made. */
export type StepPush = SetupStepRow & { words?: string[] };

/** The pushes the screens hear: a computer's news, a claim to allow, a step that moved. */
export function onDevicesPush(handlers: {
  computers?: () => void;
  allow?: (notice: AllowNotice) => void;
  link?: (link: SetupLinkRow) => void;
  step?: (step: StepPush) => void;
  /** A computer's checklist moved (its record on the box, or this computer's own). */
  run?: (envId: string) => void;
  /** One of his own computers offered this Mac a sign-in. */
  offer?: () => void;
  /** Docket was opened with a setup link: take it with takeLaunchLink. */
  launch?: () => void;
}): () => void {
  return devicesLink.get().onPush((push) => {
    if (push.push === "device-acked" || push.push === "device-joined" || push.push === "device-gone") handlers.computers?.();
    else if (push.push === "device-offer") handlers.offer?.();
    else if (push.push === "device-allow") handlers.allow?.({ pairingId: push.pairingId, name: push.name, words: push.words });
    else if (push.push === "device-link") handlers.link?.(push.link);
    else if (push.push === "device-setup")
      handlers.step?.({ step: push.step, state: push.state, ...(push.reason ? { reason: push.reason } : {}), ...(push.words ? { words: push.words } : {}) });
    else if (push.push === "device-setup-run") handlers.run?.(push.envId);
    else if (push.push === "device-setup-launch") handlers.launch?.();
  });
}
