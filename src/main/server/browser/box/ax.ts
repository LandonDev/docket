import { OBSERVATION_TEXT } from '@shared/computer/protocol'
import { cutName, cutValue, formatHeader, formatLine, formatOthers, hasRoleDefault, sortStates, STRUCTURAL_ROLES, TOGGLE_ROLES, type ElementLine, type LineFrame, type StateWord } from '@shared/computer/observation'

/**
 * Chromium's accessibility tree, as DevTools gives it
 * (`Accessibility.getFullAXTree`), read into the observation grammar of
 * docs/computer-protocol.md §4.1: the same roles, names, values, states
 * and indices the Mac's AX reader prints, so the host's tools, its book of
 * the window and the hold's reading of the screen work on it unchanged.
 * See §28 for what differs from the Mac's reader.
 */

export interface AxValue {
  value?: unknown
}
export interface AxNode {
  nodeId: string
  ignored?: boolean
  role?: AxValue
  name?: AxValue
  value?: AxValue
  properties?: { name: string; value: AxValue }[]
  childIds?: string[]
  backendDOMNodeId?: number
  /** the frame the node is in: '' for the page's own, else the frame's id (box/service.ts merges each frame's tree under its owner) */
  frame?: string
}

/** Chromium's roles to the grammar's words; a role not here is a layout role and its children rise. */
const ROLES: Readonly<Record<string, string>> = {
  RootWebArea: 'web area',
  WebArea: 'web area',
  button: 'button',
  link: 'link',
  textbox: 'input',
  searchbox: 'search',
  combobox: 'combo box',
  checkbox: 'checkbox',
  switch: 'switch',
  radio: 'radio',
  tab: 'tab',
  tablist: 'tabs',
  heading: 'heading',
  image: 'image',
  img: 'image',
  list: 'list',
  listbox: 'list',
  option: 'row',
  table: 'table',
  grid: 'table',
  treegrid: 'outline',
  tree: 'outline',
  treeitem: 'row',
  row: 'row',
  cell: 'cell',
  gridcell: 'cell',
  columnheader: 'cell',
  rowheader: 'cell',
  menu: 'menu',
  menubar: 'menu bar',
  menuitem: 'menu item',
  menuitemcheckbox: 'menu item',
  menuitemradio: 'menu item',
  dialog: 'dialog',
  alertdialog: 'dialog',
  StaticText: 'text',
  slider: 'slider',
  spinbutton: 'stepper',
  progressbar: 'progress',
  toolbar: 'toolbar',
  form: 'group',
  group: 'group',
  radiogroup: 'group',
  navigation: 'group',
  main: 'group',
  region: 'group',
  banner: 'group',
  contentinfo: 'group',
  complementary: 'group',
  search: 'group',
  article: 'group',
  section: 'group',
  listitem: 'group',
  DisclosureTriangle: 'disclosure',
  date: 'date',
  DateTime: 'date',
  InputTime: 'date',
  ColorWell: 'color well',
  meter: 'level',
  scrollbar: 'scroll area',
  // an embedded frame is a group by its title, its own page's tree read under it (box/service.ts `pageFrames`)
  Iframe: 'group',
  IframePresentational: 'group'
}

/** Elements keep their index while they exist, and a number is never given twice (§4.2): one book per session × app. */
export class IndexBook {
  private next = 1
  private readonly byKey = new Map<string, number>()
  /** the element's DOM node by index, and the frame it is in, for acting on it */
  readonly nodes = new Map<number, { backend: number | null; key: string; frame: string }>()

  indexOf(key: string, backend: number | null, frame = ''): number {
    let i = this.byKey.get(key)
    if (i === undefined) {
      i = this.next++
      this.byKey.set(key, i)
    }
    this.nodes.set(i, { backend, key, frame })
    return i
  }
  /** A page that went away: its elements are gone, their numbers never come back. */
  forget(prefix: string): void {
    for (const [key, i] of this.byKey)
      if (key.startsWith(prefix)) {
        this.byKey.delete(key)
        this.nodes.delete(i)
      }
  }
}

