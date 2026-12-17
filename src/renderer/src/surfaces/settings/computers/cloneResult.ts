import type { CloneAllResult } from "@server/shared/wireSchemas";
import { mayHaveReached } from "../../../lib/connection/transport";
import { refusalWords } from "../../../lib/settingsHome";

export function cloneFailures(done: CloneAllResult): string | null {
  const failed = done.results.filter((r) => !r.project && !r.cwd).map((r) => r.note).filter(Boolean);
  return failed.length ? failed.join("\n") : null;
}

export function cloneError(err: unknown): string {
  return mayHaveReached(err) ? "Cloning may still be running. Check Checkouts before trying again." : refusalWords(err);
}
