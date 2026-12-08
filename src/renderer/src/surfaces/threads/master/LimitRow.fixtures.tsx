// The board's limit row in the limits strip's words, for
// `bun run ui:preview src/renderer/src/surfaces/threads/master/LimitRow.fixtures.tsx#All --fresh --shot`.
import { LimitRowView } from "./BoardRows";

const run = async () => {};
const Row = (props: Omit<Parameters<typeof LimitRowView>[0], "clock">) => <LimitRowView clock="18m" {...props} />;

/** Each state of the row, at the board's narrow and wide widths. */
export const All = () => (
  <div className="flex flex-col gap-6 p-4">
    {[360, 640].map((width) => (
      // The board's list is the container its narrow rule reads (under 32rem: the title on two lines, the presses under the fact).
      <div key={width} className="@container flex flex-col bg-background" style={{ width }}>
        <Row limit={{ key: "a", title: "Fable is out until 3:10 PM", detail: "3 threads stopped" }} fix={{ label: "Resume as Opus", run }} />
        <Row limit={{ key: "b", title: "Fable is back", detail: "3 threads stopped" }} fix={{ label: "Resume all", run }} />
        <Row limit={{ key: "c", title: "Fable is out until 3:10 PM", detail: "3 threads stopped" }} fix={{ label: "Resume 1", run }} also={{ label: "Resume 2 as Opus", run }} />
        <Row limit={{ key: "d", title: "5-hour usage is out until about Thu 3:10 PM", detail: "2 threads resume then", quiet: true }} />
        {/* The host resumes them at the reset; Resume as Opus is his to take or leave: quiet, the press muted with it (R1-S10). */}
        <Row limit={{ key: "f", title: "Fable is out until 3:10 PM", detail: "3 threads resume then", quiet: true }} fix={{ label: "Resume as Opus", run }} />
        <Row limit={{ key: "e", title: "Fable is back", detail: "3 threads stopped" }} fix={{ label: "Resume all", run, held: "The box is offline" }} />
      </div>
    ))}
  </div>
);
