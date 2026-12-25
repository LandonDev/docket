import { useEffect, useRef } from "react";
import { ChevronRight, MoreHorizontal } from "../../../chrome/icons";
import { RowsMenu } from "../../../chrome/menuRows";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { cn } from "../../../lib/cn";
import { crumbsOf } from "./paths";

/** The folders over the last ones, once there are more than a pane has room for. */
const SHOWN = 3;
const CRUMB = "min-w-0 px-1 text-[13px] font-normal";

/** Where the pane is: each folder on the way a press, and the whole path as words he can type. */
export function PathBar({ folder, typing, onGo, onType, onTyped, onDropAt }: { folder: string; typing: string | null; onGo(folder: string): void; onType(first: string): void; onTyped(path: string | null): void; onDropAt(folder: string): Record<string, unknown> }) {
  if (typing !== null) return <PathField first={typing} onTyped={onTyped} />;
  const all = crumbsOf(folder);
  const over = all.length > SHOWN + 1 ? all.slice(0, all.length - SHOWN) : [];
  const shown = all.slice(over.length);
  return (
    // the room after the last folder takes a press too, as an address bar does
    <nav aria-label="Folder" className="flex min-w-0 flex-1 items-center self-stretch" onClick={(event) => event.target === event.currentTarget && onType(folder)}>
      {over.length ? (
        <span className="flex shrink-0 items-center">
          <RowsMenu
            label="Folders above"
            rows={over.map((c) => ({ kind: "item", id: c.path, label: c.name }))}
            onPick={onGo}
            trigger={
              <Button variant="ghost" size="icon-xs" aria-label="Folders above" className="text-muted-foreground">
                <MoreHorizontal />
              </Button>
            }
          />
          <ChevronRight aria-hidden className="size-3 shrink-0 text-muted-foreground" />
        </span>
      ) : null}
      {shown.map((crumb, index) => {
        const last = index === shown.length - 1;
        return (
          <span key={crumb.path} className={cn("flex min-w-0 items-center", last && index > 0 ? "max-w-[70%] shrink-0" : "shrink")}>
            {/* the top's own name is its slash: no mark stands between it and what is in it */}
            {index > 0 && shown[index - 1]!.name !== "/" ? <ChevronRight aria-hidden className="size-3 shrink-0 text-muted-foreground" /> : null}
            <Button variant="ghost" size="xs" aria-current={last ? "location" : undefined} className={cn(CRUMB, "shrink", last ? "text-foreground" : "text-muted-foreground")} onClick={() => (last ? onType(folder) : onGo(crumb.path))} {...onDropAt(crumb.path)}>
              <span className="truncate">{crumb.name}</span>
            </Button>
          </span>
        );
      })}
    </nav>
  );
}

function PathField({ first, onTyped }: { first: string; onTyped(path: string | null): void }) {
  const field = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.focus();
    // a whole path is there to be replaced; a `/` or a `~` he began with, to go on from
    if (first.length > 1) el.select();
    else el.setSelectionRange(first.length, first.length);
  }, [first]);
  const finish = (path: string | null): void => {
    if (done.current) return;
    done.current = true;
    onTyped(path);
  };
  return (
    <Input
      ref={field}
      aria-label="Path"
      defaultValue={first}
      spellCheck={false}
      autoComplete="off"
      className="h-7 min-w-0 flex-1 rounded-md px-1.5"
      onBlur={() => finish(null)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") finish(event.currentTarget.value);
        if (event.key === "Escape") finish(null);
      }}
    />
  );
}
