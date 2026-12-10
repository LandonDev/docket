// bun run ui:preview src/renderer/src/chrome/WatchedLine.fixtures.tsx#WatchedLinePreview
// WatchedLinePreview draws the sign at 200 and 260px, over the rail foot's next row, for one watcher and for two.
import { RailRow } from "./RailRow";
import { Settings } from "./icons";
import { WatchedLineView } from "./WatchedLine";

const cases: string[][] = [["MacBook Pro"], ["MacBook Pro", "iPhone"]];

export function WatchedLinePreview() {
  return (
    <div className="flex flex-wrap gap-4">
      {[200, 260].map((width) =>
        cases.map((names) => (
          <div key={`${width}-${names.length}`} className="bg-sidebar p-2" style={{ width }}>
            <WatchedLineView names={names} onStop={() => {}} />
            <RailRow icon={Settings} label="Settings" onClick={() => {}} />
          </div>
        )),
      )}
    </div>
  );
}

export const WatchedLineFixtures = cases.map((names) => ({ name: names.join(" and "), props: { names, onStop: "fn" } }));
