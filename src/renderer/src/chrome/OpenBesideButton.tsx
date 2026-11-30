import { Tip } from "../components/tip";
import { Button } from "../components/ui/button";
import { openBesidePicker } from "../lib/besidePort";
import { keyHint } from "../lib/keys";
import { useShownThreadId } from "../lib/rightPanel";
import { FilePlus } from "./icons";

export const OPEN_BESIDE_LABEL = "Open a file beside this chat";

/**
 * Open beside chat… as the title bar's button (docs/LAYOUT.md "Titlebar"): a Work thread in its own seat, left of ⋯
 * at its size and tone. It opens the one picker (lib/besidePort.ts), as ⌥⌘O does. Not while the pane shows a
 * subagent's view: what opens there is the thread's, not the view's.
 */
export function OpenBesideButton({ threadId }: { threadId: string }) {
  const shown = useShownThreadId(threadId);
  if (shown !== threadId) return null;
  return (
    <Tip label={OPEN_BESIDE_LABEL} shortcut={keyHint("alt+mod+O")} side="bottom">
      <Button
        variant="ghost"
        size="icon-sm"
        data-tauri-drag-region="false"
        data-open-beside-button
        aria-label={OPEN_BESIDE_LABEL}
        className="text-muted-foreground hover:text-foreground"
        onClick={() => openBesidePicker(threadId)}
      >
        <FilePlus />
      </Button>
    </Tip>
  );
}
