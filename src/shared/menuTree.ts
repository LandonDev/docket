/**
 * The application menu as data, the one table main's native menu
 * (src/main/menu.ts), the in-app bar of a browser on /ui
 * (chrome/MenuBar.tsx) and the tests read. Free of Electron imports.
 *
 * Ids double as command ids in the renderer's command map
 * (src/renderer/src/lib/appCommands.ts); `MAIN_MENU_IDS` act in main.
 * A window keeps the labels and greyed rows in step with what it shows
 * by sending its `MenuState` over `menu:state`; `resolveMenu` applies it.
 *
 * While the caret is in a Work editor (a document, a sheet, a deck) the
 * editor owns ⌘B, ⌘K, ⌘P and ⌘F (docs/agents/work-editors.md "Who hears
 * a key"): the window names those rows in `MenuState.editing`, the rows
 * lose their keys, and Print… takes ⌘P from Go to File… .
 */

import { APP_NAME } from './appName'
import { LIVE_KEY_IDS, LIVE_OFF_IDS, type MenuState } from './menuState'

export interface MenuCommand {
  kind: 'command'
  id: string
  label: string
  accelerator?: string
  /** Shown in the menu but left to the page: the menu does not register the key. */
  pageKey?: true
  /** Hidden from the in-app bar of a browser (/ui has no second window and no terminal). */
  desktopOnly?: true
  /** Two labels: `show` normally, `hide` while the window names the id in
   *  `MenuState.open` (Show/Hide on a toggle; Close Tab/Close Pane on ⌘W,
   *  open while the focused tab is split; Search Work/Search Jobs, named while
   *  One Docket runs). `label` is the `show` one. */
  toggle?: { show: string; hide: string }
  /** A checkbox row, ticked while the window names the id true in `MenuState.checked`. */
  checkbox?: true
  /** A row only a Mac has (Capture's aim): hidden from the native menu elsewhere, and never in the in-app bar, which no Mac draws. */
  macOnly?: true
  /** A row of Work's: drawn only while some host has Work on (the window names it in `MenuState.hidden` otherwise). */
  workOnly?: true
  /** The key this row shows and is off a Mac, where its own needs a key a PC's keyboard does not have. */
  offMac?: string
  /** The key this row shows while the window is editing and has taken it from the row `from` (`MenuState.editing`); the page owns it. */
  whileEditing?: { accelerator: string; from: string }
  /** Set by `resolveMenu` only. */
  enabled?: boolean
  /** Set by `resolveMenu` only, on a checkbox row. */
  checked?: boolean
}

export interface MenuRole {
  kind: 'role'
  role: string
  label?: string
  accelerator?: string
}

export interface MenuSubmenu {
  kind: 'submenu'
  label: string
  items: MenuNode[]
}

export type MenuNode = { kind: 'separator' } | MenuRole | MenuCommand | MenuSubmenu

export interface MenuSection {
  label: string
  role?: 'windowMenu' | 'help'
  items: MenuNode[]
}

const sep: MenuNode = { kind: 'separator' }
const role = (name: string, label?: string, accelerator?: string): MenuRole => ({
  kind: 'role',
  role: name,
  ...(label ? { label } : {}),
  ...(accelerator ? { accelerator } : {})
})
const cmd = (
  id: string,
  label: string,
  accelerator?: string,
  extra: Pick<MenuCommand, 'pageKey' | 'desktopOnly' | 'checkbox' | 'workOnly' | 'macOnly'> = {}
): MenuCommand => ({ kind: 'command', id, label, ...(accelerator ? { accelerator } : {}), ...extra })
const toggle = (id: string, what: string, accelerator: string, extra: Pick<MenuCommand, 'desktopOnly'> = {}): MenuCommand => ({
  ...cmd(id, `Show ${what}`, accelerator, extra),
  toggle: { show: `Show ${what}`, hide: `Hide ${what}` }
})
const submenu = (label: string, items: MenuNode[]): MenuSubmenu => ({ kind: 'submenu', label, items })

