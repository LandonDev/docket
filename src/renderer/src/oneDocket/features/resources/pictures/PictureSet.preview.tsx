// A preview frame for `bun scripts/ui-preview.ts src/renderer/src/oneDocket/features/resources/pictures/PictureSet.preview.tsx#SetOpened --shot`:
// the set as it opens, in the app's large dialog under its title. A still page is as tall as all its fixtures, so the
// dialog's `100vh` is not a window's: the stage below stands for a window 820px tall and the dialog takes its height
// from it. Resources itself is not drawn behind the scrim (it reads live hosts).
import type { PictureSetView } from "@shared/contract-resources-pictures";
import { SetWindow } from "./PictureSet";

export function SetOpened({ title, view, gone }: { title: string; view: PictureSetView | null; gone: string | null }) {
  return (
    <div data-preview-stage="" style={{ height: 820 }} className="overflow-hidden rounded-lg bg-background">
      <style>{`[data-preview-stage] [data-slot="dialog-content"] { height: calc(100% - 4rem); max-height: calc(100% - 4rem); }`}</style>
      <SetWindow title={title} view={view} gone={gone} edit={async () => true} onClose={() => {}} />
    </div>
  );
}
