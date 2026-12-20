// bun run ui:preview src/renderer/src/oneDocket/features/justGo.preview.tsx#GoComposer --shot --fresh
// A master's composer while his words carry a go (justGo.tsx): Send says "Send and start the plan" on its face, then is
// busy until the host answers. Made-up words only.
import type { ComponentProps } from "react";
import { DockedComposerPreview } from "../../chrome/Composer.preview";
import { GO_SEND_WORDS } from "./justGo";

export function GoComposer({ id, busy = false }: { id: string; busy?: boolean } & Partial<ComponentProps<typeof DockedComposerPreview>>) {
  return <DockedComposerPreview id={id} master draft="just go" composerProps={{ sendWords: () => GO_SEND_WORDS, sendBusy: busy }} />;
}
