import { attention as nativeAttention, bindServer, onWakeNotice, getServerPort, getWindowSecret, isWebMode } from "../native";
import { webSocketUrl } from "../nativeWeb";
import { setWindowProof } from "../connection/transport";
import {
  LOCAL_ENVIRONMENT_ID,
  WEB_ENVIRONMENT_ID,
  localEnvironment,
  registry,
  savedEnvironment,
  webEnvironment,
  webEnvironmentNamed,
  trackLastSeen,
  type EnvLink,
} from "../connection";
import { smoke } from "./smoke";
import { startFarHosts } from "../farHosts";
import { focusSignal } from "./commands";
import { sessionStore } from "./store";
import { docketOpen } from "../docketOpen";
import { environmentStore } from "../../stores/environment";
import { forgetCatalog, probeDoctor, refreshCatalog } from "./catalog";
import { afterOpen } from "./openPhase";
import { dropHarnessModels, setDefaultCatalogEnvironment } from "../models";
import { dropHarnessAvailability, probeHarnessAvailability } from "../harness/availability";
import { slashCommandStore } from "./slashCommands";

type SavedEnvironmentRow = { id: string; name: string; routes: { url: string; kind: "loopback" | "lan" | "tunnel" }[]; keyId?: string; platform?: string };

declare global {
  interface Window {
    /** Devtools and the e2e scripts: the registry, the session store and the boot helpers. */
    __docket?: {
      registry: typeof registry;
      sessionStore: typeof sessionStore;
      /** The window's current environment and the workspace last used per environment (thread K2). */
      environment: typeof environmentStore;
      loadSavedEnvironments: typeof loadSavedEnvironments;
      smoke: typeof smoke;
      /** Opens a thread as a click would, beside the focused pane with `split` (lib/docketOpen.ts). */
      open: typeof docketOpen;
    };
  }
}

const TAG = "[docket:server]";

/**
 * Boot hook: register environment zero and start the connection runtime.
 * The desktop window asks preload for the loopback port and adds this
 * machine's server as `local`, exactly as the single client once connected;
 * the page served at /ui by the fixed port adds its own origin as `web`,
 * the cookie on the upgrade, and that is its only environment. Saved remote
 * hosts come from the main process once the local link is up.
 */
/** Previous onBuildChanged registration, so repeated initServerLink calls in tests do not stack. */
let offBuildChanged: (() => void) | null = null;

export function initServerLink(): void {
  if (typeof window !== "undefined") {
    window.__docket = { registry, sessionStore, environment: environmentStore, loadSavedEnvironments, smoke, open: docketOpen };
    registry.installWindowHooks(window, onWakeNotice);
    installFocusHooks();
    trackLastSeen();
  }
  // The bridge dispatches server commands over the environment's link.
  bindServer(registry);
  // A host that answered with a new build may have changed its models or installed CLIs: drop its caches.
  offBuildChanged?.();
  offBuildChanged = registry.onBuildChanged((id) => {
    forgetCatalog(id);
    dropHarnessAvailability(id);
    slashCommandStore.forget(id);
  });
  registry.onLink((link, event) => {
    if (event !== "added") {
      dropHarnessModels(link.environmentId);
      forgetCatalog(link.environmentId);
      dropHarnessAvailability(link.environmentId);
      return;
    }
    // A new socket holds no focus: tell it which thread this window shows.
    link.onOpen(() => focusSignal.reopened(link.environmentId));
    // A far computer's catalog and doctor are asked only where its rows are on screen: its model picker asks for both.
    if (registry.environment(link.environmentId)?.via) return;
    // Each host's model catalog, honoring its 60 s cache on a transient reconnect to the same build.
    link.onOpen(() => void refreshCatalog(link.environmentId).catch(() => undefined));
    // Its providers' doctor after the first paint (openPhase.ts), honoring its 30 s cache on a transient reconnect
    // to the same build so a brief drop does not re-run CLI probes.
    link.onOpen(() =>
      afterOpen(link, () => Promise.all([report(link), probeHarnessAvailability({ environmentId: link.environmentId })])),
    );
    if (link.environmentId === LOCAL_ENVIRONMENT_ID) link.onOpen(() => void loadSavedEnvironments(link));
  });
  if (isWebMode()) {
    setDefaultCatalogEnvironment(WEB_ENVIRONMENT_ID);
    registry.setPrimary(WEB_ENVIRONMENT_ID);
    registry.add(webEnvironment(webSocketUrl(), location.hostname));
    // A refused cookie (expired, revoked) is sign-in again, never a retry loop.
    const off = registry.subscribe(() => {
      // The host's own name from its hello, in the address's place.
      const env = registry.environment(WEB_ENVIRONMENT_ID);
      const named = env && webEnvironmentNamed(env, registry.statusOf(WEB_ENVIRONMENT_ID).lastHello);
      if (named) registry.update(named);
      if (leaving || registry.statusOf(WEB_ENVIRONMENT_ID).transport !== "unauthorized") return;
      leaving = true;
      off();
      location.replace("/pair?signed-out");
    });
    return;
  }
  startFarHosts();
  // The secret is asked beside the port and answers first (a boot channel), so it adds no wait.
  Promise.all([getServerPort(), getWindowSecret()]).then(
    ([port, secret]) => {
      const local = localEnvironment(port);
      setWindowProof(local.routes[0]!.url, secret);
      registry.add(local);
    },
    (e) => console.error(`${TAG} no server port:`, e),
  );
}

