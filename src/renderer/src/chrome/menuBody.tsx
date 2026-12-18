import { useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { Tip } from "../components/tip";
import { liveTrigger } from "../components/ui/tooltip";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "../components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { Kbd } from "../components/ui/kbd";
import { Spinner } from "../components/ui/spinner";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { tidy, type LazyPopoverProps, type MenuAt, type MenuRow, type MenuRowsKind, type RowsContextMenuProps, type RowsMenuProps } from "./menuRows";

/** The primitives behind components/ui/lazy-menus.tsx, the menus and
 *  popovers the first paint draws by their parts. */
export * as DropdownParts from "../components/ui/dropdown-menu";
export * as PopoverParts from "../components/ui/popover";

/**
 * The menus' body, in its own chunk (`menuChunk`): the Base UI menu, context
 * menu and popover with the one renderer for `MenuRow`s. Nothing outside
 * chrome/menuRows.tsx imports this module; a surface uses `RowsMenu`,
 * `RowsContextMenu` and `LazyPopover` from there.
 */

const PARTS = {
  dropdown: {
    Group: DropdownMenuGroup,
    Row: DropdownMenuItem,
    Check: DropdownMenuCheckboxItem,
    Radios: DropdownMenuRadioGroup,
    Radio: DropdownMenuRadioItem,
    Sep: DropdownMenuSeparator,
    Label: DropdownMenuLabel,
    Shortcut: DropdownMenuShortcut,
    Sub: DropdownMenuSub,
    SubTrigger: DropdownMenuSubTrigger,
    SubContent: DropdownMenuSubContent,
  },
  context: {
    Group: ContextMenuGroup,
    Row: ContextMenuItem,
    Check: ContextMenuCheckboxItem,
    Radios: ContextMenuRadioGroup,
    Radio: ContextMenuRadioItem,
    Sep: ContextMenuSeparator,
    Label: ContextMenuLabel,
    Shortcut: ContextMenuShortcut,
    Sub: ContextMenuSub,
    SubTrigger: ContextMenuSubTrigger,
    SubContent: ContextMenuSubContent,
  },
} as const;

/** The rows of one menu, tidied here (no separator first, last, doubled or
 *  under a label), so no caller has to. A label heads a group that runs to
 *  the next separator or label (Base UI wants a group label inside its group). */
export function MenuRows({ items: given, onPick, kind }: { items: readonly MenuRow[]; onPick: (id: string) => void; kind: MenuRowsKind }) {
  const items = tidy(given);
  const { Group, Label, Sep, Radios } = PARTS[kind];
  // Once one row has a glyph, a row without one keeps the 14px column empty: every label starts on one edge.
  const glyphs = items.some((row) => (row.kind === "item" || row.kind === "sub") && !!row.icon);
  const out: ReactNode[] = [];
  for (let index = 0; index < items.length; index++) {
    const item = items[index]!;
    if (item.kind === "sep") {
      out.push(<Sep key={`sep-${index}`} />);
    } else if (item.kind === "label") {
      let end = index + 1;
      while (end < items.length && items[end]!.kind !== "sep" && items[end]!.kind !== "label") end++;
      const rows = items.slice(index + 1, end).map((row, offset) => (
        <Row key={rowKey(row, index + 1 + offset)} item={row} onPick={onPick} kind={kind} radio={item.radio !== undefined} glyphs={glyphs} />
      ));
      out.push(
        <Group key={`group-${index}`}>
          {item.label ? <Label>{item.label}</Label> : null}
          {item.radio === undefined ? (
            rows
          ) : (
            // A pick of the row already picked asks nothing: a radio is unticked only by picking another.
            <Radios value={item.radio} onValueChange={(value: unknown) => value !== item.radio && onPick(String(value))}>
              {rows}
            </Radios>
          )}
        </Group>,
      );
      index = end - 1;
    } else {
      out.push(<Row key={rowKey(item, index)} item={item} onPick={onPick} kind={kind} glyphs={glyphs} />);
    }
  }
  return <>{out}</>;
}

/**
 * Focus after a menu has finished closing. A pick that opened a dialog
 * gets the dialog's first field (the menu held focus while it closed, so
 * the dialog's own first focus was lost); a pick that moved focus anywhere
 * else keeps it; otherwise focus goes back to `target`, or to the trigger
 * the tooltips' swap put in its place while the menu was open or loading.
 */
function restoreFocus(target: HTMLElement | null): void {
  const dialogs = document.querySelectorAll<HTMLElement>("[data-slot='dialog-content'], [data-slot='alert-dialog-content']");
  const dialog = dialogs[dialogs.length - 1];
  const active = document.activeElement;
  if (dialog) {
    if (!dialog.contains(active)) (dialog.querySelector<HTMLElement>("input, textarea, select, button") ?? dialog).focus({ preventScroll: true });
    return;
  }
  if (active && active !== document.body && !active.closest("[data-slot$='menu-content']")) return;
  liveTrigger(target)?.focus({ preventScroll: true });
}

/** The control a row's menu gives focus back to: the row itself when it
 *  takes focus, else the control inside it (a roving tab's button). */
function focusableOf(row: HTMLElement | null): HTMLElement | null {
  if (!row) return null;
  if (row.matches("button, a[href], input, [tabindex]")) return row;
  return row.querySelector<HTMLElement>("button, a[href], input, [tabindex]") ?? row;
}

/** Rows given as a function are built here, inside the open popup only. */
function OpenRows({ rows, onPick, kind }: { rows: RowsMenuProps["rows"]; onPick: (id: string) => void; kind: MenuRowsKind }) {
  return <MenuRows kind={kind} items={typeof rows === "function" ? rows() : rows} onPick={onPick} />;
}

function rowKey(row: MenuRow, index: number): string {
  return row.kind === "item" || row.kind === "sub" || row.kind === "note" ? row.id : `${row.kind}-${index}`;
}

/** A glyph column's empty 14px, for a row without a glyph in a menu whose other rows have one. */
const GLYPH_SLOT = <span data-menu-glyph-slot aria-hidden className="size-3.5 shrink-0" />;

function Row({ item, onPick, kind, radio = false, glyphs = false }: { item: MenuRow; onPick: (id: string) => void; kind: MenuRowsKind; radio?: boolean; glyphs?: boolean }) {
  const { Row: Item, Check, Radio, Shortcut, Sub, SubTrigger, SubContent } = PARTS[kind];
  if (item.kind === "sep" || item.kind === "label") return null;
  if (item.kind === "note") {
    return (
      <div data-menu-note={item.id} className="flex items-center gap-2 px-3 py-1 text-xs text-muted-foreground">
        {item.content}
      </div>
    );
  }
  if (item.kind === "sub") {
    const Icon = item.icon;
    const sub = (
      <Sub>
        <SubTrigger disabled={item.disabled} data-menu-row={item.id} aria-description={item.reason}>
          {Icon ? <Icon /> : glyphs ? GLYPH_SLOT : null}
          {/* The label takes the free room, so the trailing words sit right
              before the chevron on every row instead of halving the room with it. */}
          {item.trailing ? <span className="min-w-0 flex-1 truncate">{item.label}</span> : item.label}
          {item.trailing ? (
            <span data-menu-trailing className="flex shrink-0 items-center gap-1 ps-4 text-xs text-muted-foreground">
              {item.trailing}
            </span>
          ) : null}
        </SubTrigger>
        <SubContent aria-label={item.contentLabel}>
          <MenuRows items={item.items} onPick={onPick} kind={kind} />
        </SubContent>
      </Sub>
    );
    return item.reason ? <Reason id={item.id} reason={item.reason}>{sub}</Reason> : sub;
  }
  const Icon = item.icon;
  const body = (
    <>
      {item.busy ? <Spinner aria-hidden /> : Icon ? <Icon /> : glyphs ? GLYPH_SLOT : null}
      {item.description ? (
        <span className="flex min-w-0 flex-col gap-0.5">
          <span>{item.label}</span>
          <span className="text-xs text-muted-foreground">{item.description}</span>
        </span>
      ) : (
        <span className="min-w-0 truncate">{item.label}</span>
      )}
      {item.hint ? <span className="ms-auto shrink-0 ps-2 tabular-nums text-muted-foreground">{item.hint}</span> : null}
      {item.end != null && (
        <span className={item.hint ? "flex shrink-0" : "ms-auto flex shrink-0 ps-2"}>{item.end}</span>
      )}
      {item.shortcut ? (
        <Shortcut>
          <Kbd size="sm">{item.shortcut}</Kbd>
        </Shortcut>
      ) : null}
    </>
  );
  const row = radio ? (
    <Radio data-menu-row={item.id} value={item.id} disabled={item.disabled} closeOnClick={!item.keepOpen} aria-description={item.reason}>
      {body}
    </Radio>
  ) : item.checked !== undefined ? (
      <Check data-menu-row={item.id} checked={item.checked} disabled={item.disabled} closeOnClick={!item.keepOpen} onCheckedChange={() => onPick(item.id)} aria-description={item.reason}>
        {body}
      </Check>
    ) : (
      <Item data-menu-row={item.id} disabled={item.disabled || item.busy} aria-busy={item.busy || undefined} closeOnClick={!item.keepOpen} variant={item.danger ? "destructive" : "default"} onClick={() => onPick(item.id)} aria-description={item.reason}>
        {body}
      </Item>
    );
  return item.reason ? <Reason id={item.id} reason={item.reason}>{row}</Reason> : row;
}

/** A disabled row takes no pointer events: the wrapper is the tooltip's
 *  trigger, so the reason shows on hover and the row stays one 28px line. */
function Reason({ id, reason, children }: { id: string; reason: string; children: ReactNode }) {
  return (
    <Tip label={reason} side="right">
      <div data-menu-reason={id}>{children}</div>
    </Tip>
  );
}

export function DropdownRows({
  trigger,
  label,
  rows,
  onPick,
  onOpenChange,
  tip,
  align = "end",
  side = "bottom",
  className,
  defaultOpen,
  open,
  modal,
  finalFocus,
}: RowsMenuProps & { defaultOpen?: boolean }) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const opener = <DropdownMenuTrigger ref={triggerRef} render={trigger} />;
  return (
    <DropdownMenu
      {...(open === undefined ? { defaultOpen } : { open })}
      modal={modal}
      onOpenChange={(next) => onOpenChange?.(next)}
      onOpenChangeComplete={(next) => !next && finalFocus === undefined && restoreFocus(triggerRef.current)}
    >
      {tip ? (
        <Tip label={tip.label} shortcut={tip.shortcut} side={tip.side}>
          {opener}
        </Tip>
      ) : (
        opener
      )}
      <DropdownMenuContent align={align} side={side} className={className} aria-label={label} finalFocus={finalFocus ?? false}>
        <OpenRows kind="dropdown" rows={rows} onPick={onPick} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The right-click menu of a list. The list itself is not the trigger (it
 * would remount when this body swaps in): a hidden trigger beside it takes
 * each right-click the list hands over (`opener`), at the same point.
 */
export function ContextRows({
  label,
  rowsFor,
  onPick,
  onOpenChange,
  opener,
}: RowsContextMenuProps & { opener: MutableRefObject<((at: MenuAt) => void) | null> }) {
  const [state, setState] = useState<{ open: boolean; id: string | null }>({ open: false, id: null });
  const trigger = useRef<HTMLSpanElement>(null);
  const asked = useRef<MenuAt | null>(null);
  const back = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    opener.current = (at) => {
      asked.current = at;
      trigger.current?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 2 }));
    };
    return () => {
      opener.current = null;
    };
  }, [opener]);
  const rows = state.open ? rowsFor(state.id) : null;
  return (
    <ContextMenu
      open={state.open && !!rows?.length}
      onOpenChangeComplete={(open) => !open && restoreFocus(back.current)}
      onOpenChange={(open) => {
        if (!open) {
          setState((prev) => ({ ...prev, open: false }));
          onOpenChange?.(false, state.id);
          return;
        }
        const at = asked.current;
        asked.current = null;
        if (!at || !rowsFor(at.id)?.length) return;
        back.current = focusableOf(at.row);
        setState({ open: true, id: at.id });
        onOpenChange?.(true, at.id);
      }}
    >
      <ContextMenuTrigger render={<span ref={trigger} aria-hidden className="pointer-events-none fixed size-0" />} />
      <ContextMenuContent aria-label={label} finalFocus={false}>
        {rows ? <MenuRows kind="context" items={rows} onPick={(pick) => onPick(pick, state.id)} /> : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function PopoverBody({
  trigger,
  anchor,
  open,
  onOpenChange,
  tip,
  align = "start",
  side = "bottom",
  sideOffset,
  className,
  label,
  initialFocus,
  finalFocus,
  children,
  defaultOpen,
}: LazyPopoverProps & { defaultOpen?: boolean }) {
  const [triggerElement, setTriggerElement] = useState<HTMLElement | null>(null);
  const opener = trigger ? <PopoverTrigger ref={setTriggerElement} render={trigger} /> : null;
  return (
    <Popover open={open} defaultOpen={open === undefined ? defaultOpen : undefined} onOpenChange={(next) => onOpenChange?.(next)}>
      {opener && tip ? (
        <Tip label={tip.label} shortcut={tip.shortcut} side={tip.side}>
          {opener}
        </Tip>
      ) : (
        opener
      )}
      <PopoverContent container={trigger ? triggerElement?.ownerDocument.body ?? null : undefined} anchor={anchor ?? undefined} align={align} side={side} sideOffset={sideOffset} className={className} aria-label={label} initialFocus={initialFocus} finalFocus={finalFocus}>
        {children}
      </PopoverContent>
    </Popover>
  );
}

// BranchPicker's list, shown only in its open popover (chrome/BranchRows.tsx).
export { BranchRows } from "./BranchRows";
// ModelPicker's field and list, shown only in its open popover (chrome/ModelRows.tsx).
export { ModelRows } from "./ModelRows";
// The context meter's popover body (chrome/ContextMeter.tsx), drawn only while its popover is open.
export { ContextBreakdown } from "./ContextBreakdown";
