// A preview page for `bun run ui:preview
// src/renderer/src/surfaces/computers/LoadSection.preview.tsx#LoadStates --shot`:
// a computer's Load section under its heading, in each of its states, each in a
// frame of a Settings page's width. Rendered by nothing in the app.
import { PageSection } from "../../components/page";
import fixtures from "./LoadSection.fixtures";
import { LoadBody } from "./LoadSection";

const noop = (): void => {};

export function LoadStates({ only }: { only?: number[] }) {
  const shown = only ? only.map((i) => fixtures[i]).filter(Boolean) : fixtures;
  return (
    <div className="flex flex-col gap-8 p-4">
      {shown.map((fixture) => (
        <figure key={fixture.name} className="m-0 flex flex-col gap-2">
          <figcaption className="text-xs text-muted-foreground">{fixture.name}</figcaption>
          <div className="flex w-full flex-col border border-border bg-background px-6 py-4" style={{ maxWidth: fixture.width }}>
            <PageSection title="Load">
              <LoadBody host={fixture.host} show={fixture.show} onOpenThread={noop} />
            </PageSection>
          </div>
        </figure>
      ))}
    </div>
  );
}
