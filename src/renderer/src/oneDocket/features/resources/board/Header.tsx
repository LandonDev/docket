import { useRef, useState } from "react";
import { clockWords } from "@shared/etaWords";
import { MoreHorizontal, Workflow, X } from "../../../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../../../chrome/menuRows";
import { IconButton } from "../../../../chrome/TitleBar";
import { TruncateTip } from "../../../../components/tip";
import { Button } from "../../../../components/ui/button";
import { ChatToggle } from "../../../../surfaces/threads/SplitShell";
import { change, failed } from "../actions";
import { ThreadMark } from "./marks";
import { renameBoard, type OpenBoard } from "./store";

/**
 * A board's one header row, the way the Work canvas heads a file (docs/DESIGN.md "The canvas pane"): the kind's glyph,
 * the name (his press renames it in place), who made it and when, close; More and the conversation toggle at the end.
 */
export type HeaderActs = { undo: () => void; versions: () => void; readOnly: boolean };
export type ChatFold = { open: boolean; toggle: (open: boolean) => void };

export function BoardHeader({ board, acts, chat, onClose }: { board: OpenBoard; acts?: HeaderActs; chat?: ChatFold | null; onClose: () => void }) {
  const rows = (): MenuRow[] => [
    { kind: "item", id: "undo", label: "Undo your last change", disabled: !!acts?.readOnly },
    { kind: "sep" },
    { kind: "item", id: "versions", label: "Restore an earlier version…" },
  ];
  return (
    <div className="pointer-events-auto flex h-10 shrink-0 items-center gap-2 border-b border-border bg-background ps-4 pe-2">
      <Workflow aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <Name key={board.id} board={board} />
      <Byline board={board} />
      <IconButton label="Close board" onClick={onClose}>
        <X />
      </IconButton>
      <div className="ms-auto flex shrink-0 items-center gap-0.5">
        <RowsMenu
          label="Board actions"
          align="end"
          rows={rows}
          onPick={(pick) => (pick === "undo" ? acts?.undo() : acts?.versions())}
          trigger={
            <Button variant="ghost" size="icon-sm" aria-label="More for this board" className="text-muted-foreground" disabled={!acts}>
              <MoreHorizontal aria-hidden />
            </Button>
          }
        />
        {chat && <ChatToggle open={chat.open} onToggle={chat.toggle} />}
      </div>
    </div>
  );
}

/** The row's title. A press on it edits it where it stands: Enter keeps it through the row's rename, Escape puts it back. */
function Name({ board }: { board: OpenBoard }) {
  const { environmentId, id, title, naming } = board;
  const [draft, setDraft] = useState<string | null>(naming ? title : null);
  const open = useRef(!!naming);
  const start = () => {
    open.current = true;
    setDraft(title);
  };
  const finish = (keep: boolean) => {
    if (!open.current || draft === null) return;
    open.current = false;
    setDraft(null);
    const next = draft.trim();
    if (!keep || !next || next === title) return renameBoard(id, title);
    renameBoard(id, next);
    void change(environmentId, { act: "rename", id, title: next }).catch((err: unknown) => {
      renameBoard(id, title);
      failed(err);
    });
  };
  const text = "min-w-0 text-sm leading-5 font-semibold text-foreground";
  if (draft === null)
    return (
      <TruncateTip text={title}>
        <button type="button" onClick={start} className={`${text} -mx-1 truncate rounded-sm px-1 text-start focus-ring hover:bg-muted`}>
          {title}
        </button>
      </TruncateTip>
    );
  return (
    <input
      aria-label="Board name"
      autoFocus
      value={draft}
      maxLength={200}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          finish(true);
        } else if (event.key === "Escape") {
          // His Escape here cancels the name; it never closes the board.
          event.preventDefault();
          event.stopPropagation();
          finish(false);
        }
      }}
      className={`${text} -mx-1 max-w-80 rounded-sm bg-muted px-1 outline-none field-sizing-content`}
    />
  );
}

/** Who made it and when: the thread's mark and title (a thread's name never stands bare), else "You". */
function Byline({ board }: { board: OpenBoard }) {
  const { thread, madeAt } = board;
  return (
    <span className="flex min-w-0 items-center text-[13px] leading-5 text-muted-foreground">
      {thread && <ThreadMark provider={thread.provider} model={thread.model} className="me-1.5 size-3.5 shrink-0" />}
      <span className="truncate">{thread ? thread.title : "You"}</span>
      {madeAt ? <span className="shrink-0 whitespace-pre tabular-nums">{`, ${clockWords(madeAt, Date.now())}`}</span> : null}
    </span>
  );
}
