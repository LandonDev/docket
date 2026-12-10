// A preview page for `bun run ui:preview
// src/renderer/src/surfaces/LoadView.preview.tsx#LoadStates --shot`: the Load
// page under its header in each of its states, each in a frame of its own
// width. Rendered by nothing in the app.
import { LoadHeader, LoadPage } from "./LoadView";
import fixtures from "./LoadView.fixtures";
import { takeOwn } from "../lib/hostFacts";

// Each computer's threads line, as its own facts would say it.
takeOwn("local", { environmentId: "env_mac", facts: { threads: { at: 1, running: 2, waiting: 0, cap: 6, free: 4 } } });
takeOwn("box", { environmentId: "env_box", facts: { threads: { at: 1, running: 8, waiting: 3, cap: 8, free: 0 } } });

export function LoadStates({ only }: { only?: number[] }) {
  const shown = only ? only.map((i) => fixtures[i]).filter(Boolean) : fixtures;
  return (
    <div className="flex flex-col gap-8 p-4">
      {shown.map((fixture) => (
        <figure key={fixture.name} className="m-0 flex flex-col gap-2">
          <figcaption className="text-xs text-muted-foreground">{fixture.name}</figcaption>
          <div className="flex w-full flex-col border border-border bg-background" style={{ maxWidth: fixture.width, height: fixture.height }}>
            <LoadHeader besideRail />
            <LoadPage {...fixture.props} />
          </div>
        </figure>
      ))}
    </div>
  );
}
