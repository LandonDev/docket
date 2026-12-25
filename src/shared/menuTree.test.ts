import { describe, expect, it } from 'vitest'
import { OS_APP_NAME } from './appName'
import { MAIN_MENU_IDS, MENU_COMMANDS, MENU_TREE, EMPTY_MENU_STATE, inAppMenus, resolveMenu, runsInMain, sameMenuState, type MenuNode, type MenuState, EDITOR_KEY_IDS, LIVE_KEY_IDS, LIVE_OFF_IDS, WORK_ONLY_IDS } from './menuTree'

/** What Electron gives a role when the tree names none (macOS). */
const ROLE_DEFAULTS: Record<string, [string, string?]> = {
  about: [`About ${OS_APP_NAME}`],
  services: ['Services'],
  hide: [`Hide ${OS_APP_NAME}`, 'Cmd+H'],
  hideOthers: ['Hide Others', 'Alt+Cmd+H'],
  unhide: ['Show All'],
  undo: ['Undo', 'Cmd+Z'],
  redo: ['Redo', 'Shift+Cmd+Z'],
  cut: ['Cut', 'Cmd+X'],
  copy: ['Copy', 'Cmd+C'],
  paste: ['Paste', 'Cmd+V'],
  selectAll: ['Select All', 'Cmd+A'],
  close: ['Close', 'Cmd+W'],
  reload: ['Reload', 'Cmd+R'],
  toggleDevTools: ['Toggle Developer Tools', 'Alt+Cmd+I']
}

/** The window menu's own chord on macOS. */
const WINDOW_MENU_CHORDS = ['Cmd+M']

/** Chords macOS keeps for itself. */
const RESERVED = ['Cmd+`', 'Shift+Cmd+`', 'Cmd+Tab', 'Cmd+Space', 'Shift+Cmd+/', 'Ctrl+Cmd+F', 'Ctrl+Cmd+Q', 'Alt+Cmd+D', 'Alt+Cmd+Escape', 'Shift+Cmd+3', 'Shift+Cmd+4', 'Shift+Cmd+5']

/** One spelling per chord: modifiers sorted, CmdOrCtrl read as macOS reads it. */
function chord(accelerator: string): string {
  const parts = accelerator.split('+').map((p) => (p === 'CmdOrCtrl' || p === 'CommandOrControl' ? 'Cmd' : p === 'Option' ? 'Alt' : p))
  const key = parts.pop()!
  const order = ['Ctrl', 'Alt', 'Shift', 'Cmd']
  return [...parts.sort((a, b) => order.indexOf(a) - order.indexOf(b)), key].join('+')
}

type Row = [string, string?] | '—' | [string, Row[]]

function rows(items: MenuNode[]): Row[] {
  return items.map((item): Row => {
    if (item.kind === 'separator') return '—'
    if (item.kind === 'submenu') return [item.label, rows(item.items)]
    if (item.kind === 'role') {
      const [label, key] = ROLE_DEFAULTS[item.role] ?? [item.role]
      const accelerator = item.accelerator ?? key
      return accelerator ? [item.label ?? label, chord(accelerator)] : [item.label ?? label]
    }
    return item.accelerator ? [item.label, chord(item.accelerator)] : [item.label]
  })
}

function chords(items: MenuNode[]): string[] {
  return rows(items).flatMap(function flat(row): string[] {
    if (row === '—') return []
    if (Array.isArray(row[1])) return (row[1] as Row[]).flatMap(flat)
    return row[1] ? [row[1] as string] : []
  })
}

