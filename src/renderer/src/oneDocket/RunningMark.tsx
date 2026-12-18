import { StatusMark } from "../components/ui/status";
import { useReducedMotion } from "../lib/motion";

// The shared spinner turns even under reduced motion. Use its still variant here.
export function RunningMark() {
  const still = useReducedMotion();
  return <StatusMark state="working" word={false} still={still} />;
}

export function runningLabel(label: string, count: number) {
  return count ? `${label}, ${count} running` : label;
}