export const MENU_TREE: MenuSection[] = [
  {
    label: APP_NAME,
    items: [
      role('about', `About ${APP_NAME}`),
      cmd('check_for_updates', 'Check for Updates…'),
      sep,
      cmd('open_settings', 'Settings…', 'CmdOrCtrl+,'),
      sep,
      role('services'),
      sep,
      role('hide', `Hide ${APP_NAME}`),
      role('hideOthers'),
      role('unhide'),
      sep,
      cmd('quit', `Quit ${APP_NAME}`, 'CmdOrCtrl+Q')
    ]
  },
  {
    label: 'File',
    items: [
      cmd('new_tab', 'New Thread', 'CmdOrCtrl+N'),
      cmd('new_terminal', 'New Terminal', 'Ctrl+`', { pageKey: true, desktopOnly: true }),
      cmd('new_window', 'New Window', 'CmdOrCtrl+Shift+N', { desktopOnly: true }),
      sep,
      cmd('open_project', 'Open Project…', 'CmdOrCtrl+O'),
      cmd('open_file', 'Open File…', undefined, { desktopOnly: true }),
      // Capture's aim (docs/agents/capture.md): as the double ⌘, from the menu. It acts in main: no window need be open.
      cmd('capture', 'Capture', undefined, { desktopOnly: true, macOnly: true }),
      // A Work thread's pane takes a thing of its job (work/beside): the page owns the key, the row shows it.
      cmd('open_beside', 'Open Beside Chat…', 'Alt+CmdOrCtrl+O', { pageKey: true, workOnly: true }),
      sep,
      // ⌘S saves what holds the focus (lib/saveKey.ts): a code editor's buffer, or a Work file's edits.
      cmd('save_all', 'Save', 'CmdOrCtrl+S'),
      // A document's Save As… (work/files/SaveAs.tsx): the id is the Save as Word row's it took over.
      cmd('save_word', 'Save As…', 'CmdOrCtrl+Shift+S', { workOnly: true }),
      // A document's or a sheet's Share sheet (work/guests/ShareSheet.tsx), live while one on screen answers it.
      cmd('share', 'Share…', undefined, { workOnly: true }),
      sep,
      cmd('export', 'Export…', 'CmdOrCtrl+Shift+E'),
      { ...cmd('print', 'Print…'), whileEditing: { accelerator: 'CmdOrCtrl+P', from: 'go_to_file' } },
      sep,
      { ...cmd('close_tab', 'Close Tab', 'CmdOrCtrl+W'), toggle: { show: 'Close Tab', hide: 'Close Pane' } },
      role('close', 'Close Window', 'CmdOrCtrl+Shift+W')
    ]
  },
  {
    label: 'Edit',
    items: [
      role('undo'),
      role('redo'),
      sep,
      role('cut'),
      role('copy'),
      role('paste'),
      role('selectAll'),
      sep,
      cmd('find', 'Find…', 'CmdOrCtrl+F'),
      cmd('find_in_project', 'Find in Files…', 'CmdOrCtrl+Shift+F')
    ]
  },
  {
    label: 'View',
    items: [
      toggle('toggle_sidebar', 'Sidebar', 'CmdOrCtrl+B'),
      toggle('toggle_panel', 'Panel', 'CmdOrCtrl+Shift+R'),
      toggle('toggle_terminal', 'Terminal', 'CmdOrCtrl+J', { desktopOnly: true }),
      toggle('toggle_message_list', 'Message List', 'CmdOrCtrl+Shift+M'),
      sep,
      cmd('split_right', 'Split Right', 'CmdOrCtrl+D'),
      cmd('split_down', 'Split Down', 'CmdOrCtrl+Shift+D'),
      submenu('Focus Pane', [
        cmd('focus_left', 'Left', 'CmdOrCtrl+Alt+Left'),
        cmd('focus_right', 'Right', 'CmdOrCtrl+Alt+Right'),
        cmd('focus_up', 'Up', 'CmdOrCtrl+Alt+Up'),
        cmd('focus_down', 'Down', 'CmdOrCtrl+Alt+Down')
      ]),
      sep,
      // In main (windowRescue.ts): a page that stopped answering still reloads, and what lay over the window goes.
      cmd('reload_window', 'Reload Window', 'CmdOrCtrl+R'),
      // No key: Electron's forceReload role brings ⇧⌘R, which Show Panel owns.
      cmd('force_reload', 'Force Reload'),
      sep,
      cmd('zoom_in', 'Zoom In', 'CmdOrCtrl+='),
      cmd('zoom_out', 'Zoom Out', 'CmdOrCtrl+-'),
      cmd('zoom_reset', 'Actual Size', 'CmdOrCtrl+0'),
      sep,
      // A computer's picture over the whole display (docs/DESIGN.md "Computers", "Full screen"): main hears the key
      // before the page (src/main/fullScreen.ts), so a picture that holds the keyboard never takes it.
      {
        ...cmd('full_screen', 'Enter Full Screen', 'Ctrl+Cmd+F', { pageKey: true, desktopOnly: true }),
        offMac: 'F11',
        toggle: { show: 'Enter Full Screen', hide: 'Exit Full Screen' }
      }
    ]
  },
  {
    label: 'Go',
    items: [
      cmd('open_search', 'Search…', 'CmdOrCtrl+K'),
      // Work search: the page owns the key (a code editor keeps ⌘⇧K for Delete Line), and the row is Work's own.
      { ...cmd('search_work', 'Search Work…', 'CmdOrCtrl+Shift+K', { pageKey: true, workOnly: true }), toggle: { show: 'Search Work…', hide: 'Search Jobs…' } },
      cmd('go_to_file', 'Go to File…', 'CmdOrCtrl+P'),
      cmd('go_to_symbol', 'Go to Symbol…', 'CmdOrCtrl+Shift+O'),
      cmd('show_hierarchy', 'Type Hierarchy', 'CmdOrCtrl+T'),
      sep,
      cmd('back_tab', 'Back', 'CmdOrCtrl+['),
      cmd('forward_tab', 'Forward', 'CmdOrCtrl+]'),
      sep,
      cmd('prev_tab', 'Previous Tab', 'CmdOrCtrl+Shift+['),
      cmd('next_tab', 'Next Tab', 'CmdOrCtrl+Shift+]'),
      sep,
      cmd('prev_environment', 'Previous Computer', 'CmdOrCtrl+Alt+['),
      cmd('next_environment', 'Next Computer', 'CmdOrCtrl+Alt+]'),
      sep,
      // Today, the page above the Work workspaces (docs/agents/work-today.md): the key opens it, and closes it when it is on screen.
      { ...cmd('open_today', 'Today', 'CmdOrCtrl+Shift+T', { workOnly: true }), toggle: { show: 'Today', hide: 'Close Today' } },
      cmd('open_inbox', 'Inbox'),
      // Masters, every live master on one page (docs/LAYOUT.md "Masters"): the key opens it, and closes it when it is on screen.
      { ...cmd('open_masters', 'Masters', 'CmdOrCtrl+Shift+B', { desktopOnly: true }), toggle: { show: 'Masters', hide: 'Close Masters' } },
      // The Computers place (docs/DESIGN.md "Computers"): Computers opens its Overview; Screens, the computers being
      // driven now, keeps the key the page always had.
      cmd('open_computers', 'Computers'),
      cmd('open_screens', 'Screens', 'CmdOrCtrl+Shift+L'),
      // His own machines over SSH (docs/agents/servers.md), which run no Docket.
      cmd('open_servers', 'Servers'),
      cmd('open_notes', 'Notes'),
      cmd('open_digest', 'Digest')
    ]
  },
  {
    label: 'Threads',
    items: [
      cmd('open_model_picker', 'Switch Model…', 'CmdOrCtrl+.'),
      sep,
      cmd('mark_all_read', 'Mark All Read'),
      sep,
      // Away from computer: every workspace at once (the foot's switch), then the workspace in front's own (docs/agents/away-from-computer.md).
      cmd('away_all', 'Away in All Workspaces', undefined, { checkbox: true }),
      cmd('away', 'Away in This Workspace', undefined, { checkbox: true }),
      sep,
      cmd('pause_all_threads', 'Pause All…'),
      cmd('resume_all_threads', 'Resume All'),
      cmd('stop_all_threads', 'Stop All…'),
      cmd('archive_done_threads', 'Archive Done')
    ]
  },
  { label: 'Window', role: 'windowMenu', items: [] },
  {
    label: 'Help',
    role: 'help',
    items: [
      cmd('whats_new', "What's New"),
      sep,
      cmd('show_logs', 'Show Logs'),
      cmd('profile_host', 'Profile the Host for 10 Seconds'),
      role('toggleDevTools', 'Developer Tools', 'Alt+CmdOrCtrl+I')
    ]
  }
]