/** The page is on its way to /pair; a second status change must not navigate again. */
let leaving = false;

/** The window losing focus clears this window's focus on every host; coming
 *  back restores it. Focus moving into a frame inside the window (an html
 *  render, a webview) blurs the window but leaves the document focused. */
function installFocusHooks(): void {
  focusSignal.window(document.hasFocus());
  // Away (locked, asleep, idle two minutes): no host is told a thread is on screen, so the phone still hears.
  focusSignal.awaitAttention();
  void nativeAttention.present().then(
    (present) => focusSignal.attention(present),
    () => focusSignal.attention(true),
  );
  nativeAttention.onChange((present) => focusSignal.attention(present));
  // A hidden document shows no thread: its rows may wait for the host's window.
  focusSignal.visible(document.visibilityState === "visible");
  // Hidden is told a task later: a document unloading (a reload, a close) goes hidden first and never runs that task,
  // so no host hears what the closing socket clears anyway (src/main/server/focus.ts `drop`).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") focusSignal.visible(true);
    else setTimeout(() => focusSignal.visible(document.visibilityState === "visible"), 0);
  });
  window.addEventListener("focus", () => focusSignal.window(true));
  window.addEventListener("blur", () => {
    setTimeout(() => focusSignal.window(document.hasFocus()), 0);
  });
}

/** The hosts the main process keeps keys for join the registry (or update their routes). */
export async function loadSavedEnvironments(local: EnvLink = registry.linkOf(LOCAL_ENVIRONMENT_ID)): Promise<void> {
  try {
    const rows = await local.request<SavedEnvironmentRow[]>("remote.environments.list");
    const keep = new Set([LOCAL_ENVIRONMENT_ID]);
    for (const row of rows) {
      keep.add(row.id);
      registry.add(savedEnvironment(row));
    }
    // A far computer rides a saved host's lane (lib/farHosts.ts): it goes with that host, or when the host's list drops it.
    for (const env of registry.environments()) if (!keep.has(env.id) && !(env.via && keep.has(env.via))) registry.remove(env.id);
  } catch (e) {
    console.error(`${TAG} saved environments:`, e);
  }
}

async function report(link: EnvLink): Promise<void> {
  try {
    const doctor = await probeDoctor(link.environmentId);
    const providers = Object.entries(doctor)
      .map(([id, r]) => `${id} ${!r?.found ? "missing" : r.error ? "error" : "ok"}`)
      .join(", ");
    console.info(`${TAG} ${link.environmentId} connected ${link.transport?.url ?? ""}, providers: ${providers}`);
  } catch (e) {
    console.error(`${TAG} ${link.environmentId} handshake failed:`, e);
  }
}