const prop = (n: AxNode, name: string): unknown => n.properties?.find((p) => p.name === name)?.value.value
const rawText = (v: AxValue | undefined): string => (v?.value === undefined || v.value === null ? '' : String(v.value))
const text = (v: AxValue | undefined): string => rawText(v).trim()
/** Roles whose value is what a send would carry: always printed, raw (outward.ts `screenMark` binds them). */
const EDITABLE_ROLES: ReadonlySet<string> = new Set(['input', 'text area', 'combo box', 'search', 'pop up', 'stepper', 'slider'])
const NO_VALUE_ROLES: ReadonlySet<string> = new Set(['password', 'checkbox', 'switch', 'radio'])
const DROP_VALUE_ROLES: ReadonlySet<string> = new Set(['group', 'heading', 'row', 'cell', 'tabs', 'toolbar', 'menu bar'])
const COLLAPSIBLE_ROLES: ReadonlySet<string> = new Set(['row', 'cell', 'disclosure'])
const READONLY_ROLES: ReadonlySet<string> = new Set(['input', 'search', 'text area', 'combo box', 'date'])
const EMPTY_STATES: StateWord[] = []
const EMPTY_ACTIONS: string[] = []

export interface ReadOptions {
  /** the page's key in the book: its target id */
  page: string
  /** the DOM nodes that are password fields (Chromium names their role `textbox`), as `<frame>:<backend id>` */
  passwords: ReadonlySet<string>
  /** only this element's subtree (`state.get` with `element`) */
  root?: number
  /** every value whole, never cut: what a hold binds (desktop/held.ts) */
  whole?: boolean
}

/** One kept element and what acting on it needs. */
export interface Kept {
  line: ElementLine
  backend: number | null
  /** the frame its node is in ('' for the page's own) */
  frame: string
  parent: number | null
}

export interface ReadTree {
  kept: Kept[]
  focused: number | null
}

/** The tree in reading order, with what §4.3 keeps; children of a dropped node rise to its parent's depth. */
export function readTree(nodes: readonly AxNode[], book: IndexBook, o: ReadOptions): ReadTree {
  const byId = new Map<string, AxNode>()
  const childOf = new Set<string>()
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!
    byId.set(n.nodeId, n)
    const kids = n.childIds
    if (kids) for (let j = 0; j < kids.length; j++) childOf.add(kids[j]!)
  }
  const hasPasswords = o.passwords.size > 0
  const hasRoot = o.root !== undefined
  const kept: Kept[] = []
  let focused: number | null = null
  const visit = (n: AxNode, depth: number, parent: number | null, pName: string, pVal: string, rooted: boolean): void => {
    const raw = text(n.role)
    let role = n.ignored ? undefined : ROLES[raw]
    const backend = n.backendDOMNodeId ?? null
    const frame = n.frame ?? ''
    let states: StateWord[] = EMPTY_STATES
    if (role) {
      if (role === 'input') {
        if (hasPasswords && backend !== null && o.passwords.has(`${frame}:${backend}`)) role = 'password'
        if (role === 'input' && n.properties && prop(n, 'multiline') === true) role = 'text area'
      }
      if (role !== 'text' && (n.properties?.length || TOGGLE_ROLES.has(role))) states = statesOf(n, role)
    }
    const name = text(n.name)
    // A field's value is what would go: printed raw, never trimmed, and even when it repeats the field's name (a
    // composer named by its own text), so a change anywhere in it is seen and a long one is read again whole.
    const editable = !!role && EDITABLE_ROLES.has(role)
    let value = role && !NO_VALUE_ROLES.has(role) ? (editable ? rawText(n.value) : text(n.value)) : ''
    if (value && !editable && (STRUCTURAL_ROLES.has(role!) || DROP_VALUE_ROLES.has(role!) || value === name)) value = ''
    const keep =
      !!role &&
      !(role === 'text' && (!name || name === pName || name === pVal)) &&
      !(role === 'group' && !name && !states.length) &&
      (!!name || !!value || hasRoleDefault(role) || states.length > 0 || STRUCTURAL_ROLES.has(role))
    let here = parent
    let inside = rooted
    let nextDepth = depth
    if (keep) {
      // backend ids are per renderer process: a frame drawn in another one keys its nodes by its own id
      const index = book.indexOf(`${o.page}:${frame ? `${frame}:` : ''}${backend ?? n.nodeId}`, backend, frame)
      inside = rooted || index === o.root
      if (inside) {
        const line: ElementLine = {
          depth: depth < OBSERVATION_TEXT.maxDepth ? depth : OBSERVATION_TEXT.maxDepth,
          index,
          role: role!,
          ...(name ? { name: cutName(name) } : {}),
          // An element read (`root`) answers its values uncut (§4.4): the hold binds a long field by what it holds whole.
          ...(value ? { value: hasRoot || o.whole ? value : cutValue(value) } : {}),
          states: states === EMPTY_STATES ? [] : states,
          actions: EMPTY_ACTIONS as ElementLine['actions']
        }
        kept.push({ line, backend, frame, parent })
        if (states.length && states.includes('focused')) focused = index
        nextDepth = depth + 1
      }
      here = index
    }
    const kids = n.childIds
    if (kids && kids.length) {
      const nextPName = keep ? name : pName
      const nextPVal = keep ? text(n.value) : pVal
      const childDepth = inside ? nextDepth : depth
      for (let i = 0; i < kids.length; i++) {
        const c = byId.get(kids[i]!)
        if (c) visit(c, childDepth, here, nextPName, nextPVal, inside)
      }
    }
  }
  for (let i = 0; i < nodes.length; i++) {
    const r = nodes[i]!
    if (!childOf.has(r.nodeId)) visit(r, 0, null, '', '', !hasRoot)
  }
  if (hasRoot && kept.length) {
    const top = kept[0]!.line.depth
    for (let i = 0; i < kept.length; i++) kept[i]!.line.depth -= top
  }
  return { kept, focused }
}