describe('menu tree', () => {
  it('runs Force Reload as its own keyless command, never the role that brings ⇧⌘R, and has no Appearance… or New Terminal Tab', () => {
    const roles = MENU_TREE.flatMap((s) => s.items).filter((i) => i.kind === 'role').map((i) => (i as { role: string }).role)
    expect(roles).not.toContain('forceReload')
    expect(MENU_COMMANDS.find((c) => c.id === 'force_reload')?.accelerator).toBeUndefined()
    expect(MENU_COMMANDS.map((c) => c.id)).not.toContain('sidebar_opacity')
    expect(MENU_COMMANDS.map((c) => c.id)).not.toContain('new_terminal_tab')
  })

  it('leaves Search Work… to the page: a code editor keeps the chord for its own Delete Line, and the row only shows the key', () => {
    const item = MENU_COMMANDS.find((c) => c.id === 'search_work')!
    expect([item.pageKey, item.accelerator]).toEqual([true, 'CmdOrCtrl+Shift+K'])
  })

  it("draws Work's own rows only while some host has Work on: hidden, a row is gone from the menu and its key with it", () => {
    // The state's own list (the first paint reads it without the tree) is the tree's workOnly rows.
    expect(MENU_COMMANDS.filter((c) => c.workOnly).map((c) => c.id)).toEqual([...WORK_ONLY_IDS])
    const go = (state: MenuState) => resolveMenu(MENU_TREE, state).find((s) => s.label === 'Go')!.items
    const ids = (items: MenuNode[]) => items.flatMap((i) => (i.kind === 'command' ? [i.id] : []))
    expect(ids(go(EMPTY_MENU_STATE))).toContain('open_today')
    const off = go({ ...EMPTY_MENU_STATE, hidden: [...WORK_ONLY_IDS] })
    expect(ids(off)).not.toContain('open_today')
    expect(ids(off)).not.toContain('search_work')
    // The rows beside them are untouched.
    expect(ids(off)).toEqual(ids(go(EMPTY_MENU_STATE)).filter((id) => !(WORK_ONLY_IDS as readonly string[]).includes(id)))
    expect(sameMenuState(EMPTY_MENU_STATE, { ...EMPTY_MENU_STATE, hidden: ['open_today'] })).toBe(false)
    expect(sameMenuState({ ...EMPTY_MENU_STATE, hidden: [] }, EMPTY_MENU_STATE)).toBe(true)
  })

  it('has no duplicate ids', () => {
    const ids = MENU_COMMANDS.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('gives no two items one chord, the roles and the window menu included', () => {
    const all = [...MENU_TREE.flatMap((s) => chords(s.items)), ...WINDOW_MENU_CHORDS]
    const seen = new Map<string, number>()
    for (const c of all) seen.set(c, (seen.get(c) ?? 0) + 1)
    expect([...seen].filter(([, n]) => n > 1)).toEqual([])
  })

  it('takes no chord macOS keeps for itself, but full screen keeps its own', () => {
    const all = MENU_TREE.flatMap((s) => chords(s.items))
    // ⌃⌘F means full screen on a Mac: the row shows it and leaves it to main, which takes a computer's picture full screen
    expect(all.filter((c) => RESERVED.includes(c))).toEqual(['Ctrl+Cmd+F'])
    const full = MENU_COMMANDS.find((c) => c.id === 'full_screen')!
    expect(full).toMatchObject({ accelerator: 'Ctrl+Cmd+F', offMac: 'F11', pageKey: true, desktopOnly: true, toggle: { show: 'Enter Full Screen', hide: 'Exit Full Screen' } })
  })
})

describe('resolveMenu', () => {
  const find = (tree: ReturnType<typeof resolveMenu>, id: string) =>
    tree.flatMap((s) => s.items).flatMap((i) => (i.kind === 'submenu' ? i.items : [i])).find((i) => i.kind === 'command' && i.id === id) as { label: string; enabled?: boolean }

  it('relabels an open toggle and greys a disabled id', () => {
    const tree = resolveMenu(MENU_TREE, { open: ['toggle_sidebar'], disabled: ['pause_all_threads', 'focus_left'], checked: {} })
    expect(find(tree, 'toggle_sidebar').label).toBe('Hide Sidebar')
    expect(find(tree, 'toggle_panel').label).toBe('Show Panel')
    expect(find(tree, 'pause_all_threads').enabled).toBe(false)
    expect(find(tree, 'focus_left').enabled).toBe(false)
    expect(find(tree, 'stop_all_threads').enabled).toBe(true)
  })

  it('reads Close Pane on ⌘W while the focused tab is split, Close Tab otherwise', () => {
    expect(find(resolveMenu(MENU_TREE, EMPTY_MENU_STATE), 'close_tab').label).toBe('Close Tab')
    expect(find(resolveMenu(MENU_TREE, { open: ['close_tab'], disabled: [], checked: {} }), 'close_tab').label).toBe('Close Pane')
  })

  it('compares states without order', () => {
    const state = (open: string[], disabled: string[], checked: Record<string, boolean> = {}) => ({ open, disabled, checked })
    expect(sameMenuState(state(['a', 'b'], []), state(['b', 'a'], []))).toBe(true)
    expect(sameMenuState(state(['a'], []), state(['a'], ['b']))).toBe(false)
    expect(sameMenuState(state([], [], { away: false }), state([], []))).toBe(true)
    expect(sameMenuState(state([], [], { away: true }), state([], []))).toBe(false)
  })

  describe('while a live Office file has the focus', () => {
    const live = resolveMenu(MENU_TREE, { open: [], disabled: [], checked: {}, live: true, editing: ['find'] })
    const row = (id: string) => find(live, id) as { accelerator?: string; enabled?: boolean }

    it('gives Word the keys of ⌘F, ⌘P, ⌘S, ⇧⌘E, ⌘K and ⌘B, and turns off Find, Print, Export and Save', () => {
      for (const id of LIVE_KEY_IDS) expect(row(id).accelerator, id).toBeUndefined()
      for (const id of LIVE_OFF_IDS) expect(row(id).enabled, id).toBe(false)
      expect(row('go_to_file').enabled).toBe(true)
    })

    it('keeps Docket\'s own keys: Close Tab, Settings, New Thread', () => {
      expect(row('close_tab').accelerator).toBe('CmdOrCtrl+W')
      expect(row('open_settings').accelerator).toBe('CmdOrCtrl+,')
      expect(row('new_tab').accelerator).toBe('CmdOrCtrl+N')
    })

    it('counts as a change of state', () => {
      expect(sameMenuState(EMPTY_MENU_STATE, { ...EMPTY_MENU_STATE, live: true })).toBe(false)
      expect(sameMenuState({ ...EMPTY_MENU_STATE, live: false }, EMPTY_MENU_STATE)).toBe(true)
    })
  })

  describe('while a Work editor holds the caret', () => {
    const key = (tree: ReturnType<typeof resolveMenu>, id: string) => (find(tree, id) as { accelerator?: string }).accelerator
    const page = (tree: ReturnType<typeof resolveMenu>, id: string) => (find(tree, id) as { pageKey?: true }).pageKey
    const editing = (ids: string[]) => resolveMenu(MENU_TREE, { open: [], disabled: [], checked: {}, editing: ids })
    /** Every row's key, by id. */
    const keys = (tree: ReturnType<typeof resolveMenu>) =>
      Object.fromEntries(
        tree
          .flatMap((s) => s.items)
          .flatMap((i) => (i.kind === 'submenu' ? i.items : [i]))
          .flatMap((i) => (i.kind === 'command' ? [[i.id, i.accelerator]] : []))
      )

    it('outside an editor every row keeps the key the table gives it, and Print… shows none', () => {
      const plain = resolveMenu(MENU_TREE, EMPTY_MENU_STATE)
      expect(keys(plain)).toEqual(Object.fromEntries(MENU_COMMANDS.map((c) => [c.id, c.accelerator])))
      expect(key(plain, 'toggle_sidebar')).toBe('CmdOrCtrl+B')
      expect(key(plain, 'open_search')).toBe('CmdOrCtrl+K')
      expect(key(plain, 'go_to_file')).toBe('CmdOrCtrl+P')
      expect(key(plain, 'find')).toBe('CmdOrCtrl+F')
      expect(key(plain, 'print')).toBeUndefined()
      expect(key(plain, 'export')).toBe('CmdOrCtrl+Shift+E')
      expect(keys(resolveMenu(MENU_TREE, { open: [], disabled: [], checked: {}, editing: [] }))).toEqual(keys(plain))
    })

    it('the four rows the editor took lose their keys, Print… takes ⌘P as the page\'s own, and no other row moves', () => {
      const tree = editing([...EDITOR_KEY_IDS])
      for (const id of EDITOR_KEY_IDS) expect(key(tree, id), id).toBeUndefined()
      expect(key(tree, 'print')).toBe('CmdOrCtrl+P')
      expect(page(tree, 'print')).toBe(true)
      const moved = new Set<string>([...EDITOR_KEY_IDS, 'print'])
      const plain = keys(resolveMenu(MENU_TREE, EMPTY_MENU_STATE))
      const now = keys(tree)
      for (const id of Object.keys(plain)) if (!moved.has(id)) expect(now[id], id).toBe(plain[id])
      // and still no two rows hold one chord
      const held = Object.values(now).filter((k): k is string => !!k).map(chord)
      expect(new Set(held).size).toBe(held.length)
    })

    it('a read-only editor takes only what it answers: ⌘B and ⌘K stay the app\'s, and ⌘P stays Go to File… until an editor answers Print…', () => {
      const read = editing(['find'])
      expect(key(read, 'toggle_sidebar')).toBe('CmdOrCtrl+B')
      expect(key(read, 'open_search')).toBe('CmdOrCtrl+K')
      expect(key(read, 'go_to_file')).toBe('CmdOrCtrl+P')
      expect(key(read, 'print')).toBeUndefined()
      expect(key(read, 'find')).toBeUndefined()
      const bold = editing(['toggle_sidebar', 'open_search'])
      expect(key(bold, 'toggle_sidebar')).toBeUndefined()
      expect(key(bold, 'go_to_file')).toBe('CmdOrCtrl+P')
      expect(key(bold, 'print')).toBeUndefined()
    })

    it('the state compares by what is held, and the tree itself keeps its keys', () => {
      const state = (ids?: string[]) => ({ open: [], disabled: [], checked: {}, ...(ids ? { editing: ids } : {}) })
      expect(sameMenuState(state(), state([]))).toBe(true)
      expect(sameMenuState(state(['find', 'go_to_file']), state(['go_to_file', 'find']))).toBe(true)
      expect(sameMenuState(state(['find']), state())).toBe(false)
      editing([...EDITOR_KEY_IDS])
      expect(MENU_COMMANDS.find((c) => c.id === 'toggle_sidebar')!.accelerator).toBe('CmdOrCtrl+B')
      expect(MENU_COMMANDS.find((c) => c.id === 'print')!.accelerator).toBeUndefined()
    })

  })

  it("ticks Away for all workspaces and for the workspace in front, each by itself, in their own group after Mark All Read", () => {
    const threads = MENU_TREE.find((s) => s.label === 'Threads')!.items
    const at = threads.findIndex((i) => i.kind === 'command' && i.id === 'away_all')
    expect(threads[at - 2]).toMatchObject({ kind: 'command', id: 'mark_all_read' })
    expect(threads[at - 1].kind).toBe('separator')
    expect(threads[at]).toMatchObject({ label: 'Away in All Workspaces', checkbox: true })
    expect(threads[at + 1]).toMatchObject({ id: 'away', label: 'Away in This Workspace', checkbox: true })
    // every workspace has the switch, a job's too: neither row is Work's alone
    for (const row of threads.slice(at, at + 2)) expect(row).not.toHaveProperty('workOnly')
    expect(threads[at + 2].kind).toBe('separator')
    const ticked = (id: string, checked: Record<string, boolean>) =>
      (find(resolveMenu(MENU_TREE, { open: [], disabled: [], checked }), id) as { checked?: boolean }).checked
    expect(ticked('away', { away: true })).toBe(true)
    expect(ticked('away_all', { away: true })).toBe(false)
    expect(ticked('away_all', { away_all: true, away: true })).toBe(true)
    expect(ticked('away', {})).toBe(false)
    const held = (id: string) => (find(resolveMenu(MENU_TREE, { open: [], disabled: ['away'], checked: {} }), id) as { enabled?: boolean }).enabled
    expect([held('away'), held('away_all')]).toEqual([false, true])
    expect((find(resolveMenu(MENU_TREE, EMPTY_MENU_STATE), 'mark_all_read') as { checked?: boolean }).checked).toBeUndefined()
  })
})

describe('inAppMenus', () => {
  const menus = inAppMenus(MENU_TREE)
  const ids = menus.flatMap((m) => m.items.flatMap((i) => (i.kind === 'item' ? [i.id] : [])))

  it('lists File, Edit, View, Go and Threads', () => {
    expect(menus.map((m) => m.label)).toEqual(['File', 'Edit', 'View', 'Go', 'Threads'])
  })

  it('drops roles, main ids and desktop-only rows', () => {
    for (const id of [...MAIN_MENU_IDS, 'new_window', 'new_terminal', 'toggle_terminal']) expect(ids).not.toContain(id)
    const labels = menus.flatMap((m) => m.items.flatMap((i) => (i.kind === 'item' ? [i.label] : [])))
    for (const label of ['Undo', 'Close Window', 'Developer Tools']) expect(labels).not.toContain(label)
  })

  it('reads toggles as Show, puts a submenu inline and keeps separators between rows only', () => {
    const view = menus.find((m) => m.label === 'View')!
    expect(view.items.find((i) => i.kind === 'item' && i.id === 'toggle_sidebar')).toEqual({ kind: 'item', id: 'toggle_sidebar', label: 'Show Sidebar', accelerator: 'CmdOrCtrl+B' })
    expect(view.items.find((i) => i.kind === 'item' && i.id === 'focus_left')).toMatchObject({ label: 'Focus Pane Left' })
    const edit = menus.find((m) => m.label === 'Edit')!
    expect(edit.items.map((i) => (i.kind === 'item' ? i.id : '—'))).toEqual(['find', 'find_in_project'])
    for (const menu of menus) {
      expect(menu.items[0].kind).toBe('item')
      expect(menu.items.at(-1)!.kind).toBe('item')
      menu.items.forEach((item, i) => {
        if (item.kind === 'separator') expect(menu.items[i - 1].kind).toBe('item')
      })
    }
  })
})

describe("inAppMenus in a Windows desktop window", () => {
  const menus = inAppMenus(MENU_TREE, 'desktop')
  const ids = menus.flatMap((m) => m.items.flatMap((i) => (i.kind === 'item' ? [i.id] : [])))

  it('adds Help, and keeps the rows a browser drops: the only way to the ones with no key', () => {
    expect(menus.map((m) => m.label)).toEqual(['File', 'Edit', 'View', 'Go', 'Threads', 'Help'])
    for (const id of ['open_file', 'new_window', 'new_terminal', 'toggle_terminal', 'show_logs', 'profile_host', 'reload_window', 'force_reload', 'whats_new']) expect(ids).toContain(id)
  })

  it('leaves Quit and every role out, and shows the key a PC has', () => {
    expect(ids).not.toContain('quit')
    const labels = menus.flatMap((m) => m.items.flatMap((i) => (i.kind === 'item' ? [i.label] : [])))
    for (const label of ['Undo', 'Close Window', 'Developer Tools']) expect(labels).not.toContain(label)
    // Reload Window acts in main, so a PC's menu has it too: a page that stopped answering still reloads
    expect(labels).toContain('Reload Window')
    const view = menus.find((m) => m.label === 'View')!
    expect(view.items.find((i) => i.kind === 'item' && i.id === 'full_screen')).toMatchObject({ accelerator: 'F11' })
  })

  it('names a toggle by what its press does: the show label at rest, the hide label for one the window says is open', () => {
    const label = (open: string[], id: string): string | undefined =>
      inAppMenus(MENU_TREE, 'desktop', open).flatMap((m) => m.items.flatMap((i) => (i.kind === 'item' && i.id === id ? [i.label] : [])))[0]
    expect(label([], 'open_masters')).toBe('Masters')
    expect(label(['open_masters'], 'open_masters')).toBe('Close Masters')
    expect(label(['toggle_sidebar'], 'toggle_sidebar')).toBe('Hide Sidebar')
    expect(label(['toggle_sidebar'], 'toggle_panel')).toBe('Show Panel')
  })

  it("offers Capture in the Mac's File menu and in no in-app bar, which no Mac draws", () => {
    const file = MENU_TREE.find((m) => m.label === 'File')!
    expect(file.items.find((i) => i.kind === 'command' && i.id === 'capture')).toMatchObject({ label: 'Capture', macOnly: true, desktopOnly: true })
    expect(ids).not.toContain('capture')
    expect(inAppMenus(MENU_TREE, 'web').flatMap((m) => m.items.flatMap((i) => (i.kind === 'item' ? [i.id] : [])))).not.toContain('capture')
  })

  it("names main's rows a window may ask for: all of them but Quit", () => {
    expect(MAIN_MENU_IDS.filter(runsInMain)).toEqual(['profile_host', 'show_logs', 'reload_window', 'force_reload', 'capture'])
    expect(runsInMain('toggle_sidebar')).toBe(false)
  })
})
