import { HarnessIcon } from "../../../../chrome/HarnessIcon";
import { asHarness } from "../../../../lib/tcserver/store";
import { modelVendor } from "../../../../lib/threads/agents";

/** A thread's mark: its model's maker, else its harness. It says a thread's name is a thread's, so a thread titled "You" never reads as him. */
export function ThreadMark({ provider, model, className }: { provider: string; model: string; className?: string }) {
  return <HarnessIcon harness={modelVendor(provider, model) ?? asHarness(provider)} className={className ?? "size-3 shrink-0"} />;
}