/** The address bar's name, as Chrome's own window names it: the hold reads a page's site from it. */
export const ADDRESS_NAME = 'Address and search bar'

/**
 * The browser around the page, as a window of Chrome on the Mac reads: the
 * window, its address bar holding the page's address, and the page under
 * them. A headless Chromium draws no such frame, but the hold judges Return
 * in a mail or chat page by the address bar's site (outward.ts `pageHost`),
 * and the model navigates by typing into it as it would on the Mac.
 */
export function withChrome(tree: ReadTree, book: IndexBook, page: string, title: string, url: string, addressFocused: boolean): ReadTree {
  const window = book.indexOf(`${page}:window`, null)
  const address = book.indexOf(`${page}:address`, null)
  const kept: Kept[] = [
    { line: { depth: 0, index: window, role: 'window', ...(title ? { name: cutName(title) } : {}), states: [], actions: [] }, backend: null, frame: '', parent: null },
    { line: { depth: 1, index: address, role: 'input', name: ADDRESS_NAME, ...(url ? { value: cutValue(url) } : {}), states: addressFocused ? ['focused'] : [], actions: [] }, backend: null, frame: '', parent: window },
    ...tree.kept.map((k) => ({ ...k, line: { ...k.line, depth: Math.min(k.line.depth + 1, OBSERVATION_TEXT.maxDepth) }, parent: k.parent ?? window }))
  ]
  if (addressFocused) for (const k of kept.slice(2)) k.line = { ...k.line, states: k.line.states.filter((s) => s !== 'focused') }
  return { kept, focused: addressFocused ? address : tree.focused }
}

function statesOf(n: AxNode, role: string): StateWord[] {
  const s: StateWord[] = []
  let checked: unknown
  const props = n.properties
  if (props) {
    for (let i = 0; i < props.length; i++) {
      const p = props[i]!
      const v = p.value.value
      switch (p.name) {
        case 'focused':
          if (v === true) s.push('focused')
          break
        case 'selected':
          if (v === true) s.push('selected')
          break
        case 'disabled':
          if (v === true) s.push('disabled')
          break
        case 'checked':
          checked = v
          break
        case 'expanded':
          if (v === true) s.push('expanded')
          else if (v === false && COLLAPSIBLE_ROLES.has(role)) s.push('collapsed')
          break
        case 'required':
          if (v === true) s.push('required')
          break
        case 'invalid':
          if (v !== undefined && v !== 'false' && v !== false) s.push('invalid')
          break
        case 'modal':
          if (v === true) s.push('modal')
          break
        case 'readonly':
          if (v === true && READONLY_ROLES.has(role)) s.push('read-only')
          break
      }
    }
  }
  if (TOGGLE_ROLES.has(role)) {
    s.push(checked === 'mixed' ? 'mixed' : checked === true || checked === 'true' ? 'checked' : 'unchecked')
  }
  return s.length > 1 ? sortStates(s) : s
}

export interface Header {
  app: string
  window: string
  width: number
  height: number
  loading: boolean
  others: string[]
}

