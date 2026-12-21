import { runningPort } from "../../../lib/runningPort";
import { defineChunk } from "../../../lib/lazyChunk";

const RunningSection = defineChunk("runningSection", () => import("./RunningSection")).surface("RunningSection");
const ComputerRunning = defineChunk("computerRunning", () => import("./ComputerRunning")).surface("ComputerRunning");

/**
 * One Docket's Running screens in the shared panel and computer page (lib/runningPort.ts): bound at load by the
 * root, so the old app never draws them or asks `running.get`.
 */
export function bindRunning(): () => void {
  runningPort.parts = { Section: RunningSection, Computer: ComputerRunning };
  return () => void (runningPort.parts = null);
}
