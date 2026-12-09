// Also send to: the `+` menu's submenu in a master's composer and the line its picks show as (rides talkChunk; the menu is open, so its chunk is in).
import { Button } from "../components/ui/button";
import { DropdownMenuCheckboxItem, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "../components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { TruncateTip } from "../components/tip";
import { alsoNames, masterPlace, otherMasters } from "../lib/alsoSend";
import { useSessionMetas, useSessionTitles } from "../lib/tcserver/store";
import { Users, X } from "./icons";

/**
 * The picks, in the box above the field: one 12px line on the field's text
 * edge (the row's 6px, the 28px `+`, 4px, the field's 4px), "Also to" muted,
 * the threads it also goes to in foreground as one comma run (they follow a
 * rename), then a 24px close that sends to this thread only.
 */
export function AlsoLine({ ids, onClear }: { ids: readonly string[]; onClear: () => void }) {
  const titles = useSessionTitles(ids);
  return (
    <div data-composer-also className="flex min-w-0 items-center gap-1 ps-10.5 pe-1.5 pt-1.5 text-xs leading-4 text-muted-foreground">
      <span className="shrink-0">Also to</span>
      {/* Cut in a narrow box, the whole list is its tooltip: he reads where the message goes before he sends it. */}
      <TruncateTip text={alsoNames(titles, ids.length)}>
        <span className="min-w-0 truncate text-foreground">{alsoNames(titles, ids.length)}</span>
      </TruncateTip>
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Send to this thread only" onClick={onClear} className="ms-1 shrink-0 text-muted-foreground hover:text-foreground" />}>
          <X />
        </TooltipTrigger>
        <TooltipContent>Send to this thread only</TooltipContent>
      </Tooltip>
    </div>
  );
}

/**
 * Also send to, a row of a master's `+` menu: its submenu lists the other
 * masters (any project, any computer; one elsewhere says where, muted, at
 * its row's end), each a checkbox that stays open on a press so several can
 * be picked. With none to pick it says so in one held row. The picks are the
 * composer's, for its next send alone.
 */
export function AlsoSendMenu({ sessionId, picked, onToggle }: { sessionId: string; picked: readonly string[]; onToggle: (id: string, on: boolean) => void }) {
  const masters = otherMasters(useSessionMetas(), sessionId);
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-also-send>
        <Users />
        Also send to
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label="Also send to" className="max-w-80">
        {masters.length === 0 ? <DropdownMenuItem disabled>No other masters</DropdownMenuItem> : null}
        {masters.map((meta) => {
          const place = masterPlace(meta);
          return (
            <DropdownMenuCheckboxItem key={meta.id} checked={picked.includes(meta.id)} closeOnClick={false} onCheckedChange={(on) => onToggle(meta.id, on)}>
              <span className="min-w-0 truncate">{meta.title}</span>
              {place ? <span className="ms-auto shrink-0 ps-2 text-muted-foreground">{place}</span> : null}
            </DropdownMenuCheckboxItem>
          );
        })}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
