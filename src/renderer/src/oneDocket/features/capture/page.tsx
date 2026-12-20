import { createRoot } from "react-dom/client";
import type { MirrorEnvironment } from "@shared/launchMirror";
import { initMotion } from "../../../lib/motion";
import { AimPage, type AimBridge, type TargetList } from "./AimPage";
import { sheetLinks } from "./links";
import "../../../index.css";

/**
 * The marks sheet's entry (src/renderer/aim.html, src/main/aim/panel.ts): One
 * Docket's own small page, so nothing of the main window loads here, the
 * classic app imports nothing of it, and nothing of this is in the main
 * window's first paint. It is in no workspace, so it wears the system's
 * light or dark, as main painted its window (boot.js reads `scheme`).
 */
type Preload = AimBridge & { platform: string; port(): Promise<number | null>; onScheme(fn: (scheme: "dark" | "light") => void): () => void };
const preload = (window as unknown as { aim: Preload }).aim;

// The system's appearance changed: the page follows in one step, no property easing through the change.
preload.onScheme((scheme) => {
  const root = document.documentElement;
  const hold = document.createElement("style");
  hold.textContent = "*,*::before,*::after{transition:none !important}";
  document.head.appendChild(hold);
  root.classList.toggle("theme-light", scheme === "light");
  void root.offsetHeight;
  requestAnimationFrame(() => hold.remove());
});

// The saved computers as the last target list named them: a send opens the one its target is on.
let environments: readonly MirrorEnvironment[] = [];
const bridge: AimBridge = {
  ...preload,
  targets: async () => {
    const list = (await preload.targets()) as TargetList | null;
    if (list) environments = list.environments;
    return list;
  },
};
const links = sheetLinks(() => preload.port(), preload.platform, () => environments);

initMotion();
createRoot(document.getElementById("root")!).render(<AimPage bridge={bridge} links={{ link: (environmentId) => links.to(environmentId), busy: links.busy, idle: links.idle }} />);
