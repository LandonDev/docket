import React, { Profiler, Suspense, lazy, useLayoutEffect } from "react";
import ReactDOM from "react-dom/client";
import { getVersion, listen, sendLaunchFirstPaint, windowSlot, onLeaveRequested } from "./lib/native";
import { installEditorKeys } from "./lib/editorKeys";
import { installHeldKeys } from "./lib/heldKeys";
import { installScrollActivity } from "./lib/scrollActivity";
import App from "./App";
import { defineChunk, settled } from "./lib/lazyChunk";
import { bootChoice, restartClassic } from "./root/choice";
import { ConfirmGate, FolderLookGate } from "./chrome/ConfirmGate";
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
import { askLaunchSnapshot, hydrateFromLaunchSnapshot, launchPanesReady, paintsFromLaunch } from "./lib/tcserver/launchSnapshotHydrate";
import { registry } from "./lib/connection";
import { sessionStore } from "./lib/tcserver/store";
import { emptyFold, foldPage } from "./lib/tcserver/fold";
import { transcriptTailCache } from "./lib/tcserver/tailCache";
import { prewarmMarkdownTexts, warmParseWorker } from "./lib/markdownParse";
import { plainParagraphs } from "./surfaces/AgentMarkdown";
import { whenIdle } from "./lib/hoverPrefetch";
import type { Block } from "./lib/session";
import { workspaceStore } from "./lib/tcserver/workspaces";
import { inboxStore } from "./lib/inboxStore";
import { rulesStore } from "./lib/tcserver/rules";
import { workSwitch } from "./lib/workSwitch";
import { slashCommandStore } from "./lib/tcserver/slashCommands";
import { mayLeave, whenAsked } from "./lib/lastWord";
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

// The launch snapshot's one ask goes first, so main answers it (from its own read
// while the server's half loads) beside this chunk's evaluation; never a sync IPC.
// It carries the launch mirror; a snapshot without one asks for the mirror alone.
performance.mark("tc:launch-mirror:start");
// The root boundary owns a failed import as well as a failed first render.
const alternateLayout = bootChoice();
const oneAppChunk = alternateLayout ? defineChunk("One Docket", () => import("./oneDocket/root/OneApp")) : null;
// Preload the One Docket chunk in parallel with launchSnapshot/launchMirror/bootRead instead of waiting for first render.
const oneAppReady = oneAppChunk ? oneAppChunk.load().catch(() => undefined) : undefined;
const LaunchApp = oneAppChunk
  ? lazy(() => {
      const loaded = oneAppChunk.loaded();
      return (loaded ? settled(loaded) : oneAppChunk.load()) as unknown as Promise<{ default: typeof App }>;
    })
  : App;
