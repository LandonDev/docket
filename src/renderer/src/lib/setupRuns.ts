import { useEffect, useState } from "react";
import { runLine } from "@server/shared/setupRun";
import { onDevicesPush, readSetupRuns } from "./devicesClient";

/**
 * Each computer being set up, as Overview says it ("Setting up, 7 of 12"; src/shared/setupRun.ts `runLine`): the box's
 * records read through this window's own host, again on each push about one. Empty in a browser (the read is local),
 * while it waits, and when the box is out of reach.
 */
export function useSetupLines(skip = false): ReadonlyMap<string, string> {
  const [lines, setLines] = useState<ReadonlyMap<string, string>>(() => new Map());
  useEffect(() => {
    if (skip) return;
    let live = true;
    const read = (): void =>
      void readSetupRuns().then(
        ({ runs }) => {
          if (!live) return;
          const next = new Map<string, string>();
          for (const run of runs) {
            const line = runLine(run);
            if (line) next.set(run.envId, line);
          }
          setLines(next);
        },
        () => {},
      );
    read();
    const off = onDevicesPush({ run: read, computers: read });
    return () => {
      live = false;
      off();
    };
  }, [skip]);
  return lines;
}
