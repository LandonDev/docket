import { memo } from "react";
import { ArrowUpRight } from "../../../chrome/icons";
import { formatBytes } from "../../../lib/attachmentUpload";
import { cn } from "../../../lib/cn";
import { dayShort } from "../../../lib/duration";
import { KindGlyph } from "../../../work/files/KindGlyph";
import { NameField } from "../../../work/files/rowParts";
import { rightsWords, type Row } from "./rows";

export const ROW_PX = 28;
/** Name, size and when: the rights join them where a pane is wide, and when goes where it is narrow. */
export const COLUMNS = "grid grid-cols-[minmax(0,1fr)_64px] items-center gap-3 @sm/pane:grid-cols-[minmax(0,1fr)_72px_80px]";
export const WIDE = "@2xl/pane:grid-cols-[minmax(0,1fr)_96px_72px_80px]";

/** One thing in a folder. The list hears its presses and its drags: thousands of these hold no function of their own. */
export const RowLine = memo(function RowLine({ row, id, index, on, over, rights, naming, onNamed }: { row: Row; id: string; index: number; on: boolean; over: boolean; rights: boolean; naming: boolean; onNamed(name: string | null): void }) {
  const { file } = row;
  // what was found under the folder says where, after its own name
  const cut = row.name.lastIndexOf("/");
  const broken = file.kind === "link" && file.leadsTo === null;
  return (
    <div
      id={id}
      role="option"
      aria-selected={on}
      data-row={index}
      data-menu-id={row.name}
      draggable={!naming}
      className={cn(COLUMNS, rights && WIDE, "h-7 rounded-md px-2 text-[13px] leading-5", over ? "bg-accent/15" : on ? "bg-muted" : "hover:bg-foreground/5")}
    >
      <span className="flex min-w-0 items-center gap-2">
        <KindGlyph kind={row.kind} />
        {naming ? (
          <NameField name={row.name} folder={row.folder} onDone={onNamed} />
        ) : (
          <span className="flex min-w-0 items-center gap-1">
            <span data-files-name className={cn("min-w-0 truncate", broken ? "text-muted-foreground" : "text-foreground")}>{row.name.slice(cut + 1)}</span>
            {cut > 0 ? <span className="min-w-0 shrink-[3] truncate text-muted-foreground">{row.name.slice(0, cut)}</span> : null}
            {file.kind === "link" ? <ArrowUpRight aria-label={broken ? "A link to nothing" : `A link to ${file.target ?? "another place"}`} className="size-3 shrink-0 text-muted-foreground" /> : null}
          </span>
        )}
      </span>
      {rights ? <span className="hidden font-mono text-xs text-muted-foreground @2xl/pane:block">{rightsWords(file.mode)}</span> : null}
      <span className="text-end text-xs text-muted-foreground tabular-nums">{row.size === undefined ? "" : formatBytes(row.size)}</span>
      <span className="hidden truncate text-end text-xs text-muted-foreground tabular-nums @sm/pane:block">{row.changed ? dayShort(row.changed) : ""}</span>
    </div>
  );
});