const launchRead = askLaunchSnapshot().then(async (snapshot) => ({
  snapshot,
  mirror: snapshot?.mirror ?? (await askLaunchMirror()),
}));
// Before every other key listener: a picture that holds the keyboard in full screen hears its keys alone.
installHeldKeys();
// A lazy chunk that fails to load reloads the window once (lib/preloadReload.ts).
installPreloadReload();
// Before App mounts its own window listener: the editor claims its chords first.
installEditorKeys();
installScrollActivity();
initAppearance();
initMotion();
// One Docket's frame names the workspace on screen; Classic's rail does.
initPlaceScheme(bootChoice());
initSounds();
// The stores follow the registry: one link per environment, attached as
// each is added; then boot registers environment zero.
sessionStore.connect(registry);
// Another host's thread on screen loads first; the rest take turns (lib/tcserver/catchUp.ts).
sessionStore.followShown(focusSignal);
// Pre-parse the newest settled markdown blocks off the main thread as soon as a
// tail arrives (from network, hover/press prefetch, neighbor warm, or tail cache)
// so AgentMarkdown mounts its parsed tree on Frame 1 instead of an invisible <pre>.
const prewarmBlocks = (blocks: readonly Block[], limit = 12): void => {
  const texts: string[] = [];
  for (let i = blocks.length - 1; i >= 0 && texts.length < limit; i--) {
    const b = blocks[i];
    if ((b.role !== "assistant" && b.role !== "plan") || b.streaming || !b.text) continue;
    if (plainParagraphs(b.text) !== null) continue;
    texts.push(b.text);
  }
  if (texts.length === 0) return;
  texts.reverse();
  prewarmMarkdownTexts(texts, limit);
};
sessionStore.onTailWarm({
  blocks: (blocks) => prewarmBlocks(blocks, 12),
  rows: (rows) => prewarmBlocks(foldPage(emptyFold(), rows, "").blocks, 8),
});
workspaceStore.connect(registry);
inboxStore.connect(registry);
rulesStore.connect(registry);
slashCommandStore.connect(registry);
accountsStore.connect(registry);
workSwitch.connect(registry);
// Before environment zero and before the first render: every host's rows as
// the launch mirror last saw them, so the rail is whole on its first frame
// and a host that answers late (or not at all) still has its section.
const mirrorHydrated = launchRead.then(({ snapshot, mirror }) => {
  try {
    hydrateFromLaunchMirror(mirror);
    // The threads on screen get their newest rows, and this window its saved layout (launchSnapshotHydrate.ts).
    hydrateFromLaunchSnapshot(snapshot, windowSlot());
    performance.mark("tc:launch-mirror");
    performance.measure("tc:launch-mirror", "tc:launch-mirror:start", "tc:launch-mirror");
    // Their panes' chunks, while main is idle: the first render waits for them (bounded), never a skeleton. Boxed,
    // so the boot workspace's read goes beside them, not after.
    return { panes: paintsFromLaunch() ? launchPanesReady(snapshot, windowSlot(), undefined, oneAppReady) : undefined };
  } finally {
    // Nothing to paint without the server: main loads its half now rather than wait for a frame.
    if (!paintsFromLaunch()) sendLaunchFirstPaint();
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
    // Hydrate cached transcript tails from IndexedDB after first paint so clicks on
    // previously viewed threads paint synchronously in 0 ms while reconciling with the host,
    // and boot the markdown parse worker while idle so the first cold open pays zero boot cost.
    void transcriptTailCache.hydrate();
    whenIdle(warmParseWorker);
    // The rail's first full paint (scripts/e2e-launch-mirror.ts): every
    // host's rows are on screen, listed or painted from the launch mirror.
    void sessionStore.whenPainted().then(() => {
      requestAnimationFrame(() => requestAnimationFrame(() => performance.mark("tc:rail-complete")));
    });
    splash.classList.add("boot-splash-out");
    // The first frame is up: main loads the server's half now (src/main/index.ts).
    sendLaunchFirstPaint();
    // The fade is 120ms (index.html); the cover leaves a frame or two after it.
    window.setTimeout(() => splash.remove(), 150);
  };
  // useLayoutEffect runs before paint; the frame after it draws the app
  // under the fade's first step, so the fade reveals UI, never the desktop.
  requestAnimationFrame(fade);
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
      <LaunchApp />
      <ConfirmGate />
      <FolderLookGate />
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
whenAsked(() => onLeaveRequested(mayLeave));
void listen("persist_requested", () => {
  void persistLiveWorkspace();
});

// The running version decides whether the "Updated to X" marker is true;
// a failed install relaunches the old build with the marker still set.
const runningVersion = getVersion().catch(() => "");

const bootRead = mirrorHydrated.then(async ({ panes }) => {
  const boot = await loadBootWorkspace();
  await panes;
  return boot;
});

void Promise.all([bootRead, runningVersion]).then(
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
        <RootBoundary onFailure={dismissBootSplash} restartClassic={alternateLayout ? restartClassic : undefined}>
          <MotionRoot>
            {alternateLayout ? <Suspense fallback={null}><Root /></Suspense> : <Root />}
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
