import { StatusMark } from "../components/ui/status";
import { useReducedMotion } from "../lib/motion";

// The shared spinner turns even under reduced motion. Use its still variant here.
export function RunningMark() {
  const still = useReducedMotion();
  return <StatusMark state="working" word={false} still={still} />;
}

/** A tab's tip: its name and how many threads are at work under it, at any depth. */
export function runningLabel(label: string, count: number) {
  return count ? `${label}, ${count} working` : label;
}
