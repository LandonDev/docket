import { useState } from "react";
import { watchingLine } from "@server/shared/video/watchWords";
import { stopWatchers, useVideoWatchers } from "../lib/videoWatchers";
import { Eye } from "./icons";
import { RailRow } from "./RailRow";

/**
 * The sign on a watched computer (docs/agents/live-video.md "The sign"): the rail foot's first row while a window or
 * phone elsewhere watches this computer's windows, "MacBook Pro is watching", its names first so a narrow rail keeps who (the menu bar says "Being watched from"), or
 * drives its whole screen, "MacBook Pro is driving". The row is his Stop: every stream of this computer to elsewhere ends at once, a Take over with them, and the row
 * leaves with the last. It never animates.
 */
export function WatchedLineView({ names, drivers = [], stopping = false, onStop }: { names: readonly string[]; drivers?: readonly string[]; stopping?: boolean; onStop: () => void }) {
  const line = watchingLine(names, drivers);
  if (!line) return null;
  return (
    <RailRow
      icon={Eye}
      // a string label is its own tooltip while the rail cuts it; foreground, as a sign and not a destination
      label={line}
      ariaLabel={`${line}. Stop`}
      className="text-foreground"
      trailing="Stop"
      disabled={stopping}
      onClick={onStop}
      data-watched-line=""
    />
  );
}

export function WatchedLine() {
  const watchers = useVideoWatchers();
  const [stopping, setStopping] = useState(false);
  const stop = () => {
    setStopping(true);
    // a Stop that failed leaves the row as it was: he presses it again
    void stopWatchers().catch(() => undefined).finally(() => setStopping(false));
  };
  return <WatchedLineView names={watchers.map((w) => w.name)} drivers={watchers.filter((w) => w.driving).map((w) => w.name)} stopping={stopping} onStop={stop} />;
}
