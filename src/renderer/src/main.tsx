import React, { Profiler, Suspense, lazy, useLayoutEffect } from "react";
import ReactDOM from "react-dom/client";
import { getVersion, listen } from "./lib/native";
import { installEditorKeys } from "./lib/editorKeys";
import { installHeldKeys } from "./lib/heldKeys";
import { installScrollActivity } from "./lib/scrollActivity";
import App from "./App";
import { ConfirmGate } from "./chrome/ConfirmGate";
/* The toast stack rides its own chunk: sonner is not part of the first paint. */
const Toaster = lazy(() => import("./components/ui/toaster").then((m) => ({ default: m.Toaster })));
import { initAppearance } from "./lib/appearance";
import { initMotion } from "./lib/motion";
import { MotionRoot } from "./motion/lite";
import { initPlaceScheme } from "./lib/placeScheme";
import { initSounds } from "./lib/sounds";
import { focusSignal } from "./lib/tcserver/commands";
import { initServerLink } from "./lib/tcserver/link";
import { markUsable } from "./lib/tcserver/openPhase";
import { askLaunchMirror, hydrateFromLaunchMirror, installLaunchMirror } from "./lib/tcserver/launchMirror";
import { registry } from "./lib/connection";
import { sessionStore } from "./lib/tcserver/store";
import { workspaceStore } from "./lib/tcserver/workspaces";
import { inboxStore } from "./lib/inboxStore";
import { rulesStore } from "./lib/tcserver/rules";
import { workSwitch } from "./lib/workSwitch";
import { slashCommandStore } from "./lib/tcserver/slashCommands";
import { handleQuitRequested, loadBootWorkspace, persistLiveWorkspace } from "./lib/appLifecycle";
import { consumeInstalledUpdate } from "./lib/updateNotice";
import { bootstrapWorkspace } from "./stores/bootstrap";
import { installSubscriptions } from "./stores/subscriptions";
import { accountsStore } from "./stores/accounts";
import { warmRecentTabsAtBoot } from "./lib/sessionPrefetch";
import { updateStore } from "./lib/updateStore";
import { initAppshots } from "./lib/appshots";
import { recordCommit } from "./lib/renderProfile";
import { reportRendererError } from "./lib/rendererErrors";
import { installPreloadReload } from "./lib/preloadReload";
import { RootBoundary } from "./chrome/RootBoundary";
import "./index.css";

// The launch mirror's one ask goes first, so main answers it (from its own read
// while the server boots) beside this chunk's evaluation; never a sync IPC.
performance.mark("tc:launch-mirror:start");
const mirrorRead = askLaunchMirror();
// Before every other key listener: a picture that holds the keyboard in full screen hears its keys alone.
installHeldKeys();
// A lazy chunk that fails to load reloads the window once (lib/preloadReload.ts).
installPreloadReload();
// Before App mounts its own window listener: the editor claims its chords first.
installEditorKeys();
installScrollActivity();
initAppearance();
initMotion();
initPlaceScheme();
initSounds();
// The stores follow the registry: one link per environment, attached as
// each is added; then boot registers environment zero.
sessionStore.connect(registry);
// Another host's thread on screen loads first; the rest take turns (lib/tcserver/catchUp.ts).
sessionStore.followShown(focusSignal);
workspaceStore.connect(registry);
inboxStore.connect(registry);
rulesStore.connect(registry);
slashCommandStore.connect(registry);
accountsStore.connect(registry);
workSwitch.connect(registry);
// Before environment zero and before the first render: every host's rows as
// the launch mirror last saw them, so the rail is whole on its first frame
// and a host that answers late (or not at all) still has its section.
const mirrorHydrated = mirrorRead.then((snapshot) => {
  try {
    hydrateFromLaunchMirror(snapshot);
    performance.mark("tc:launch-mirror");
    performance.measure("tc:launch-mirror", "tc:launch-mirror:start", "tc:launch-mirror");
  } finally {
    initServerLink();
    installLaunchMirror();
    updateStore.start();
    initAppshots();
  }
});