/** Every command node of a list, submenus included, in menu order. */
export function commandsOf(items: MenuNode[]): MenuCommand[] {
  return items.flatMap((item) =>
    item.kind === 'command' ? [item] : item.kind === 'submenu' ? commandsOf(item.items) : []
  )
}

/** Every custom item, in menu order. */
export const MENU_COMMANDS: MenuCommand[] = MENU_TREE.flatMap((section) => commandsOf(section.items))

/** Quit, the logs, profiling, Reload Window and Force Reload act in main (a
 *  hung renderer cannot reload itself); other commands go to the focused
 *  renderer (New Window falls back to main only when no window is there to
 *  take it). */
export const MAIN_MENU_IDS = ['quit', 'profile_host', 'show_logs', 'reload_window', 'force_reload', 'capture'] as const

/** Main's rows a window's own menu bar may ask main to run (`menu:run`): all of them but Quit. */
export function runsInMain(id: string): boolean {
  return id !== 'quit' && (MAIN_MENU_IDS as readonly string[]).includes(id)
}

export const RENDERER_MENU_IDS: string[] = MENU_COMMANDS.map((c) => c.id).filter(
  (id) => !(MAIN_MENU_IDS as readonly string[]).includes(id)
)

export { EDITOR_KEY_IDS, EMPTY_MENU_STATE, LIVE_KEY_IDS, LIVE_OFF_IDS, sameMenuState, WORK_ONLY_IDS, type MenuState } from './menuState'

