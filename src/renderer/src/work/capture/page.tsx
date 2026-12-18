import { createRoot } from "react-dom/client";
import { initMotion } from "../../lib/motion";
import { captureHost } from "./client";
import { CapturePage, type CaptureBridge } from "./CapturePage";
import "../../index.css";

/**
 * The capture window's entry (src/renderer/capture.html, src/main/capture.ts):
 * its own small page, so nothing of the main window loads here and nothing of
 * this is in the main window's first paint. It is in no workspace, so it is
 * dark, as main painted it.
 */
/** src/preload/capture.ts, as this page sees it. */
type Preload = CaptureBridge & { port(): Promise<number | null>; scheme(scheme: "dark" | "light"): void };
const bridge = (window as unknown as { capture: Preload }).capture;

document.documentElement.classList.remove("theme-light");
bridge.scheme("dark");

initMotion();
createRoot(document.getElementById("root")!).render(<CapturePage host={captureHost(() => bridge.port())} bridge={bridge} />);