/** Too poor to act from (§4.5): fewer than three elements with a role-default action and under 200 bytes of names and values. */
export function thinTree(tree: ReadTree): boolean {
  let actionable = 0
  let bytes = 0
  for (let i = 0; i < tree.kept.length; i++) {
    const line = tree.kept[i]!.line
    if (line.role !== 'window' && line.role !== 'web area' && hasRoleDefault(line.role)) {
      if (++actionable >= OBSERVATION_TEXT.thinActionable) return false
    }
    if (line.name) bytes += Buffer.byteLength(line.name)
    if (line.value) bytes += Buffer.byteLength(line.value)
    if (bytes >= 200) return false
  }
  return true
}

/**
 * The observation's text: the header, the lines, and the `(truncated …)`
 * line when the budget cut. Lines with frames carry them. Past the budget
 * the walk's tail goes first (a page's footer before its form).
 */
export function observationText(h: Header, tree: ReadTree, frames: ReadonlyMap<number, LineFrame> | null, budget: number = 24_000): { text: string; omitted: number; lines: number; thin: boolean } {
  const thin = thinTree(tree)
  const header = { app: h.app, window: h.window, width: h.width, height: h.height, loading: h.loading, change: null, thin, ...(tree.focused !== null ? { focused: tree.focused } : {}) }
  const others = h.others.map((title) => ({ title }))
  const headLine = formatHeader(header)
  const othersLine = others.length ? formatOthers(others) : null
  const prefix = othersLine ? `${headLine}\n${othersLine}` : headLine
  const prefixLines = othersLine ? 2 : 1
  const n = tree.kept.length
  if (n === 0) return { text: prefix, omitted: 0, lines: prefixLines, thin }
  // Format each line once and compute cumulative UTF-8 bytes so budget truncation is O(1) instead of reformatting N times.
  const formatted = new Array<string>(n)
  const cumBytes = new Array<number>(n)
  let totalLineBytes = 0
  let focusedPos = -1
  for (let i = 0; i < n; i++) {
    const k = tree.kept[i]!
    const frame = frames?.get(k.line.index)
    const str = formatLine(frame ? { type: 'element', ...k.line, frame } : { type: 'element', ...k.line })
    formatted[i] = str
    totalLineBytes += 1 + Buffer.byteLength(str)
    cumBytes[i] = totalLineBytes
    if (tree.focused !== null && k.line.index === tree.focused) focusedPos = i
  }
  const prefixBytes = Buffer.byteLength(prefix)
  if (prefixBytes + totalLineBytes <= budget || n <= 1) {
    return { text: `${prefix}\n${formatted.join('\n')}`, omitted: 0, lines: n + prefixLines, thin }
  }
  const root = tree.kept[0]!.line.index
  let keep = n
  let chosenKeep = 1
  let chosenFocusLine: string | null = null
  let chosenTruncLine = ''
  let omitted = n - 1
  while (keep > 1) {
    keep = Math.max(1, Math.floor(keep * 0.9))
    let extraFocusLine: string | null = null
    let extraFocusBytes = 0
    if (focusedPos >= keep) {
      const fk = tree.kept[focusedPos]!
      const prevDepth = tree.kept[keep - 1]!.line.depth
      const frame = frames?.get(fk.line.index)
      extraFocusLine = formatLine({
        type: 'element',
        ...fk.line,
        depth: Math.min(fk.line.depth, prevDepth + 1),
        ...(frame ? { frame } : {})
      })
      extraFocusBytes = 1 + Buffer.byteLength(extraFocusLine)
    }
    const cutLen = keep + (extraFocusLine ? 1 : 0)
    const candOmitted = n - cutLen
    const truncLine = formatLine({ type: 'truncated', omitted: candOmitted, element: root })
    const candBytes = prefixBytes + cumBytes[keep - 1]! + extraFocusBytes + 1 + Buffer.byteLength(truncLine)
    chosenKeep = keep
    chosenFocusLine = extraFocusLine
    chosenTruncLine = truncLine
    omitted = candOmitted
    if (candBytes <= budget) break
  }
  const out = formatted.slice(0, chosenKeep)
  if (chosenFocusLine) out.push(chosenFocusLine)
  out.push(chosenTruncLine)
  return { text: `${prefix}\n${out.join('\n')}`, omitted, lines: out.length + prefixLines, thin }
}
