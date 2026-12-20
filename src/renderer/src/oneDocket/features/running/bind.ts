import { runningPort } from "../../../lib/runningPort";
import { ComputerRunning } from "./ComputerRunning";
import { RunningSection } from "./RunningSection";

/**
 * One Docket's Running screens in the shared panel and computer page (lib/runningPort.ts): bound at load by the
 * root, so the old app never draws them or asks `running.get`.
 */
export function bindRunning(): () => void {
  runningPort.parts = { Section: RunningSection, Computer: ComputerRunning };
  return () => void (runningPort.parts = null);
}
