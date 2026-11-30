// bun run ui:preview src/renderer/src/work/shell/TargetOverSheet.preview.tsx#TargetOverSheet --shot --fresh
// A project's Target calendar opened from its settings sheet: the real Sheet and the real Target field, pressed once
// it mounts, so the calendar's portal stands beside the sheet's and the shot shows which is on top.
import { useEffect, useRef } from "react";
import { TargetField } from "work-kit/projects";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "../../components/ui/sheet";
import { FieldRow } from "../../chrome/DialogField";

export function TargetOverSheet() {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const press = setTimeout(() => row.current?.querySelector("button")?.click(), 30);
    return () => clearTimeout(press);
  }, []);
  return (
    <div data-preview-stage className="relative h-[560px] w-[864px] bg-background">
      <Sheet open>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>Spring LAN</SheetTitle>
          </SheetHeader>
          <div ref={row} className="px-5">
            <FieldRow label="Target">
              <TargetField aria-label="Target" value={new Date(2027, 2, 14).getTime()} onChange={() => {}} className="h-7 w-36 text-[13px] tabular-nums" />
            </FieldRow>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