function resolveNodes(items: MenuNode[], state: MenuState): MenuNode[] {
  const held = state.editing ?? []
  const hidden = state.hidden ?? []
  return items.filter((node) => node.kind !== 'command' || !hidden.includes(node.id)).map((node) => {
    if (node.kind === 'submenu') return { ...node, items: resolveNodes(node.items, state) }
    if (node.kind !== 'command') return node
    let item = node
    if (state.live && (LIVE_KEY_IDS as readonly string[]).includes(item.id)) {
      // Word for the web has the focus and owns the key: no accelerator, so the key reaches its page.
      const { accelerator: _key, whileEditing: _while, ...rest } = item
      item = rest
    } else if (held.includes(item.id)) {
      // The editor owns the key: the row shows none, so no accelerator fires on any platform.
      const { accelerator: _key, ...rest } = item
      item = rest
    } else if (item.whileEditing && held.includes(item.whileEditing.from)) {
      item = { ...item, accelerator: item.whileEditing.accelerator, pageKey: true }
    }
    const label = item.toggle && state.open.includes(item.id) ? item.toggle.hide : item.label
    return {
      ...item,
      label,
      enabled: !state.disabled.includes(item.id) && !(state.live && (LIVE_OFF_IDS as readonly string[]).includes(item.id)),
      ...(item.checkbox ? { checked: state.checked[item.id] === true } : {})
    }
  })
}

/** The tree as a window in `state` reads it: open toggles say Hide, disabled ids are greyed,
 *  checkbox rows ticked. */
export function resolveMenu(tree: MenuSection[], state: MenuState): MenuSection[] {
  return tree.map((section) => ({ ...section, items: resolveNodes(section.items, state) }))
}

export type InAppItem =
  | { kind: 'separator' }
  | { kind: 'item'; id: string; label: string; accelerator?: string; checkbox?: true }

export interface InAppMenu {
  label: string
  items: InAppItem[]
}

/** The menus of the in-app bar: the tree's command rows a page can run (no roles, no
 *  main ids, nothing desktop-only), a toggle under its show label unless `open` names it
 *  (then its hide label: "Close Masters" while Masters is the page on screen, as the
 *  native bar says it), a submenu's rows
 *  inline under its name; the app menu, Window and anything left empty go. In a
 *  `desktop` window (Windows, whose native bar is hidden) the desktop-only rows and
 *  main's own stay, Quit aside: the bar is the only way to the ones with no key. */
export function inAppMenus(tree: MenuSection[], where: 'web' | 'desktop' = 'web', open: readonly string[] = []): InAppMenu[] {
  const main = MAIN_MENU_IDS as readonly string[]
  const left = (item: MenuCommand): boolean =>
    item.macOnly === true || (where === 'desktop' ? item.id === 'quit' : main.includes(item.id) || item.desktopOnly === true)
  const rows = (items: MenuNode[], prefix = ''): InAppItem[] =>
    items.flatMap((item): InAppItem[] => {
      if (item.kind === 'separator') return [item]
      if (item.kind === 'submenu') return rows(item.items, `${prefix}${item.label} `)
      if (item.kind !== 'command' || left(item)) return []
      return [
        {
          kind: 'item',
          id: item.id,
          label: `${prefix}${item.toggle && open.includes(item.id) ? item.toggle.hide : item.label}`,
          ...(item.accelerator ? { accelerator: (where === 'desktop' && item.offMac) || item.accelerator } : {}),
          ...(item.checkbox ? { checkbox: true as const } : {})
        }
      ]
    })
  return tree
    .filter((section) => section.label !== APP_NAME && (where === 'desktop' || !section.role))
    .map((section) => ({
      label: section.label,
      // Separators only between rows: none leading, trailing or doubled.
      items: rows(section.items).filter(
        (item, i, all) =>
          item.kind === 'item' || (i > 0 && all[i - 1].kind === 'item' && all.slice(i + 1).some((n) => n.kind === 'item'))
      )
    }))
    .filter((menu) => menu.items.length > 0)
}