function dismissBootSplash() {
  const splash = document.getElementById("boot-splash");
  if (!splash || splash.dataset.dismissed === "1") return;
  splash.dataset.dismissed = "1";
  const fade = () => {
    document.documentElement.classList.add("ready");
    // Launch-timing probe (scripts/e2e-launch-timing.ts): the UI is on screen.
    performance.mark("tc:ready");
    // The shell has painted from the primary host: the second phase of every host's open may run now
    // (lib/tcserver/openPhase.ts); a saved host still listing never holds it.
    markUsable();
    // The rail's first full paint (scripts/e2e-launch-mirror.ts): every
    // host's rows are on screen, listed or painted from the launch mirror.
    void sessionStore.whenPainted().then(() => {
      requestAnimationFrame(() => requestAnimationFrame(() => performance.mark("tc:rail-complete")));
    });
    splash.classList.add("boot-splash-out");
    // The fade is 120ms (index.html); the cover leaves a frame or two after it.
    window.setTimeout(() => splash.remove(), 150);
  };
  // useLayoutEffect runs before paint. Two frames later the app is on
  // screen, so the fade reveals UI instead of the desktop blur.
  requestAnimationFrame(() => {
    requestAnimationFrame(fade);
  });
}

function BootGate({ children }: { children: React.ReactNode }) {
  useLayoutEffect(() => {
    dismissBootSplash();
  }, []);
  return children;
}

// Dev and measurement builds (TEMP_CODE_PROFILE=1, where react-dom/client is
// the profiling reconciler) count every root commit for `__app.profile`; a
// release build renders the bare tree.
const PROFILED = import.meta.env.DEV || import.meta.env.TEMP_CODE_PROFILE === "1";

function Root() {
  const tree = (
    <BootGate>
      <App />
      <ConfirmGate />
      <Suspense fallback={null}>
        <Toaster />
      </Suspense>
    </BootGate>
  );
  return PROFILED ? (
    <Profiler id="app" onRender={recordCommit}>
      {tree}
    </Profiler>
  ) : (
    tree
  );
}

void listen("quit_requested", () => {
  void handleQuitRequested();
});
void listen("persist_requested", () => {
  void persistLiveWorkspace();
});

// The running version decides whether the "Updated to X" marker is true;
// a failed install relaunches the old build with the marker still set.
const runningVersion = getVersion().catch(() => "");

void Promise.all([mirrorHydrated.then(() => loadBootWorkspace()), runningVersion]).then(
  ([{ windowTransfer, resumed, history, historyCwd }, version]) => {
    const installedUpdate = windowTransfer ? null : consumeInstalledUpdate(undefined, version);
    bootstrapWorkspace({
      windowTransfer,
      resumed,
      history,
      historyCwd,
      installedUpdate,
    });
    // The stores are full; the effects that follow them start before the first render.
    installSubscriptions();
    // Every render error reaches stalls.log as one line; one no surface's
    // boundary held leaves "Something broke" and Reload window, never a
    // blank window.
    ReactDOM.createRoot(document.getElementById("root") as HTMLElement, {
      onUncaughtError: (error) => reportRendererError("uncaught", error),
      onCaughtError: (error) => reportRendererError("caught", error),
    }).render(
      <React.StrictMode>
        <RootBoundary>
          <MotionRoot>
            <Root />
          </MotionRoot>
        </RootBoundary>
      </React.StrictMode>,
    );
    warmRecentTabsAtBoot();
    // The idle warm, off the first paint (lib/idleWarm.ts).
    void import("./lib/idleWarm").then((m) => m.warmAtIdle(), () => {});
    // Themes and models on every computer (lib/appearanceSync.ts), off the first paint.
    void import("./lib/appearanceSync").then((m) => m.startAppearanceSync(), () => {});
  },
);
