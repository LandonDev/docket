// A message's menu: Copy, Send to thread…, Report to Docket… (docs/agents/send-to-thread.md).
import type { ReactElement } from "react";
import { Copy, Flag, Forward } from "../../chrome/icons";
import { RowsContextMenu, RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { openSendToThread, type ForwardSource } from "../../lib/sendToThreadPort";
import { playCue } from "../../lib/sounds";
import { IconAction } from "./IconAction";

/** The two ways a message leaves its thread, the same rows wherever they are offered. */
const SEND_ROWS: MenuRow[] = [
  { kind: "item", id: "send", label: "Send to thread…", icon: Forward },
  { kind: "item", id: "report", label: "Report to Docket…", icon: Flag },
];

function sendPick(pick: string, source: ForwardSource | null): void {
  if (!source || (pick !== "send" && pick !== "report")) return;
  openSendToThread({ kind: pick, source });
}

/**
 * A right-click on a message, his or a thread's: Copy message, then Send to
 * thread… and Report to Docket…. The body mounts with the first right-click:
 * a transcript holds hundreds of messages and few are ever asked. `source`
 * is read at the press, so a message still landing sends what it holds
 * then; null (no thread around it, a design page) leaves Copy alone. With no
 * `onCopy` (a forward whose words are not read back yet) there is no menu.
 */
export function MessageMenu({ source, onCopy, children }: { source: () => ForwardSource | null; onCopy?: () => void; children: ReactElement }) {
  return (
    <RowsContextMenu
      label="Message actions"
      lazyMount
      rowsFor={() => (onCopy ? [{ kind: "item", id: "copy", label: "Copy message", icon: Copy }, ...(source() ? [{ kind: "sep" } as const, ...SEND_ROWS] : [])] : [])}
      onPick={(pick) => {
        if (pick !== "copy") return sendPick(pick, source());
        playCue("copy");
        onCopy?.();
      }}
    >
      {children}
    </RowsContextMenu>
  );
}

/**
 * The Send icon beside a message's Copy: a menu of the same two rows. On a
 * closing line it stands with the line's own actions (`armed` as theirs).
 */
export function SendMessageButton({ source, armed = true }: { source: () => ForwardSource | null; armed?: boolean }) {
  return (
    <RowsMenu
      trigger={
        <IconAction label="Send to another thread" armed={false}>
          <Forward className="size-3.5" />
        </IconAction>
      }
      tip={armed ? { label: "Send to another thread" } : undefined}
      label="Send this message to another thread"
      rows={() => SEND_ROWS}
      onPick={(pick) => sendPick(pick, source())}
      side="top"
      align="center"
    />
  );
}
