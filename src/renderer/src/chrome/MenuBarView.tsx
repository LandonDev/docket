import { keyHint } from "../lib/keys";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { MENU_TREE, inAppMenus, runsInMain, type InAppMenu } from "@shared/menuTree";
import { Button } from "../components/ui/button";
import { workCommands } from "../lib/appCommands";
import { useAway } from "../lib/away";
import { cn } from "../lib/cn";
import { runMainMenu } from "../lib/native";
import { shownMenuState, subscribeShownMenuState } from "../lib/nativeMenuState";
import { workFilePort } from "../lib/workSwitch";
import { RowsMenu, type MenuRow } from "./menuRows";

/**
 * The menu bar a browser on /ui shows off macOS, and a Windows desktop
 * window in its native bar's place, opened by a lone Alt: the
 * native menu's rows (src/shared/menuTree.ts `inAppMenus`), each with its
 * key. A pick goes to the app command map. It is a `menubar`: a lone Alt
 * focuses its first title, Left and Right (Home and End) move between the
 * titles, which share one tab stop, and while a menu is open Left and Right
 * open its neighbour instead; Escape with no menu open, or Alt again,
 * closes it and gives the focus back to where it was, and so does a pick,
 * before its command runs. Focus that leaves the bare bar closes it and stays
 * where it went.
 */

const KEY_NAMES: Record<string, string> = { Left: "←", Right: "→", Up: "↑", Down: "↓", Plus: "+" };
/** Electron's modifier names as lib/keys.ts names them. */
const MODIFIER_NAMES: Record<string, string> = { CmdOrCtrl: "mod", CommandOrControl: "mod", Cmd: "mod", Ctrl: "ctrl", Shift: "shift", Alt: "alt", Option: "alt" };

/** `CmdOrCtrl+Shift+F` as the platform writes it: ⌘⇧F on a Mac, Ctrl+Shift+F elsewhere. */
export function acceleratorLabel(accelerator: string): string {
  const parts = accelerator.split("+");
  const key = parts.pop() ?? "";
  const mods = parts.map((part) => MODIFIER_NAMES[part] ?? part);
  return keyHint([...mods, KEY_NAMES[key] ?? key].join("+"));
}

/** A menu's rows: words and keys, no glyphs, as the native bar; a checkbox
 *  row ticked as `checked` says. */
export function rowsOf(menu: InAppMenu, disabled: ReadonlySet<string>, checked: Readonly<Record<string, boolean>> = {}): MenuRow[] {
  return menu.items.map((item): MenuRow =>
    item.kind === "separator"
      ? { kind: "sep" }
      : {
          kind: "item",
          id: item.id,
          label: item.label,
          ...(item.accelerator ? { shortcut: acceleratorLabel(item.accelerator) } : {}),
          ...(disabled.has(item.id) ? { disabled: true } : {}),
          ...(item.checkbox ? { checked: checked[item.id] === true } : {}),
        },
  );
}

type Props = {
  onCommand: (id: string) => void;
  /** Rows that would do nothing here, greyed. */
  disabled?: readonly string[];
  /** Whose rows: a browser's (the default) or a Windows desktop window's, which also lists the
   *  desktop-only rows and main's own (chrome/MenuBar.tsx `menuBarPlace`). */
  place?: "web" | "desktop";
};

