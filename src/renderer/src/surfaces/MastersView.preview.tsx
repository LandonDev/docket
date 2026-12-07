// A preview page for `bun run ui:preview
// src/renderer/src/surfaces/MastersView.preview.tsx#MastersStates --shot`:
// the Masters page under its header, at two, eight and twenty masters and in
// its other states, each in a frame of its own width. Rendered by nothing in
// the app.
import { MastersHeader, MastersPage } from "./MastersView";
import fixtures, { FIXTURE_NOW } from "./MastersView.fixtures";

export const previewClock = FIXTURE_NOW;

export function MastersStates({ only }: { only?: number[] }) {
  const shown = only ? only.map((i) => fixtures[i]).filter(Boolean) : fixtures;
  return (
    <div className="flex flex-col gap-8 p-4">
      {shown.map((fixture) => (
        <figure key={fixture.name} className="m-0 flex flex-col gap-2">
          <figcaption className="text-xs text-muted-foreground">{fixture.name}</figcaption>
          <div className="flex w-full flex-col border border-border bg-background" style={{ maxWidth: fixture.width, height: fixture.height }}>
            <MastersHeader besideRail />
            <MastersPage {...fixture.props} />
          </div>
        </figure>
      ))}
    </div>
  );
}
