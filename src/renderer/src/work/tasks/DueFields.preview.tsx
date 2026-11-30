// bun run ui:preview src/renderer/src/work/tasks/DueFields.preview.tsx#DueFieldsPreview --shot --fresh
// New task's Due and Time, as its dialog draws them: a day with a time, a day alone, and no day yet.
import { useState } from "react";
import { DueFields } from "./NewTaskDialog";

function One({ day: first, time: at }: { day: string; time: string }) {
  const [day, setDay] = useState(first);
  const [time, setTime] = useState(at);
  return <DueFields day={day} time={time} onDay={setDay} onTime={setTime} />;
}

export function DueFieldsPreview() {
  return (
    <div className="flex w-[400px] flex-col gap-6">
      <One day="2026-12-04" time="16:30" />
      <One day="2026-12-04" time="" />
      <One day="" time="" />
    </div>
  );
}