export function MenuBar({ onCommand, disabled, place = "web" }: Props) {

  // Print… and Export… are live only while a Work editor on screen answers them (lib/appCommands.ts).
  const answered = useSyncExternalStore(workCommands.subscribe, () => `${workCommands.has("print")}${workCommands.has("export")}${workCommands.has("save_word")}${workCommands.has("share")}`);
  const off = useMemo(
    () => new Set([...(disabled ?? []), ...(["print", "export", "save_word", "share"] as const).filter((id) => !workCommands.has(id))]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [disabled, answered],
  );
  const away = useAway();
  const [open, setOpen] = useState(false);
  const [activeMenu, setActiveMenu] = useState<string | null>(null);
  // A toggle's row says what its press does now (Hide Sidebar, Close Masters), and follows a change while its menu is
  // open; the rows are keyed by id, so the focused one keeps the focus as its label changes.
  const toggled = useSyncExternalStore(subscribeShownMenuState, () => shownMenuState().open);
  const menus = useMemo(() => inAppMenus(MENU_TREE, place, toggled), [place, toggled]);
  const barRef = useRef<HTMLDivElement>(null);
  // The title holding the bar's one tab stop, and where the focus was
  // before a lone Alt opened the bar.
  const [focusIndex, setFocusIndex] = useState(0);
  const returnFocus = useRef<HTMLElement | null>(null);
  const shown = useRef(false);
  useLayoutEffect(() => {
    shown.current = open || activeMenu !== null;
  });

  const closeBar = useCallback(() => {
    setActiveMenu(null);
    setOpen(false);
    const back = returnFocus.current;
    returnFocus.current = null;
    if (back?.isConnected) back.focus();
  }, []);

  // Toggle with standalone Alt key tap
  useEffect(() => {
    let altPressedAlone = false;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Alt") {
        altPressedAlone = true;
      } else if (altPressedAlone) {
        altPressedAlone = false;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Alt" && altPressedAlone) {
        altPressedAlone = false;
        if (shown.current) {
          closeBar();
          return;
        }
        const active = document.activeElement;
        returnFocus.current = active instanceof HTMLElement && active !== document.body ? active : null;
        setOpen(true);
      }
    };

    const onBlur = () => {
      altPressedAlone = false;
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [closeBar]);

  const closeMenu = useCallback(() => setActiveMenu(null), []);

  const titles = (): HTMLElement[] => [...(barRef.current?.querySelectorAll<HTMLElement>("[data-menubar-title]") ?? [])];

  // A lone Alt lands the keyboard on the first title.
  useLayoutEffect(() => {
    if (!open) return;
    setFocusIndex(0);
    barRef.current?.querySelector<HTMLElement>("[data-menubar-title]")?.focus();
  }, [open]);

  const onBarKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // While a menu is open, Left and Right open its neighbour (the menus
    // hold no submenus, so the two keys are the bar's).
    if (activeMenu && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      const at = menus.findIndex((menu) => menu.label === activeMenu);
      const next = (at + (event.key === "ArrowRight" ? 1 : -1) + menus.length) % menus.length;
      event.preventDefault();
      setFocusIndex(next);
      setActiveMenu(menus[next].label);
      return;
    }
    // An open menu's other keys bubble here through React's tree: those are the menu's.
    const title = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-menubar-title]") : null;
    if (!title) return;
    const all = titles();
    const at = all.indexOf(title);
    const keys: Record<string, number> = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 };
    if (event.key in keys) {
      event.preventDefault();
      const next = (keys[event.key] + all.length) % all.length;
      setFocusIndex(next);
      all[next]?.focus();
    } else if (event.key === "Escape" && !activeMenu) {
      event.preventDefault();
      closeBar();
    }
  };

  // A pick closes the bar, whose titles leave with it: once they are gone
  // the focus goes back to where it was, then the command runs (so one that
  // acts on the focused field has it, and one that moves the focus, a
  // dialog, still takes it), never from the page's body.
  const pendingPick = useRef<{ id: string; back: HTMLElement | null } | null>(null);
  const handlePick = useCallback(
    (id: string) => {
      pendingPick.current = { id, back: returnFocus.current };
      returnFocus.current = null;
      closeMenu();
      setOpen(false);
    },
    [closeMenu],
  );
  useLayoutEffect(() => {
    const pick = pendingPick.current;
    if (!pick || open || activeMenu) return;
    pendingPick.current = null;
    if (pick.back?.isConnected) pick.back.focus();
    // Main's own rows (the logs, a reload a hung page could not do, the profile) run in main.
    if (place === "desktop" && runsInMain(pick.id)) runMainMenu(pick.id);
    else onCommand(pick.id);
  }, [open, activeMenu, onCommand, place]);

  if (!open && !activeMenu) {
    return null;
  }

  return (
    <div
      ref={barRef}
      role="menubar"
      aria-label="Menu bar"
      aria-orientation="horizontal"
      onKeyDown={onBarKeyDown}
      // Left before any menu expands (a Tab, a click on the page), the bare bar goes and the focus stays where he
      // put it. An open menu's blurs bubble here through React's tree: those are the menu's own. A window that
      // loses focus keeps the bar.
      onBlur={(event) => {
        if (activeMenu || pendingPick.current || !document.hasFocus()) return;
        const next = event.relatedTarget;
        if (next instanceof Node && barRef.current?.contains(next)) return;
        returnFocus.current = null;
        setOpen(false);
      }}
      className="flex h-7 shrink-0 items-center gap-0.5 border-b border-border bg-sidebar px-2 text-xs"
      data-tauri-drag-region="false"
    >
      {menus.map((menu, index) => {
        const key = menu.label;
        const isActive = activeMenu === key;
        return (
          <RowsMenu
            key={key}
            label={`${key} menu`}
            open={isActive}
            modal={false}
            // Left by a move to another menu (a key, the pointer), the menu
            // gives no focus back to its title: the focus is in the next.
            finalFocus={activeMenu !== null && !isActive ? false : undefined}
            align="start"
            trigger={
              <Button
                variant="ghost"
                size="xs"
                role="menuitem"
                tabIndex={index === focusIndex ? 0 : -1}
                data-menubar-title
                data-tauri-drag-region="false"
                onMouseEnter={() => {
                  if (activeMenu && activeMenu !== key) setActiveMenu(key);
                }}
                className={cn("h-5 px-2 text-xs font-normal after:absolute after:-inset-y-0.5 after:inset-x-0 after:content-['']", isActive ? "bg-muted text-foreground" : "text-muted-foreground")}
              >
                {key}
              </Button>
            }
            // Open File… is a Work file page's: greyed while none is on screen, as the native row is.
            rows={() => rowsOf(menu, new Set([...off, ...(workFilePort.get()?.can() ? [] : ["open_file"]), ...(away.key ? [] : ["away"]), ...(away.all ? ["away_all"] : []), ...(away.any ? [] : ["away_end"])]), { away: away.here })}
            onPick={handlePick}
            onOpenChange={(next) => {
              if (next) setActiveMenu(key);
              else if (activeMenu === key) closeMenu();
            }}
          />
        );
      })}
    </div>
  );
}
