/**
 * The host's own reading of whether a computer act sends something out
 * (docs/computer-protocol.md §19.3 "The hold in a Work thread",
 * docs/agents/work-outbox.md). In a Work thread the host classes each call
 * from what is on the screen, whatever the model flagged: a tricked model
 * is exactly the one that will not flag its click on Send.
 *
 * What is held:
 *  - a click, a press or a pick on a control named for an outward act
 *    (`OUTWARD_VERBS`), or on anything inside one; a click by position that
 *    lands on such a control, when the screen was read with frames; a press
 *    with no target of its own where the pointer was last put;
 *  - a menu item picked by a path any part of which is such a name, outside
 *    the menus that only edit what is in front of the person;
 *  - Return, a typed line break or `confirm` in the message box of a chat
 *    app or page, in a field whose surroundings hold such a control, in a
 *    sheet or dialog whose default may be one, or with the focus on one;
 *    Shift or Option with Return is a new line and is not;
 *  - Command or Control with Return wherever that sends or submits, a mail
 *    app or page included, and ⇧⌘D in a mail app;
 *  - Space or Return with the focus on such a control.
 *  - a step that writes in a co-authoring editor: another person can see
 *    each change as it is made;
 *  - a click, Return or Space on a page's own outward control
 *    (`PAGE_OUTWARD`: Microsoft Forms made, sent or opened in Excel from
 *    SharePoint, Excel for the web and Forms' results), read with its kind.
 *
 * What this cannot catch, in the same class as the unfenced shell: a click
 * by position on a control the screen reader gives no name (a canvas app,
 * a remote desktop, a picture of a button); a control named for something
 * off the list; an act split so that no single call reads as outward; a
 * web address opened in a browser whose page acts on being fetched (a
 * one-click unsubscribe link); a page's outward control named off
 * `PAGE_OUTWARD` or drawn with no name, or a listed one a redesign renamed.
 * The hold does not claim otherwise.
 */
import { sha256Hex } from '../sha256'
import { FORMS_HOSTS, isFormsHost } from '../work/msforms'
import { parseKeyCombo, parseObservation, type Modifier } from './observation'
import { CONFIRM_KIND_INFO } from './policy'
import { OBSERVATION_TEXT, type ComputerAction } from './protocol'
import { dropApp } from './stepLines'
import { menuPathSegments } from './tools'

/**
 * Names of controls that send, post, pay, share, delete or answer for the
 * person. A control's name fits when it is one of these or starts with one
 * and a space ("Send now", "Reply to all", "Pay $12.00", "Delete draft…").
 * Lower case; the list is data, and an app's own form goes here.
 */
export const OUTWARD_VERBS = [
  'send',
  'send now',
  'reply',
  'reply all',
  'forward',
  'post',
  'publish',
  'share',
  'submit',
  'sign',
  'pay',
  'pay now',
  'buy',
  'buy now',
  'purchase',
  'complete purchase',
  'order',
  'place order',
  'checkout',
  'check out',
  'confirm',
  'accept',
  'approve',
  'decline',
  'reject',
  'delete',
  'remove',
  'invite',
  'book',
  'subscribe',
  'unsubscribe',
  'transfer',
  'donate',
  'comment',
  'tweet',
  'rsvp'
] as const

/**
 * The names Return carries out from a text field. Narrower than the whole
 * list: Return in a rename field beside a toolbar's Share or Delete button
 * sends nothing, and holding it would hold every rename.
 */
export const RETURN_VERBS: readonly string[] = ['send', 'send now', 'reply', 'reply all', 'forward', 'post', 'publish', 'submit', 'sign', 'pay', 'pay now', 'buy', 'buy now', 'purchase', 'complete purchase', 'place order', 'checkout', 'check out', 'confirm', 'book', 'subscribe', 'transfer', 'donate', 'comment', 'tweet', 'rsvp']

/** Names that start like an outward verb and are not one. */
const NOT_OUTWARD: readonly RegExp[] = [
  /^sign (in|up|out|on|off)\b/,
  /^order by\b/,
  /^send (to back|backward|backwards)\b/,
  /^share (screen|my screen)\b/,
  /^(post|book|sign|order|comment)s\b/,
  /^forward (delete|one|to the)\b/,
  /^remove (formatting|filter|filters|sort)\b/,
  /^delete (word|line|character|to)\b/
]

/** Bundle ids of chat and mail apps: Return in their message box sends. */
export const CHAT_APP_BUNDLES: readonly string[] = [
  'com.microsoft.teams',
  'com.microsoft.teams2',
  'com.tinyspeck.slackmacgap',
  'com.hnc.Discord',
  'com.apple.MobileSMS',
  'com.apple.mail',
  'com.microsoft.Outlook',
  'net.whatsapp.WhatsApp',
  'WhatsApp',
  'ru.keepcoder.Telegram',
  'org.telegram.desktop',
  'com.facebook.archon',
  'org.whispersystems.signal-desktop',
  'us.zoom.xos',
  'com.readdle.smartemail-Mac',
  'com.superhuman.electron',
  'com.linear',
  'com.tencent.xinWeChat',
  'org.mozilla.thunderbird',
  'com.skype.skype',
  'im.riot.app',
  'jp.naver.line.mac',
  'com.automattic.beeper.desktop',
  'com.mimestream.Mimestream',
  'it.bloop.airmail2',
  'com.hey.app.desktop',
  'Mattermost.Desktop',
  'com.wearezeta.zclient.mac',
  'chat.rocket',
  'org.zulip.zulip-electron',
  'keybase.Electron',
  // Windows, by exe as tc-computer.exe names an app (§29.2)
  'ms-teams.exe',
  'teams.exe',
  'slack.exe',
  'discord.exe',
  'whatsapp.exe',
  'telegram.exe',
  'signal.exe',
  'zoom.exe',
  'outlook.exe',
  'olk.exe',
  'thunderbird.exe'
]
/** The same apps by the name the app list shows, for a call that names no bundle, and for a chat page installed as an app of its own. */
export const CHAT_APP_NAMES: readonly string[] = [
  'microsoft teams',
  'teams',
  'slack',
  'discord',
  'messages',
  'mail',
  'outlook',
  'microsoft outlook',
  'whatsapp',
  'telegram',
  'messenger',
  'signal',
  'zoom',
  'spark',
  'superhuman',
  'wechat',
  'thunderbird',
  'skype',
  'element',
  'line',
  'beeper',
  'mimestream',
  'airmail',
  'hey',
  'mattermost',
  'gmail',
  'google chat',
  'google messages',
  'instagram',
  'linkedin'
]
/** Mail apps. Return in a mail is a new line: only the chords send there (⌘Return, Ctrl+Return, ⇧⌘D). */
const MAIL_APP = /(^|\.)(mail|outlook|smartemail|superhuman|thunderbird|mimestream|airmail|gmail)/i
/** Pages that are mail, by host: judged as a mail app is. */
export const MAIL_HOSTS: readonly string[] = ['mail.google.com', 'outlook.office.com', 'outlook.office365.com', 'outlook.live.com', 'outlook.cloud.microsoft', 'mail.proton.me', 'mail.yahoo.com', 'app.fastmail.com', 'icloud.com']
/** Menus that only edit what is in front of the person: Edit > Delete removes a selection, it sends nothing. */
const LOCAL_MENUS = ['edit', 'format', 'view', 'arrange', 'insert', 'window', 'help', 'selection', 'go', 'table', 'tools', 'history', 'bookmarks']
/** The names a multi-line box's own surroundings must hold for plain Return in it to send: a chat composer's. */
const COMPOSER_VERBS: readonly string[] = ['send', 'send now']

/** Browsers: a page's host decides, read from the address bar. */
export const BROWSER_BUNDLES: readonly string[] = [
  'com.google.Chrome',
  'com.google.Chrome.canary',
  'com.google.chrome.for.testing',
  'com.apple.Safari',
  'com.microsoft.edgemac',
  'company.thebrowser.Browser',
  'com.brave.Browser',
  'org.mozilla.firefox',
  'com.vivaldi.Vivaldi',
  'com.operasoftware.Opera',
  'at.studio.AsideBrowser',
  // the box's own Chromium (work/browser/box): its service names it so
  'org.chromium.Chromium',
  // Windows, by exe (§29.2)
  'msedge.exe',
  'chrome.exe',
  'firefox.exe',
  'brave.exe',
  'vivaldi.exe',
  'opera.exe',
  'arc.exe'
]
/** A page installed as an app of its own runs in its browser's bundle with this before its id. */
const WEB_APP_BUNDLE = /^(com\.google\.Chrome|com\.microsoft\.edgemac|com\.brave\.Browser)\.app\./i
/** Hosts whose pages are chat or mail: Return in their message box sends. A host fits itself and its subdomains. */
export const CHAT_HOSTS: readonly string[] = [
  'teams.microsoft.com',
  'teams.live.com',
  'teams.cloud.microsoft',
  'app.slack.com',
  'discord.com',
  'web.whatsapp.com',
  'web.telegram.org',
  'web.skype.com',
  'messages.google.com',
  'chat.google.com',
  'mail.google.com',
  'outlook.office.com',
  'outlook.office365.com',
  'outlook.live.com',
  'outlook.cloud.microsoft',
  'mail.proton.me',
  'mail.yahoo.com',
  'app.fastmail.com',
  'icloud.com',
  'messenger.com',
  'instagram.com',
  'linkedin.com',
  'x.com',
  'facebook.com'
]

/** Pages that can show an edit to other people as it is made. */
export const COAUTHOR_HOSTS: readonly string[] = ['docs.google.com', '*.sharepoint.com', '*.officeapps.live.com', 'onedrive.live.com', '*.office.com', 'office.com', '*.cloud.microsoft', '*.officeonline.com']
/** Desktop Office files can live in OneDrive or be co-authored; the screen cannot tell. */
export const COAUTHOR_APP_BUNDLES: readonly string[] = ['com.microsoft.Word', 'com.microsoft.Excel', 'com.microsoft.Powerpoint']
export const COAUTHOR_EXES: readonly string[] = ['winword.exe', 'excel.exe', 'powerpnt.exe']

/** The confirm kinds a page's own outward control is held as (policy.ts `CONFIRM_KIND_INFO`). */
export type PageOutwardKind = 'send' | 'access'

/**
 * A control a page names for an outward act that no verb of `OUTWARD_VERBS` carries, or carries with too little to
 * say: Microsoft Forms reached from SharePoint and Excel for the web, which stay open to agents as Files' and
 * Office's pages (docs/agents/work-msforms.md). A control fits by the page's host and path, its own role and name,
 * and where it sits: inside a menu or control named in `within` (or with that one expanded on the screen), or in a
 * dialog whose words match `dialog`. A click on it, by element, position or name, and Return or Space with the
 * focus on it are held with the window's picture.
 */
export interface PageOutward {
  /** a host fits itself; `*.x` fits x's subdomains */
  hosts: readonly string[]
  /** the address's path (and query) must match */
  path: RegExp
  /** the control's name, as `norm` reads it */
  name: string
  roles: readonly string[]
  /** a menu or control it sits in, or one expanded on the screen, by name as `norm` reads it */
  within?: readonly string[]
  /** a dialog or sheet it sits in, by its name or the words inside it */
  dialog?: RegExp
  /** the act's word on the card */
  label: string
  kind: PageOutwardKind
}

const SHAREPOINT = ['*.sharepoint.com']
/** Excel for the web: in a SharePoint or OneDrive document's own page, or on Office's hosts. */
const EXCEL_WEB = ['*.sharepoint.com', 'onedrive.live.com', 'excel.cloud.microsoft', 'excel.officeapps.live.com', 'excel.office.com']
/** A SharePoint site's library pages, a OneDrive's included. */
const LIBRARY_PATH = /^\/(sites|teams|personal)\/|^\/:[a-z]:\/|\/forms\/[^/]*\.aspx|\/_layouts\/15\/(onedrive|viewlsts)\.aspx|\/shared(%20| )documents/i
/** Excel's own page: a workbook opened in Excel for the web. */
const EXCEL_PATH = /^\/:x:\/|\/_layouts\/15\/(doc|doc2|xlviewer|wopiframe2?)\.aspx|^\/x\/|^\/(edit|view)\.aspx|^\/$|^\/(launch|open|we)\b/i
const MENU_ROLES = ['menu item', 'button', 'link', 'menu button', 'radio', 'checkbox']

export const PAGE_OUTWARD: readonly PageOutward[] = [
  // a SharePoint library's Create or upload (New on older pages) → Forms survey: a form made in the library, its link the team's
  { hosts: SHAREPOINT, path: LIBRARY_PATH, name: 'forms survey', roles: MENU_ROLES, within: ['create or upload', 'new', 'create'], label: 'Create a form', kind: 'access' },
  // the library's Forms command → Create new form
  { hosts: SHAREPOINT, path: LIBRARY_PATH, name: 'create new form', roles: MENU_ROLES, within: ['forms'], label: 'Create a form', kind: 'access' },
  // Excel for the web: Insert → Forms → New Form, and Send Form
  { hosts: EXCEL_WEB, path: EXCEL_PATH, name: 'new form', roles: MENU_ROLES, within: ['forms'], label: 'Create a form', kind: 'access' },
  { hosts: EXCEL_WEB, path: EXCEL_PATH, name: 'send form', roles: MENU_ROLES, within: ['forms'], label: 'Send', kind: 'send' },
  // Forms' results: Open results in Excel, and the Continue of its dialog, which makes the workbook in his library
  { hosts: FORMS_HOSTS, path: /^\//, name: 'open results in excel', roles: MENU_ROLES, label: 'Open results in Excel', kind: 'access' },
  { hosts: FORMS_HOSTS, path: /^\//, name: 'continue', roles: ['button', 'link'], dialog: /\bexcel\b|\bworkbook\b|open results/i, label: 'Open results in Excel', kind: 'access' }
]

export interface ScreenElement {
  index: number
  role: string
  name?: string
  value?: string
  states: readonly string[]
  /** the actions the element lists beyond its role's own (`press`, `confirm`, …) */
  actions: readonly string[]
  parent: number | null
  /** in the call's coordinate space; present only when the screen was read with frames */
  frame?: { x: number; y: number; w: number; h: number }
}

/** A window as the host read it: its elements by index, with who sits in whom. */
export interface Screen {
  app: { bundleId: string | null; name: string }
  focused: number | null
  elements: ReadonlyMap<number, ScreenElement>
  /** the window's title as the host last read it, where it knows one: it tells the Run box from Explorer */
  title?: string | null
  /** the rows out of view the read counted, by the element its line sits under (`… 9 more below, 2 above`) */
  more?: ReadonlyMap<number, { above: number; below: number }>
  /** the read was cut to its budget, or is the thread's book: what it left out, and where, it cannot say */
  cut?: boolean
}

/** What the host read as outward: which step, and what it would carry out. */
export interface OutwardRead {
  /** the step, 0-based */
  step: number
  why: 'control' | 'position' | 'menu' | 'key' | 'chord' | 'typed' | 'console' | 'coauthor'
  /** the act's own word, as the button says it: "Send" */
  label: string
  /** what the step lands on, for the card: `button "Send"`, `Return in text area "Message"` */
  on: string
  /** no grant may be made from it: commands run as written and co-authors see edits live */
  grantable?: false
  /** the confirm kind a page's own outward control carries (`PAGE_OUTWARD`): `send` or `access` */
  kind?: PageOutwardKind
  /** a co-author's edit read ahead of a step of the same call that presses, picks or keys an outward control: the call sends or deletes too */
  outward?: true
}

/**
 * Windows' command lines, by the exe the service names an app by (§29.2): a
 * console or a terminal (cmd and PowerShell open inside Windows Terminal on
 * Windows 11, with OpenConsole behind it), a shell, and the script hosts.
 * Any act that writes or clicks in one runs as a command whatever it says (a
 * click in a classic console pastes the clipboard), so it is held, and no
 * grant is made from it.
 */
export const CONSOLE_EXES: readonly string[] = [
  'windowsterminal.exe',
  'openconsole.exe',
  'conhost.exe',
  'cmd.exe',
  'powershell.exe',
  'pwsh.exe',
  'powershell_ise.exe',
  'wsl.exe',
  'bash.exe'
]

/** The apps whose boxes run what is typed into them: a call in one is judged on a fresh read, so its title is the window's now. */
export const RUN_BOX_EXES: readonly string[] = ['explorer.exe', 'taskmgr.exe']

/** Windows' boxes that run what is typed into them, by their app and their window's title (an English image). */
const RUN_BOXES: readonly { exe: string; title: RegExp }[] = [
  { exe: 'explorer.exe', title: /^run$/i },
  { exe: 'taskmgr.exe', title: /^create new task$/i }
]

/** The steps that do nothing to a window: a look, a wait, a move or a scroll. Any other step writes or clicks. */
const LEAVES_IT: readonly string[] = ['screenshot', 'zoom', 'cursor_position', 'wait', 'mouse_move', 'scroll']

/**
 * A step that writes or clicks in a command line (`CONSOLE_EXES`), the Run
 * box or Task Manager's "Create new task", read as outward whatever it says;
 * null for any other window. It is never grantable.
 */
export function consoleRead(steps: readonly ComputerAction[], screen: Screen | null): OutwardRead | null {
  const exe = screen?.app.bundleId?.toLowerCase() ?? null
  if (!exe) return null
  const title = screen?.title?.trim() ?? ''
  const console = CONSOLE_EXES.includes(exe)
  const box = !console && RUN_BOXES.some((b) => b.exe === exe && b.title.test(title))
  if (!console && !box) return null
  const step = steps.findIndex((a) => !LEAVES_IT.includes(a.action))
  if (step < 0) return null
  const a = steps[step]!
  const typed = a.action === 'type' || a.action === 'paste' || a.action === 'set_value' ? (a.text ?? '') : a.action === 'key' || a.action === 'hold_key' ? (a.text ?? '') : null
  const where = box ? `the ${title || 'Run'} box` : screen!.app.name
  return { step, why: 'console', label: 'Run', on: typed !== null && typed !== '' ? `${a.action === 'key' || a.action === 'hold_key' ? 'keys' : 'text'} "${typed}" in ${where}` : `${a.action.replace(/_/g, ' ')} in ${where}`, grantable: false }
}

const TEXT_ROLES = ['input', 'text area', 'combo box', 'search', 'password', 'date']
/** Roles a click or a key press carries out by themselves. */
const CONTROL_ROLES = ['button', 'link', 'menu item', 'menu button']
/** What the focus sits on when a page or a list has it, and no single control does. */
const CONTAINER_ROLES = ['group', 'web area', 'row', 'cell', 'list', 'table', 'outline', 'scroll area', 'window', 'sheet', 'dialog']
/**
 * How many words a control's name may run on past the verb, by role. A
 * button says what it does ("Send message to Dana Lee and 3 others"); a
 * link or an icon says it briefly ("Pay now"); a row, a cell or a line of
 * text is content (a mail whose subject begins "Order confirmation…"), so
 * only the bare verb counts there (a page's own "Send" drawn as plain text).
 */
const EXTRA_WORDS: Readonly<Record<string, number>> = { button: 12, 'menu item': 12, 'menu button': 12, link: 2, image: 2, tab: 1 }
const NAMED_EXTRA = 12
/** What a field sits in, for "its surroundings hold a Send". */
const NEAR_ROLES = ['group', 'sheet', 'dialog', 'toolbar', 'row', 'cell', 'list', 'table', 'outline', 'tabs', 'tab', 'split', 'scroll area', 'popover']
const WIDE_ROLES = ['window', 'web area']
/** The most elements a container may hold to count as a field's near surroundings. */
const NEAR_MAX = 60
/** In a whole window or page, only the names Return plainly carries out from a field. */
const WIDE_VERBS: readonly string[] = RETURN_VERBS.filter((v) => !['comment', 'confirm', 'book', 'sign'].includes(v))
/** A sheet or a dialog whose own default is one of these takes Return itself: Save, OK, Open and the like send nothing. */
const SAFE_DEFAULTS = ['save', 'ok', 'done', 'open', 'choose', 'create', 'rename', 'go', 'next', 'continue', 'add', 'apply', 'close', 'search', 'find', 'replace', 'print', 'export', 'move', 'copy', 'select', 'insert']

const norm = (name: string): string =>
  name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[…]|\.{3}/g, '')
    .replace(/[^\p{L}\p{N}$€£ ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** A control that takes a file and sends it in one press: "Upload and post", "Attach & send". */
const FILE_AND_SEND = /^(?:upload|attach|choose|select|add|drop)\b.* (?:and|then) (send|post|publish|share|submit|reply|tweet)\b/

/** The outward verb a control's name carries, or null: "Send", "send now", "Reply to all", "Pay $12.00", "Upload and post". */
export function outwardVerb(name: string | undefined | null, verbs: readonly string[] = OUTWARD_VERBS, extraWords = NAMED_EXTRA): string | null {
  if (!name) return null
  const n = norm(name)
  if (!n || NOT_OUTWARD.some((re) => re.test(n))) return null
  let best: string | null = null
  for (const verb of verbs) {
    if (n !== verb && !n.startsWith(`${verb} `)) continue
    const more = n === verb ? 0 : n.slice(verb.length + 1).split(' ').length
    if (more <= extraWords && (!best || verb.length > best.length)) best = verb
  }
  if (best) return best
  const joined = FILE_AND_SEND.exec(norm(name.replace(/[&+]/g, ' and ')))?.[1]
  return joined && verbs.includes(joined) && n.split(' ').length <= extraWords + 4 ? joined : null
}

const cap = (word: string): string => word[0]!.toUpperCase() + word.slice(1)
const say = (e: ScreenElement): string => (e.name !== undefined ? `${e.role} ${JSON.stringify(e.name)}` : e.role)

/** A screen from an observation's text (§4.1): a full read, with frames when it was asked for them. Null when the text is off the grammar. */
export function screenOfObservation(text: string, app: Screen['app']): Screen | null {
  let parsed: ReturnType<typeof parseObservation>
  try {
    parsed = parseObservation(text.replace(/\n+$/, ''))
  } catch {
    return null
  }
  const elements = new Map<number, ScreenElement>()
  const stack: (number | null)[] = []
  const more = new Map<number, { above: number; below: number }>()
  for (const l of parsed.lines) {
    if (l.type === 'more') {
      const box = stack[l.depth - 1]
      if (box != null) more.set(box, { above: l.above ?? 0, below: l.below ?? 0 })
      continue
    }
    if (l.type === 'menuBar') {
      const parent = l.depth <= 0 ? null : (stack[l.depth - 1] ?? null)
      elements.set(l.index, { index: l.index, role: 'menu', name: l.title, states: [], actions: [], parent })
      for (const item of l.items) elements.set(item.index, { index: item.index, role: 'menu item', name: item.name, states: item.disabled ? ['disabled'] : [], actions: [], parent: l.index })
      stack[l.depth] = l.index
      stack.length = l.depth + 1
      continue
    }
    if (l.type !== 'element' && l.type !== 'range') continue
    const parent = l.depth <= 0 ? null : (stack[l.depth - 1] ?? null)
    if (l.type === 'element') {
      elements.set(l.index, {
        index: l.index,
        role: l.role,
        ...(l.name !== undefined ? { name: l.name } : {}),
        ...(l.value !== undefined ? { value: l.value } : {}),
        states: l.states,
        actions: l.actions,
        parent,
        ...(l.frame ? { frame: l.frame } : {})
      })
      stack[l.depth] = l.index
    } else {
      for (let i = l.first; i <= l.last; i++) elements.set(i, { index: i, role: l.role, states: [], actions: [], parent })
      stack[l.depth] = null
    }
    stack.length = l.depth + 1
  }
  const cut = parsed.lines.some((l) => l.type === 'truncated')
  return { app, focused: parsed.header.focused ?? null, elements, title: parsed.header.window, ...(more.size ? { more } : {}), ...(cut ? { cut } : {}) }
}

/** What the thread's own book of elements answers (computer/elements.ts): each element's line and its ancestors. */
export interface BookLike {
  size: number
  focused: number | null
  brief(index: number): { index: number; line: string } | null
  path(index: number): { index: number; line: string }[]
}

/** A screen from the thread's book: each line read by the observation's own grammar, so a role of two words, a value and a state are what they are. No frames. */
export function screenOfBook(book: BookLike, app: Screen['app']): Screen {
  const elements = new Map<number, ScreenElement>()
  // Indices are never reused and never dense: walk until every entry the book holds was found.
  for (let i = 1, found = 0; found < book.size && i < 200_000; i++) {
    const brief = book.brief(i)
    if (!brief) continue
    found++
    const parent = book.path(i)[0]?.index ?? null
    let line: ReturnType<typeof parseObservation>['lines'][number] | undefined
    try {
      line = parseObservation(`app "" · window "" · 1×1\n[${i}] ${brief.line}`).lines[0]
    } catch {
      // a line off the grammar keeps the words before its first quote as its role
    }
    if (line?.type === 'element')
      elements.set(i, { index: i, role: line.role, ...(line.name !== undefined ? { name: line.name } : {}), ...(line.value !== undefined ? { value: line.value } : {}), states: line.states, actions: line.actions, parent })
    else elements.set(i, { index: i, role: brief.line.split(' "')[0]!.split(' = ')[0]!.trim(), states: [], actions: [], parent })
  }
  return { app, focused: book.focused, elements, cut: true }
}

function ancestors(screen: Screen, index: number): ScreenElement[] {
  const out: ScreenElement[] = []
  const seen = new Set<number>([index])
  for (let at = screen.elements.get(index)?.parent ?? null; at !== null && !seen.has(at); at = screen.elements.get(at)?.parent ?? null) {
    const e = screen.elements.get(at)
    if (!e) break
    seen.add(at)
    out.push(e)
  }
  return out
}

/** Each screen's elements by their parent, kept while it is: a long list asks once a row. */
const KIDS = new WeakMap<Screen, Map<number, ScreenElement[]>>()
function kidsOf(screen: Screen): Map<number, ScreenElement[]> {
  let kids = KIDS.get(screen)
  if (kids) return kids
  KIDS.set(screen, (kids = new Map()))
  for (const e of screen.elements.values()) if (e.parent !== null) kids.get(e.parent)?.push(e) ?? kids.set(e.parent, [e])
  return kids
}

function under(screen: Screen, root: number): ScreenElement[] {
  const kids = kidsOf(screen)
  const out: ScreenElement[] = []
  const walk = (at: number, depth: number): void => {
    if (depth > 64) return
    for (const kid of kids.get(at) ?? []) {
      out.push(kid)
      walk(kid.index, depth + 1)
    }
  }
  walk(root, 0)
  return out
}

/** Whether a press on the element carries something out: a control by its role, or anything that lists `press`. */
const pressable = (e: ScreenElement): boolean => CONTROL_ROLES.includes(e.role) || e.actions.includes('press') || e.actions.includes('pick') || e.actions.includes('open')

/**
 * The verb an element carries, by how much its role may say. A line of
 * text prints its string as its value, so that is its name. A control with
 * no name of its own (a page's clickable box) is named by the few words and
 * icons inside it.
 */
function verbOf(screen: Screen, e: ScreenElement, verbs: readonly string[] = OUTWARD_VERBS): string | null {
  const extra = EXTRA_WORDS[e.role] ?? (pressable(e) ? 2 : 0)
  const own = outwardVerb(e.role === 'text' ? (e.name ?? e.value) : e.name, verbs, extra)
  if (own || e.name !== undefined || !pressable(e)) return own
  // The words and icons inside name the box only when they are few: a row of a list (a sender, a subject, a date) is
  // content, and opening a mail whose subject begins "Pay your invoice" pays nothing.
  const labels = under(screen, e.index)
    .filter((x) => ['text', 'image', 'heading'].includes(x.role))
    .map((x) => x.name ?? (x.role === 'image' ? undefined : x.value))
    .filter((label): label is string => !!label?.trim())
  if (!labels.length || labels.length > 3 || labels.join(' ').trim().split(/\s+/).length > 4) return null
  for (const label of labels) {
    const verb = outwardVerb(label, verbs, 2)
    if (verb) return verb
  }
  return null
}

/**
 * A cookie banner's own button answers a site, not a person: the one
 * outward-looking name the hold lets through, and only when the button
 * itself says cookies ("Accept all cookies", "Reject cookies"). Words
 * beside a button are the page's to write, so they unlock nothing: a plain
 * "Accept" on a banner is held and costs a press.
 */
const cookieName = (name: string | undefined, verb: string): boolean => ['accept', 'decline', 'reject'].includes(verb) && /\bcookies?\b/i.test(name ?? '')
const cookieButton = (e: ScreenElement, verb: string): boolean => cookieName(e.name, verb)

/** Windows' own navigation buttons name their key: "Forward to Documents (Alt + Right Arrow)". */
const WINDOWS_NAV = /\s*\(alt\s*\+\s*(left|right) arrow\)\s*$/
/** A Back beside it: the browser's "Back", Windows' "Back to Desktop (Alt + Left Arrow)". */
const BACK_NAME = /^(back|go back)( to .*)?$/

/**
 * The browser's own Forward goes through pages: outside any page, beside its Back. A page's Forward is the page's.
 * A Windows dialog's or Explorer's Forward to a folder is navigation too, by its key in its name.
 */
function navForward(screen: Screen, e: ScreenElement, verb: string): boolean {
  if (verb !== 'forward') return false
  if (ancestors(screen, e.index).some((a) => a.role === 'web area')) return false
  if (WINDOWS_NAV.test((e.name ?? '').toLowerCase())) return true
  return [...screen.elements.values()].some((x) => x.index !== e.index && x.parent === e.parent && BACK_NAME.test(norm((x.name ?? '').toLowerCase().replace(WINDOWS_NAV, ''))))
}

/** `live`: a control the read shows disabled counts too. A composer's Send is disabled until its box holds text, and the read is taken before the call's own typing. */
const sends = (screen: Screen, e: ScreenElement, verbs: readonly string[] = OUTWARD_VERBS, live = false): string | null => {
  if (e.states.includes('disabled') && !live) return null
  const verb = verbOf(screen, e, verbs)
  return verb && !cookieButton(e, verb) && !navForward(screen, e, verb) ? verb : null
}

/** The outward control a click on `index` carries out: the element itself, or the control it sits in. A page's own (`PAGE_OUTWARD`) says its label and kind. */
function outwardControl(screen: Screen, index: number, verbs: readonly string[] = OUTWARD_VERBS): { element: ScreenElement; label: string; kind?: PageOutwardKind } | null {
  const self = screen.elements.get(index)
  if (!self) return null
  // A field's name is its label ("Send to:"), not what a click on it does.
  const chain = [...(TEXT_ROLES.includes(self.role) ? [] : [self]), ...ancestors(screen, index).filter(pressable)]
  const page = pageAddress(screen)
  for (const e of chain) {
    const own = page ? pageControl(screen, e, page) : null
    if (own) return { element: e, label: own.label, kind: own.kind }
    // A control the read shows disabled is held all the same: the call's own typing may have enabled it since.
    const verb = sends(screen, e, verbs, true)
    if (verb) return { element: e, label: cap(verb) }
  }
  return null
}

/** A browser window's page address as its address bar reads it now; null outside a browser or with no address read. */
function pageAddress(screen: Screen): URL | null {
  if (!isBrowser(screen.app)) return null
  const value = addressField(screen)?.value?.trim().split(/\s/)[0]
  if (!value) return null
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`)
    return url.hostname.includes('.') ? url : null
  } catch {
    return null
  }
}

/** A host fits a listed one and its subdomains; `*.x` fits x's subdomains alone. */
const onHost = (host: string, list: readonly string[]): boolean => list.some((h) => (h.startsWith('*.') ? host.endsWith(h.slice(1)) : host === h || host.endsWith(`.${h}`)))
/** A page control's kind, spread into a read. */
const kindOf = (hit: { kind?: PageOutwardKind }): { kind?: PageOutwardKind } => (hit.kind ? { kind: hit.kind } : {})

/** The `PAGE_OUTWARD` entry a control is, on the page at `url`, or null. */
function pageControl(screen: Screen, e: ScreenElement, url: URL): PageOutward | null {
  const name = norm(ownName(e) ?? labelsOf(screen, e) ?? '')
  if (!name) return null
  const host = url.hostname.toLowerCase()
  const where = decodeURIComponent(url.pathname) + url.search
  for (const entry of PAGE_OUTWARD) {
    if (entry.name !== name || !entry.roles.includes(e.role) || !onHost(host, entry.hosts) || !entry.path.test(where)) continue
    if (entry.within && !withinOne(screen, e, entry.within)) continue
    if (entry.dialog && !inDialog(screen, e, entry.dialog)) continue
    return entry
  }
  return null
}

/** Whether a control sits in a menu or control by one of these names, or one by such a name is expanded on the screen: a page's menu is often drawn apart from its button. */
function withinOne(screen: Screen, e: ScreenElement, names: readonly string[]): boolean {
  if (ancestors(screen, e.index).some((a) => names.includes(norm(a.name ?? '')))) return true
  return [...screen.elements.values()].some((x) => x.index !== e.index && x.states.includes('expanded') && names.includes(norm(x.name ?? '')))
}

/** Whether a control sits in a dialog or sheet whose name, or the words inside it, match. */
function inDialog(screen: Screen, e: ScreenElement, words: RegExp): boolean {
  return ancestors(screen, e.index).some(
    (a) => ['dialog', 'sheet', 'alert', 'alert dialog'].includes(a.role) && (words.test(a.name ?? '') || under(screen, a.index).some((x) => ['text', 'heading'].includes(x.role) && words.test(x.name ?? x.value ?? '')))
  )
}

/** The few words and icons inside a control with no name of its own: what names it, as `verbOf` reads it. */
function labelsOf(screen: Screen, e: ScreenElement): string | null {
  if (e.name !== undefined || !pressable(e)) return null
  const labels = under(screen, e.index)
    .filter((x) => ['text', 'image', 'heading'].includes(x.role))
    .map((x) => x.name ?? (x.role === 'image' ? undefined : x.value))
    .filter((label): label is string => !!label?.trim())
  return labels.length && labels.length <= 3 ? labels.join(' ') : null
}

/**
 * The Forms host a browser window shows, read from its address bar, or null: in a Work thread a Mac's or a PC's
 * computer step on such a page is refused (computer/run.ts), since only the msform tools reach Forms.
 */
export function formsPageHost(screen: Screen | null): string | null {
  const url = screen ? pageAddress(screen) : null
  return url && isFormsHost(url.hostname) ? url.hostname.toLowerCase() : null
}

/** A web page that shows another machine (the hold's tenth review): a Work thread neither opens one nor acts on it. */
const MIRROR_HOSTS: readonly string[] = ['remotedesktop.google.com']
const mirrorHost = (url: URL): boolean => MIRROR_HOSTS.includes(url.hostname.toLowerCase().replace(/\.$/, ''))
export const isMirrorUrl = (url: string): boolean => URL.canParse(url) && mirrorHost(new URL(url))
export function mirrorPage(screen: Screen | null): boolean {
  const url = screen ? pageAddress(screen) : null
  return !!url && mirrorHost(url)
}

/** Whether an app is a browser, or a page installed as an app of its own: its page's host decides what a step does. */
export const isBrowserApp = (app: Screen['app']): boolean => isBrowser(app)

/** The deepest element whose frame holds a point: what a click by position lands on. */
export function elementAt(screen: Screen, point: readonly number[]): number | null {
  const [x, y] = point as [number, number]
  let best: ScreenElement | null = null
  for (const e of screen.elements.values()) {
    const f = e.frame
    if (!f || f.w <= 0 || f.h <= 0 || x < f.x || y < f.y || x >= f.x + f.w || y >= f.y + f.h) continue
    if (!best || f.w * f.h <= best.frame!.w * best.frame!.h) best = e
  }
  return best?.index ?? null
}

/** A name as the service matches it (NamedTarget.swift): trimmed, three dots read as an ellipsis; `nameKey` case-blind. */
const nameExact = (name: string): string => name.trim().replace(/\.\.\./g, '…')
const nameKey = (name: string): string => nameExact(name).toLowerCase()
/** A line of text is named by its string. */
const ownName = (e: ScreenElement): string | undefined => (e.role === 'text' ? (e.name ?? e.value) : e.name)

/** Every element a step's `named` may resolve to when it runs, in reading order. */
function namedElements(screen: Screen, name: string): number[] {
  const want = nameKey(name)
  if (!want) return []
  return [...screen.elements.values()]
    .filter((e) => {
      const own = ownName(e)
      return own !== undefined && nameKey(own) === want
    })
    .map((e) => e.index)
    .sort((a, b) => a - b)
}

/** The one element a name finds as the service picks it: an exact name before a case-blind one, among several the one that acts by itself; null for none, or still several. */
function namedTarget(screen: Screen, name: string): number | null {
  const hits = namedElements(screen, name)
  const exact = hits.filter((i) => nameExact(ownName(screen.elements.get(i)!)!) === nameExact(name))
  const pool = exact.length ? exact : hits
  const acting = pool.filter((i) => pressable(screen.elements.get(i)!))
  const one = acting.length ? acting : pool
  return one.length === 1 ? one[0]! : null
}

/** The one element a pointer is on: the element it was put on, what lies under its point, or the one control its name finds; null when nobody can tell. */
function pointedAt(screen: Screen, p: PointerAt): number | null {
  if (!p) return null
  if ('element' in p) return screen.elements.has(p.element) ? p.element : null
  if ('coordinate' in p) return elementAt(screen, p.coordinate)
  return namedTarget(screen, p.named)
}

const hostOf = (url: string): string | null => {
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase()
  } catch {
    return null
  }
}

const inPage = (screen: Screen, index: number): boolean => ancestors(screen, index).some((a) => a.role === 'web area')

/** The browser's own address field: named as one, else the one field outside every page whose value is an address. */
function addressField(screen: Screen): ScreenElement | null {
  const fields = [...screen.elements.values()].filter((e) => ['input', 'combo box', 'search'].includes(e.role) && !inPage(screen, e.index))
  return fields.find((e) => /address|url|location|search or enter|search or type/i.test(e.name ?? '')) ?? fields.find((e) => !!e.value && /^[\w.-]+\.[a-z]{2,}(\/|$|:)|^https?:\/\//i.test(e.value.trim())) ?? null
}

/** The page's host in a browser window, read from its address bar. */
function pageHost(screen: Screen): string | null {
  const value = addressField(screen)?.value?.trim().split(/\s/)[0]
  const host = value ? hostOf(value) : null
  return host && host.includes('.') ? host : null
}

/** A chat that lives on a mail host, by where its page is: Google Chat inside Gmail. */
function chatPath(screen: Screen): boolean {
  const value = addressField(screen)?.value?.trim().split(/\s/)[0] ?? ''
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`)
    return (url.hostname === 'mail.google.com' && /^\/(chat|mail\/u\/\d+\/#chat)/.test(url.pathname + url.hash)) || (/^outlook\./.test(url.hostname) && /\/teams(\/|$)/.test(url.pathname))
  } catch {
    return false
  }
}

const isWebApp = (app: Screen['app']): boolean => !!app.bundleId && WEB_APP_BUNDLE.test(app.bundleId)
const isChatApp = (app: Screen['app']): boolean => (app.bundleId ? CHAT_APP_BUNDLES.some((b) => b.toLowerCase() === app.bundleId!.toLowerCase()) : false) || CHAT_APP_NAMES.includes(app.name.trim().toLowerCase())
const isBrowser = (app: Screen['app']): boolean => !!app.bundleId && (BROWSER_BUNDLES.some((b) => b.toLowerCase() === app.bundleId!.toLowerCase()) || isWebApp(app))
const isMailApp = (app: Screen['app']): boolean => MAIL_APP.test(app.bundleId ?? '') || MAIL_APP.test(app.name)

const hostIn = (host: string | null, list: readonly string[]): boolean => !!host && list.some((h) => host === h || host.endsWith(`.${h}`))

/** A key that can write, erase, format or undo: copy, find and navigation keys do none of these. */
function editsDocument(a: ComputerAction): boolean {
  if (a.action === 'type' || a.action === 'paste' || a.action === 'set_value') return true
  if (a.action !== 'key' && a.action !== 'hold_key') return false
  try {
    const { key, modifiers } = parseKeyCombo(a.text ?? '')
    if (['Return', 'BackSpace', 'Delete'].includes(key)) return true
    if (modifiers.includes('super') || modifiers.includes('ctrl')) return /^[vxzydbiu]$/i.test(key)
    if (key === 'Tab') return !modifiers.includes('alt')
    return /^[^\p{C}]$/u.test(key) || ['space', 'minus', 'plus', 'equal', 'comma', 'period', 'slash', 'backslash', 'semicolon', 'apostrophe', 'grave', 'bracketleft', 'bracketright'].includes(key)
  } catch {
    return false
  }
}

/** A menu item or button that writes in the document: Edit's Paste, Cut, Undo, Redo, Delete and Clear, and Replace. */
const EDIT_CONTROL = /^(paste|cut|undo|redo|delete|clear|replace)\b/i
const PRESSES = ['left_click', 'double_click', 'triple_click', 'perform']

/** A step that picks such an item: by its menu path, its name, or its element on the screen read. */
function picksEdit(a: ComputerAction, screen: Screen): boolean {
  if (!PRESSES.includes(a.action)) return false
  if (a.menu !== undefined) return EDIT_CONTROL.test(menuPathSegments(a.menu).at(-1)?.trim() ?? '')
  if (a.named !== undefined) return EDIT_CONTROL.test(a.named.trim())
  const e = a.element !== undefined ? screen.elements.get(a.element) : undefined
  return !!e && ['menu item', 'button'].includes(e.role) && EDIT_CONTROL.test((e.name ?? '').trim())
}

/** The first edit in a window whose changes can reach co-authors before a Save. */
export function coauthorRead(steps: readonly ComputerAction[], screen: Screen | null): OutwardRead | null {
  if (!screen) return null
  const id = screen.app.bundleId?.toLowerCase() ?? ''
  const host = isBrowser(screen.app) ? pageHost(screen) : null
  const desktop = COAUTHOR_APP_BUNDLES.some((b) => b.toLowerCase() === id) || COAUTHOR_EXES.includes(id)
  // Outlook and Teams on the web share these domains: a draft there is his own until a send, which the rest of this file holds.
  const editor = !!host && !hostIn(host, MAIL_HOSTS) && !hostIn(host, CHAT_HOSTS) && COAUTHOR_HOSTS.some((h) => (h.startsWith('*.') ? host.endsWith(h.slice(1)) : host === h))
  if (!desktop && !editor) return null
  const step = steps.findIndex((a) => editsDocument(a) || picksEdit(a, screen))
  if (step < 0) return null
  const a = steps[step]!
  const where = desktop ? screen.app.name : host
  if (picksEdit(a, screen)) {
    const name = a.menu !== undefined ? menuPathSegments(a.menu).join(' > ') : (a.named ?? screen.elements.get(a.element!)?.name ?? '')
    return { step, why: 'coauthor', label: 'Edit', on: `${JSON.stringify(name)} in ${where}`, grantable: false }
  }
  const kind = a.action === 'key' || a.action === 'hold_key' ? 'keys' : 'text'
  const text = (a.action === 'set_value' ? a.value : a.text) ?? ''
  return { step, why: 'coauthor', label: 'Edit', on: `${kind} ${JSON.stringify(text)} in ${desktop ? screen.app.name : host}`, grantable: false }
}

/** A mail app or a mail page: a message is written over many lines there, and only the chords send it. */
function mailPlace(screen: Screen): boolean {
  if (isMailApp(screen.app)) return true
  return isBrowser(screen.app) && hostIn(pageHost(screen), MAIL_HOSTS) && !chatPath(screen)
}

/** Whether a message is sent from this window: a chat or mail app, or a browser on a chat or mail page. */
function chatPlace(screen: Screen): boolean {
  if (isChatApp(screen.app) || isMailApp(screen.app)) return true
  return isBrowser(screen.app) && hostIn(pageHost(screen), CHAT_HOSTS)
}

/**
 * What giving a file to a window sends out, or null when it only uploads. An upload is not held (his word of
 * 2026-12-22: only what is sent or said as him needs his press), so this is the one place that says when one is a send:
 * the control that takes the file is named for a send ("Send file", "Upload and post"), or the window is a chat's, where
 * a chosen or dropped file may go out as it lands. A mail's attachment waits in its draft, whose Send is held. The box's
 * browser, the browser pane and the computer tools all read it here (docs/agents/work-outbox.md "An upload").
 */
export function uploadSends(screen: Screen, at: number | null = null): OutwardRead | null {
  const read = at === null ? null : readOutward([{ action: 'left_click', element: at }], screen)
  if (read) return { ...read, grantable: false }
  if (!chatPlace(screen) || mailPlace(screen)) return null
  return { step: 0, why: 'control', label: 'Send', on: `a file in ${pageHost(screen) ?? screen.app.name}`, grantable: false }
}

/** The browser's own field, never a page's: the address field itself, one beside it, or one outside the page of a window whose page was read apart. */
function browserOwnField(screen: Screen, field: ScreenElement): boolean {
  if (!isBrowser(screen.app) || isWebApp(screen.app)) return false
  const address = addressField(screen)
  if (address && (address.index === field.index || (address.parent !== null && address.parent === field.parent))) return true
  return !inPage(screen, field.index) && [...screen.elements.values()].some((e) => e.role === 'web area')
}

/** A control named for an outward act anywhere in the window: what a key may press when nobody knows where the focus is. */
function anyOutward(screen: Screen, live = false): { label: string; on: string } | null {
  for (const e of screen.elements.values()) {
    if (!['button', 'link', 'menu button'].includes(e.role)) continue
    const verb = sends(screen, e, OUTWARD_VERBS, live)
    if (verb) return { label: cap(verb), on: `the focus in ${screen.app.name}, which holds ${say(e)}` }
  }
  return null
}

/** How a Return reaches the screen: with Command or Control held; after the call itself typed (a disabled Send may be live by then); as a line break inside typed text. */
interface ReturnHow {
  chord?: boolean
  typed?: boolean
  text?: boolean
}

/** An open sheet or dialog takes Return for its own default, wherever the focus is said to be: the outward control it may press, or null. */
function sheetDefault(screen: Screen, within: number | null, live: boolean): { label: string; on: string } | null {
  for (const box of screen.elements.values()) {
    if (box.role !== 'sheet' && box.role !== 'dialog') continue
    if (within !== null && box.index !== within && !ancestors(screen, box.index).some((a) => a.index === within)) continue
    const controls = under(screen, box.index).filter((e) => ['button', 'link', 'menu button'].includes(e.role))
    const safe = controls.some((e) => SAFE_DEFAULTS.includes(norm(e.name ?? '')))
    for (const e of controls) {
      const verb = sends(screen, e, safe ? RETURN_VERBS : OUTWARD_VERBS, live)
      if (verb) return { label: cap(verb), on: `${say(box)}, which holds ${say(e)}` }
    }
  }
  return null
}

/**
 * What Return, a typed line break or `confirm` carries out with the focus
 * on `at` (null: nobody knows where the focus is).
 */
function returnSends(screen: Screen, at: number | null, how: ReturnHow = {}): { label: string; on: string; kind?: PageOutwardKind } | null {
  const { chord = false, typed = false } = how
  const field = at !== null ? (screen.elements.get(at) ?? null) : null
  const mail = mailPlace(screen)
  if (!field) {
    // In a mail a plain Return is a new line wherever the focus is, and letters typed with a line break go into a field,
    // never onto a button; a bare Return there may still press whatever the focus is on.
    if (mail && !chord) return how.text ? null : anyOutward(screen, typed)
    return chatPlace(screen) ? { label: 'Send', on: `the focus in ${screen.app.name}` } : anyOutward(screen, typed)
  }
  const text = TEXT_ROLES.includes(field.role)
  if (!text) {
    // The focus on a control: Return and Space press it, and nothing beside it.
    const hit = outwardControl(screen, field.index)
    if (hit) return { label: hit.label, on: say(hit.element), ...kindOf(hit) }
    if (!CONTAINER_ROLES.includes(field.role)) return null
    // The focus on the window, a page or a sheet itself: an open sheet or dialog takes Return for its default.
    const open = sheetDefault(screen, ['window', 'web area'].includes(field.role) ? null : field.index, typed)
    if (open) return open
  }
  // The browser's own fields (the address bar, find in page) send nothing of a page's; a search field searches.
  if (text && (browserOwnField(screen, field) || field.role === 'search')) return null
  // A mail is written over many lines: only Command or Control with Return sends it.
  if (mail) return chord ? { label: 'Send', on: say(field) } : null
  // A chat app's or page's message box: Return sends.
  if (chatPlace(screen)) return { label: 'Send', on: say(field) }
  // With the page or the window itself in focus, Return presses nothing more.
  if (field.role === 'web area' || field.role === 'window') return null
  // Outside a chat, Return in a multi-line box is a new line, unless Command or Control is held or the box is a
  // composer: its own surroundings hold a Send.
  const multiLine = field.role === 'text area' && !chord
  // Any app: the field's surroundings hold a control named for an outward act.
  for (const box of ancestors(screen, field.index)) {
    const near = NEAR_ROLES.includes(box.role)
    const inside = under(screen, box.index)
    // The screen reader drops unnamed groups, so a composer's box and its Send often sit straight in the page or the
    // window: the box's own parent counts as its surroundings when it holds little.
    const ownParent = box.index === field.parent && inside.length <= 12
    if (!near && !ownParent && !WIDE_ROLES.includes(box.role)) continue
    const controls = inside.filter((e) => ['button', 'link', 'menu button'].includes(e.role))
    const small = (near && inside.length <= NEAR_MAX) || ownParent
    const isDialog = box.role === 'sheet' || box.role === 'dialog'
    if (multiLine && (!small || isDialog)) {
      if (!near && !ownParent) break
      continue
    }
    // A sheet or a dialog takes Return for its own default: with none that plainly sends nothing, any outward name in it may be that default.
    const dialog = small && isDialog && !controls.some((e) => SAFE_DEFAULTS.includes(norm(e.name ?? '')))
    const verbs = multiLine ? COMPOSER_VERBS : dialog ? OUTWARD_VERBS : small ? RETURN_VERBS : WIDE_VERBS
    for (const e of controls) {
      const verb = sends(screen, e, verbs, typed)
      if (verb) return { label: cap(verb), on: `${say(field)}, beside ${say(e)}` }
    }
    if (!near && !ownParent) break
  }
  return null
}

/** ⇧⌘D sends in mail apps; Command or Control with Return is judged where it lands (`returnSends`, as a chord). */
const mailChord = (screen: Screen, modifiers: readonly Modifier[], key: string): boolean =>
  key.toLowerCase() === 'd' && modifiers.includes('super') && modifiers.includes('shift') && modifiers.length === 2 && isMailApp(screen.app)

const CLICKS = ['left_click', 'double_click', 'triple_click', 'left_mouse_down', 'left_mouse_up']
/** Steps that put the focus on the element they name. */
const FOCUSES = ['left_click', 'double_click', 'triple_click', 'type', 'paste', 'set_value', 'select_text', 'key', 'hold_key']

/** Where the pointer was left by an earlier call of the thread: a press with no target lands there. */
export type PointerAt = { element: number } | { coordinate: readonly number[] } | { named: string } | null

/**
 * The first step of a call the host reads as outward, or null. `screen` is
 * the host's read of the window the call acts in: the thread's own book of
 * the window, or a fresh read with frames when a step lands by position or
 * goes to the focus. Null means nothing could be read, and then only a
 * target the step names in words (`named`, `menu`) can be judged. `pointer`
 * is where an earlier call left the pointer.
 */
export function readOutward(steps: readonly ComputerAction[], screen: Screen | null, pointer: PointerAt = null): OutwardRead | null {
  // a command line runs whatever is written or clicked in it: held before anything else is read
  const console = consoleRead(steps, screen)
  if (console) return console
  // SharePoint and Excel for the web are co-authoring pages too: Return or Space on a page's own outward control
  // (`PAGE_OUTWARD`) is held with its kind, not as an edit
  const coauthor = coauthorRead(steps, screen)
  const read = scanOutward(steps, screen, pointer)
  // The edit names the call on its card; an outward step anywhere in the same call rides with it, so nothing that
  // frees an edit (shared/work/leaves.ts `computerActStays`) frees a Send or a Delete behind it.
  if (coauthor && !(read?.kind && read.step <= coauthor.step)) return read ? { ...coauthor, outward: true } : coauthor
  return read
}

/** `readOutward` past the command line and the co-author's edit: the first step that presses, picks or keys an outward control. */
function scanOutward(steps: readonly ComputerAction[], screen: Screen | null, pointer: PointerAt): OutwardRead | null {
  const at = (p: PointerAt): number | null => (!p || 'named' in p ? null : 'element' in p ? p.element : screen ? elementAt(screen, p.coordinate) : null)
  /** where the pointer is now, by element and by a name it was moved to: a button press with no target lands there */
  let pointerOn: number | null = at(pointer)
  let pointerName: string | null = pointer && 'named' in pointer ? pointer.named : null
  /** where the focus is as the call goes on; `undefined` once a step moved it somewhere nobody can tell */
  let focus: number | null | undefined = screen?.focused ?? null
  /**
   * Where a key, a typed text or a `confirm` goes: the element the step names; every element its name may find, as
   * the service resolves it when the step runs (a focusable Send included), or nobody knows where when it finds none;
   * else the focus, null when nobody knows it.
   */
  const keyTargets = (a: ComputerAction): (number | null)[] => {
    if (a.element !== undefined) return [a.element]
    if (a.named !== undefined) {
      const hits = screen ? namedElements(screen, a.named) : []
      return hits.length ? hits : [null]
    }
    return [focus === undefined ? null : focus]
  }
  /** an earlier step of this call put text somewhere: a Send the read shows disabled may be live by now */
  let typed = false
  for (const [step, a] of steps.entries()) {
    // A target by its name or by its menu path says what it is whatever the screen holds.
    if (a.menu !== undefined && (a.action === 'left_click' || a.action === 'perform')) {
      const parts = menuPathSegments(a.menu)
      // Edit, Format and their kind only change what is in front of the person: Edit > Delete removes a selection.
      const hit = LOCAL_MENUS.includes(norm(parts[0] ?? '')) ? undefined : parts.find((part) => outwardVerb(part))
      if (hit) return { step, why: 'menu', label: cap(outwardVerb(hit)!), on: `menu item ${JSON.stringify(hit)}` }
    }
    const acts = CLICKS.includes(a.action) || (a.action === 'perform' && a.name !== 'raise' && a.name !== 'show menu' && a.name !== 'scroll to visible')
    if (acts && a.named !== undefined && !(a.action === 'perform' && a.name === 'confirm')) {
      // A page's own outward control by its name (`PAGE_OUTWARD`): any element the name may find, read with its kind.
      const page = screen && a.element === undefined && a.coordinate === undefined ? namedElements(screen, a.named).map((i) => outwardControl(screen, i)).find((hit) => hit?.kind) : undefined
      if (page) return { step, why: 'control', label: page.label, on: say(page.element), ...kindOf(page) }
      const verb = outwardVerb(a.named)
      if (verb && !cookieName(a.named, verb)) return { step, why: 'control', label: cap(verb), on: JSON.stringify(a.named) }
    }
    const targetless = a.element === undefined && a.coordinate === undefined && a.named === undefined && a.menu === undefined
    if (CLICKS.includes(a.action) && targetless && pointerName) {
      const verb = outwardVerb(pointerName)
      if (verb) return { step, why: 'position', label: cap(verb), on: JSON.stringify(pointerName) }
    }
    // Every step that takes the pointer somewhere: a later press with no target lands there.
    if (a.action === 'mouse_move' || ((a.action === 'scroll' || a.action === 'right_click' || a.action === 'middle_click') && !targetless)) {
      pointerOn = a.element ?? (a.coordinate ? at({ coordinate: a.coordinate }) : null)
      pointerName = a.named ?? null
    }
    // A press and a release on the same control is a click, however it is spelled.
    if (screen && a.action === 'left_click_drag') {
      const from = a.start_element ?? (a.start_coordinate ? elementAt(screen, a.start_coordinate) : null)
      const to = a.element ?? (a.coordinate ? elementAt(screen, a.coordinate) : null)
      const a1 = from !== null ? outwardControl(screen, from) : null
      const a2 = to !== null ? outwardControl(screen, to) : null
      if (a1 && a2 && a1.element.index === a2.element.index) return { step, why: 'control', label: a2.label, on: say(a2.element), ...kindOf(a2) }
      pointerOn = to
      pointerName = null
    }
    if (screen && acts) {
      const byPoint = a.element === undefined && a.coordinate !== undefined
      const lands = a.element ?? (a.coordinate ? elementAt(screen, a.coordinate) : targetless ? pointerOn : null)
      // A name resolves when the step runs, to any element that bears it: an icon inside a Send ("paperplane") is held as
      // the Send is. So is a press where the pointer was put by such a name.
      const byName = a.element === undefined && a.coordinate === undefined ? (a.named ?? (targetless && pointerOn === null ? pointerName : null)) : null
      const candidates = lands !== null && lands !== undefined ? [lands] : byName !== null ? namedElements(screen, byName) : []
      let hit: ReturnType<typeof outwardControl> = null
      for (const i of candidates) if ((hit = outwardControl(screen, i))) break
      if (hit) return { step, why: byPoint || targetless ? 'position' : 'control', label: hit.label, on: say(hit.element), ...kindOf(hit) }
      // `confirm` on a field commits it as Return does.
      if (a.action === 'perform' && a.name === 'confirm') {
        for (const to of keyTargets(a)) {
          const sent = returnSends(screen, to, { typed })
          if (sent) return { step, why: 'key', ...sent }
        }
      }
      if (CLICKS.includes(a.action)) {
        pointerOn = lands ?? null
        if (!targetless) pointerName = a.named ?? null
      }
    }
    if (screen && (a.action === 'key' || a.action === 'hold_key')) {
      let combo: { modifiers: Modifier[]; key: string } | null = null
      try {
        combo = parseKeyCombo(a.text ?? '')
      } catch {
        // a combo that does not parse sends nothing the host can name
      }
      if (combo) {
        if (mailChord(screen, combo.modifiers, combo.key)) return { step, why: 'chord', label: 'Send', on: `${a.text} in ${screen.app.name}` }
        // The key goes to the element the step names (by its name, to any element that bears it), else to the focus.
        const chord = combo.modifiers.includes('super') || combo.modifiers.includes('ctrl')
        for (const to of keyTargets(a)) {
          const onText = to !== null && TEXT_ROLES.includes(screen.elements.get(to)?.role ?? '')
          // Shift or Option with Return is a new line in a message box, never a send.
          const newLine = !chord && combo.modifiers.length > 0 && onText
          if (combo.key === 'Return' && !newLine) {
            const sent = returnSends(screen, to, { chord, typed })
            if (sent) return { step, why: chord ? 'chord' : 'key', label: sent.label, on: `${chord ? a.text : 'Return'} in ${sent.on}`, ...kindOf(sent) }
          }
          if (combo.key === 'space' && combo.modifiers.length === 0 && !onText) {
            const sent = returnSends(screen, to, { typed })
            if (sent) return { step, why: 'key', label: sent.label, on: `Space in ${sent.on}`, ...kindOf(sent) }
          }
        }
      }
    }
    if (screen && a.action === 'type') {
      for (const to of keyTargets(a)) {
        const onText = to !== null && TEXT_ROLES.includes(screen.elements.get(to)?.role ?? '')
        // A typed line break is Return; a typed space presses a control the focus is known to be on.
        if (/[\r\n]/.test(a.text ?? '') || (/ /.test(a.text ?? '') && to !== null && !onText && !CONTAINER_ROLES.includes(screen.elements.get(to)?.role ?? ''))) {
          const sent = returnSends(screen, to, { typed: true, text: true })
          if (sent) return { step, why: 'typed', label: sent.label, on: `${/[\r\n]/.test(a.text ?? '') ? 'a line break' : 'a space'} typed in ${sent.on}`, ...kindOf(sent) }
        }
      }
    }
    if (a.action === 'type' || a.action === 'paste' || a.action === 'set_value') typed = true
    // Where the focus is after this step.
    if (FOCUSES.includes(a.action)) {
      if (a.element !== undefined) focus = a.element
      else if (a.named !== undefined) focus = (screen ? namedTarget(screen, a.named) : null) ?? undefined
      else if (a.menu !== undefined) focus = undefined
      else if (a.coordinate !== undefined && CLICKS.includes(a.action)) focus = (screen ? elementAt(screen, a.coordinate) : null) ?? undefined
    }
    if (a.action === 'key' || a.action === 'hold_key') {
      // Tab and any shortcut may move the focus anywhere.
      let moves = true
      try {
        const { modifiers, key } = parseKeyCombo(a.text ?? '')
        moves = key === 'Tab' || modifiers.some((m) => m !== 'shift') || /^(Up|Down|Left|Right|Home|End|Page_Up|Page_Down|Escape)$/i.test(key)
      } catch {
        // unknown: it may have moved
      }
      if (moves) focus = undefined
    }
  }
  return null
}

/** Steps that move nothing of the window's: an element they name need not be read again. */
const PASSIVE = ['mouse_move', 'scroll', 'zoom', 'screenshot', 'cursor_position', 'wait']

/**
 * Whether the host needs the window read afresh, with frames, to judge a
 * call: a step lands by position, acts on an element by its number or by a
 * name, clicks where the pointer was left, or sends a key, a typed line
 * break or a `confirm` to wherever the focus is now. A browser edit needs
 * the address bar as it is now. The thread's book says
 * what each number named, where the focus was and what bore a name at its
 * last read; a person or the app may have changed all three (a Next become a
 * Send under the same number), and the service acts on the window as it is.
 */
export function needsFreshRead(steps: readonly ComputerAction[], pointer: PointerAt = null, app?: Screen['app']): boolean {
  if (landsByPosition(steps, pointer)) return true
  if (app && isBrowser(app) && steps.some(editsDocument)) return true
  return steps.some((a, step) => {
    if (namedClick(a) || namedKeys(a)) return true
    // A click where the pointer was left lands on whatever lies under it now.
    if (targetlessClick(a)) return pointerAfter(steps.slice(0, step), pointer) !== null
    // An element by its number: the service keeps the number on the live element, whose name may have changed since
    // the book's read (a Next become a Send).
    if (a.element !== undefined || a.start_element !== undefined) return !PASSIVE.includes(a.action)
    if (a.action === 'perform') return a.name === 'confirm'
    if (a.action === 'type') return /[\r\n ]/.test(a.text ?? '')
    if (a.action !== 'key' && a.action !== 'hold_key') return false
    try {
      const { key, modifiers } = parseKeyCombo(a.text ?? '')
      return key === 'Return' || key === 'space' || (key.toLowerCase() === 'd' && modifiers.includes('super') && modifiers.includes('shift'))
    } catch {
      return false
    }
  })
}

/** Whether a call's steps land anywhere by position, so the host needs the window's frames to judge them. */
export function landsByPosition(steps: readonly ComputerAction[], pointer: PointerAt = null): boolean {
  let moved = pointer !== null && 'coordinate' in pointer
  for (const a of steps) {
    if (a.action === 'mouse_move' || a.action === 'left_click_drag') moved = a.element === undefined && a.coordinate !== undefined
    if (!CLICKS.includes(a.action)) continue
    if (a.coordinate !== undefined) return true
    if (a.element === undefined && a.named === undefined && a.menu === undefined && moved) return true
  }
  return false
}

/** Where a call leaves the pointer, for the thread's next call; `before` when no step moved it. */
export function pointerAfter(steps: readonly ComputerAction[], before: PointerAt = null): PointerAt {
  let at = before
  for (const a of steps) {
    if (!CLICKS.includes(a.action) && a.action !== 'mouse_move' && a.action !== 'left_click_drag' && a.action !== 'right_click' && a.action !== 'middle_click' && a.action !== 'scroll') continue
    if (a.element !== undefined) at = { element: a.element }
    else if (a.coordinate !== undefined) at = { coordinate: a.coordinate }
    else if (a.named !== undefined) at = { named: a.named }
    else if (a.menu !== undefined) at = null
  }
  return at
}

/**
 * Whether a step clicks with no target while nobody knows where the pointer is (no call of the thread put it
 * anywhere, or a menu pick since left it unknown): the service's own cursor may still sit on a Send no read shows,
 * so in a thread the hold applies to the click is refused before it is judged.
 */
export function clicksBlind(steps: readonly ComputerAction[], pointer: PointerAt = null): boolean {
  return steps.some((a, step) => targetlessClick(a) && pointerAfter(steps.slice(0, step), pointer) === null)
}

// ── what a held act must still find on the screen when the owner presses ──

/** One element a held step acts on, said without its index: an index is the service session's, and that may not outlive the hold. */
export interface HeldTarget {
  step: number
  /** which parameter named it; `focus`: the element a key step goes to; `point`: what lies under a step's coordinate, what a click's `named` finds, or what lies under the pointer for a click with no target */
  param: 'element' | 'start_element' | 'focus' | 'point'
  /** role, name and the roles and names above it, as JSON `[[role, name], …]` from the element up */
  sig: string
  /** which of the elements with this signature, in reading order, and how many there were */
  ordinal: number
  count: number
  /** the words beside a control that shares, deletes, invites and the like (`BESIDE_VERBS`): whose it is */
  near?: HeldNear
}

/** The words that say whose a held control is. */
export interface HeldNear {
  /** `row`: the control is found again by its row's words, wherever the row is now; `group`: what is round it; `all`: everything read, where nothing nearer says a word */
  in: 'row' | 'group' | 'all'
  /** all of it as it was read, a long one by its digest */
  mark: string
  /** what a question the press opens may name: the control's own name, and its row's or its group's words */
  words: string[]
  /** how many places these words fit: any number but one is no answer, and the press is out of date */
  count: number
}

/** The outward verbs that say nothing of whose they are: "Remove" sits on every row. What stands round a Send or a Pay is in the window's mark (`sendContext`); a Reply sits beside messages that come and go. */
const BESIDE_VERBS: readonly string[] = OUTWARD_VERBS.filter((v) => !RETURN_VERBS.includes(v))
/** The model's flags that say no more of whose: the card's words for them (policy.ts), which no control bears. */
const BESIDE_FLAGS: readonly string[] = [CONFIRM_KIND_INFO.access.label, CONFIRM_KIND_INFO.files.label]
const besideVerb = (name: string | undefined | null): boolean => outwardVerb(name, BESIDE_VERBS) !== null || (!!name && BESIDE_FLAGS.includes(name))

/** A target of such an act with no words kept: held before they were, or read by an older Docket on another computer. It never runs. */
export function lacksNear(label: string, targets: readonly HeldTarget[]): boolean {
  return targets.some((t) => !t.near && besideSig(t.sig)) || (targets.length > 0 && besideVerb(label) && !targets.some((t) => t.near))
}

/** Whether a kept target, known by its signature alone, is such a control. */
const besideSig = (sig: string): boolean =>
  (JSON.parse(sig) as [string, string][]).some(([role, name]) => {
    const verb = CONTROL_ROLES.includes(role) ? outwardVerb(name, BESIDE_VERBS, EXTRA_WORDS[role] ?? 2) : null
    return verb !== null && !cookieName(name, verb)
  })

/** The control at `index`, or the one it sits in, that such a verb names; a page's own (`PAGE_OUTWARD`) is known by its page. */
const besideControl = (screen: Screen, index: number): ScreenElement | null => {
  const hit = outwardControl(screen, index, BESIDE_VERBS)
  return hit && !hit.kind ? hit.element : null
}

/** What only acts, decorates or frames: its name says what a press does or where it stands, never whose it is. */
const MUTE_ROLES = ['button', 'menu button', 'menu item', 'image', 'toolbar', 'window', 'web area', 'scroll area', 'list', 'table', 'outline', 'split', 'tabs']
const ACT_NAMES: readonly string[] = [...OUTWARD_VERBS, ...SAFE_DEFAULTS, 'edit', 'more', 'view', 'details', 'manage', 'options']
const saysWhose = (e: ScreenElement): boolean =>
  !!(e.name ?? e.value)?.trim() && !MUTE_ROLES.includes(e.role) && !(['link', 'text'].includes(e.role) && outwardVerb(e.name ?? e.value, ACT_NAMES, 1))
/** A name or a value the read printed cut (observation.ts `cutName`, `cutValue`). */
const isCut = (e: ScreenElement): boolean => isCutValue(e.value) || (!!e.name?.endsWith('…') && [...e.name].length === OBSERVATION_TEXT.nameMaxChars + 1)

/** What stands round a control: its row, else the nearest group that says something, else everything read. */
function around(screen: Screen, index: number): Omit<HeldNear, 'count'> & { scope: ScreenElement[]; says: boolean } {
  const self = besideControl(screen, index) ?? screen.elements.get(index)!
  const own = [self, ...under(screen, self.index)]
  const up = ancestors(screen, index)
  const row = up.find((e) => e.role === 'row') ?? up.find((e) => e.role === 'cell')
  const boxes = [...(row ? [row] : []), ...up.filter((e) => NEAR_ROLES.includes(e.role) && e.role !== 'row' && e.role !== 'cell')]
  // (a group round the control may be named "Actions": that alone says nothing; a row's or a question's name does)
  const says = (e: ScreenElement): boolean => !own.includes(e) && saysWhose(e) && !(e.role === 'group' && up.includes(e))
  let kind: HeldNear['in'] = 'all'
  let scope: ScreenElement[] | null = null
  for (const box of boxes) {
    const inside = [box, ...under(screen, box.index)]
    if (!inside.some(says)) continue
    kind = box === row ? 'row' : 'group'
    scope = inside
    break
  }
  scope ??= [...screen.elements.values()]
  const spoken = kind !== 'all' && scope.length <= NEAR_MAX ? [...own, ...scope] : own
  return {
    in: kind,
    scope,
    says: scope.some(says),
    mark: boundValue(JSON.stringify(scope.map((e) => [e.role, e.name ?? '', e.value ?? '', e.states.filter((x) => STATES_BOUND.includes(x)).join(' ')]))),
    words: [...new Set(spoken.flatMap((e) => [e.name, e.value]).filter((w): w is string => !!w?.trim()))]
  }
}

/** The words round a control, and how many places they fit: none where nothing is said or something was not read whole; more than one where two rows or two groups say the same, or two such controls have no word between them. */
function nearOf(screen: Screen, index: number): HeldNear {
  const { scope, says, ...near } = around(screen, index)
  if (!says || scope.some(isCut)) return { ...near, count: 0 }
  const sig = sigOf(screen, index)
  const same = [...screen.elements.keys()].filter((i) => sigOf(screen, i) === sig)
  const places = new Set(near.in === 'all' ? [] : same.filter((i) => saysSame(screen, i, near)).map((i) => around(screen, i).scope[0]))
  if (near.in === 'row' || places.size > 1) return { ...near, count: places.size }
  // (by where they stand: an element that came in later has a higher number wherever it is)
  const here = scope.flatMap((e, at) => (same.includes(e.index) ? [at] : []))
  const apart = here.every((at, n) => n === 0 || scope.slice(here[n - 1]! + 1, at).some((e) => e.role !== 'group' && saysWhose(e)))
  return { ...near, count: apart ? 1 : here.length }
}

/** Why the confirm of a question at `index` cannot be bound to the screen as read, so he presses it himself; null when it can. `label`: it is to wait as an item of its own. */
export function unbound(screen: Screen, index: number, targets: readonly HeldTarget[] | null, label = ''): string | null {
  if (targets && (cutFields(screen, targets).length || (targets.some((t) => t.near) && around(screen, index).scope.some(isCut)))) return 'is too long to be read whole'
  if (!targets || nearFails(targets)) return 'could not be told from what stands beside it'
  return label && unkept([{ action: 'left_click', element: index }], targets, label, screen) ? 'acts on rows that could not be told from the window as read' : null
}

const saysSame = (screen: Screen, index: number, near: Pick<HeldNear, 'in' | 'mark'>): boolean => {
  const now = around(screen, index)
  return now.in === near.in && now.mark === near.mark
}

/** An element and every element above it as `[role, name]` tuples in JSON: a name holding " < " or a colon stays inside its own tuple. */
const sigOf = (screen: Screen, index: number): string | null => {
  const e = screen.elements.get(index)
  if (!e) return null
  return JSON.stringify([e, ...ancestors(screen, index)].map((x) => [x.role, x.name ?? '']))
}

function placeAt(screen: Screen, index: number): { sig: string; ordinal: number; count: number } | null {
  const sig = sigOf(screen, index)
  if (sig === null) return null
  const same = [...screen.elements.keys()].sort((a, b) => a - b).filter((i) => sigOf(screen, i) === sig)
  return { sig, ordinal: same.indexOf(index), count: same.length }
}

/** Steps that put keys or text into an element: by its name, each is bound to the element the name found. */
const NAMED_INPUT = ['key', 'hold_key', 'type', 'paste', 'set_value', 'select_text']

/** A key, typed or pasted text, a value set or a selection made in an element found by its name. */
const namedKeys = (a: ComputerAction): boolean => NAMED_INPUT.includes(a.action) && a.named !== undefined && a.element === undefined

/**
 * Whether a key, a text or a value names an element its name finds none of, or several, on the screen: the service
 * would resolve it on its own and the host cannot judge where it goes. In a thread the hold applies to it is refused.
 */
export function namedKeysUnplaced(steps: readonly ComputerAction[], screen: Screen): boolean {
  return steps.some((a) => namedKeys(a) && namedTarget(screen, a.named!) === null)
}

const targetlessClick = (a: ComputerAction): boolean => CLICKS.includes(a.action) && a.element === undefined && a.coordinate === undefined && a.named === undefined && a.menu === undefined
/** A click or a press by name: the name is found again when the step runs. */
const namedClick = (a: ComputerAction): boolean => (CLICKS.includes(a.action) || a.action === 'perform') && a.named !== undefined && a.element === undefined && a.coordinate === undefined

/**
 * The elements a call's steps act on, as the screen names them now. Null when a step names one the screen lacks,
 * clicks a point on none, clicks by a name that finds no one element, or clicks with no target where nobody knows the
 * pointer is. `pointer` is where an earlier call left the pointer: a click with no target lands there. `label` is the
 * act's own word: one that binds the words beside it (`BESIDE_VERBS`) binds them for a key or a plain Yes too.
 */
export function heldTargets(steps: readonly ComputerAction[], screen: Screen, pointer: PointerAt = null, label = ''): HeldTarget[] | null {
  const out: HeldTarget[] = []
  const placeOf = (_: Screen, index: number): Omit<HeldTarget, 'step' | 'param'> | null => {
    const place = placeAt(screen, index)
    return place && (besideVerb(label) || besideSig(place.sig) || besideControl(screen, index)) ? { ...place, near: nearOf(screen, index) } : place
  }
  for (const [step, a] of steps.entries()) {
    for (const param of ['element', 'start_element'] as const) {
      const index = a[param]
      if (index === undefined) continue
      const place = placeOf(screen, index)
      if (!place) return null
      out.push({ step, param, ...place })
    }
    if (a.coordinate !== undefined && CLICKS.includes(a.action)) {
      const index = elementAt(screen, a.coordinate)
      const place = index !== null ? placeOf(screen, index) : null
      if (!place) return null
      out.push({ step, param: 'point', ...place })
    }
    // A click or a key by name, or a click with no target where the pointer is, finds its element when it runs: it must
    // find the one he was shown (a "paperplane" still inside "Send to Dana"). With no pointer known the click could land anywhere.
    if (namedClick(a) || namedKeys(a) || targetlessClick(a)) {
      const index = namedClick(a) || namedKeys(a) ? namedTarget(screen, a.named!) : pointedAt(screen, pointerAfter(steps.slice(0, step), pointer))
      const place = index !== null ? placeOf(screen, index) : null
      if (!place) return null
      out.push({ step, param: 'point', ...place })
    }
  }
  // A key, a typed text or a paste with no target of its own goes to the focus: it must still be where it was.
  const blind = steps.findIndex((a) => ['key', 'hold_key', 'type', 'paste'].includes(a.action) && a.element === undefined && a.named === undefined)
  if (blind >= 0 && screen.focused !== null) {
    const place = placeOf(screen, screen.focused)
    if (place) out.push({ step: blind, param: 'focus', ...place })
  }
  return out
}

/** Controls whose surroundings say where a send goes. A reply or a comment sits beside every message of a list, whose words change as messages come. */
const CONTEXT_VERBS: readonly string[] = RETURN_VERBS.filter((v) => !['reply', 'reply all', 'forward', 'comment'].includes(v))

/**
 * Who a send goes to, as the window says it beside its fields: every heading (a chat's header "Dana Lee"), and the
 * lines of text around each control that sends: all of them in a small group or sheet it sits in, and the ones that
 * stand straight in each larger container up to the window or page (a mail's To line drawn as text). A list's
 * messages sit deeper and are left out, so a message coming in does not void a press.
 */
function sendContext(screen: Screen): [string, string][] {
  const kept = new Map<number, [string, string]>()
  const keep = (e: ScreenElement): void => {
    const words = e.role === 'heading' || e.role === 'text' ? (e.name ?? e.value) : undefined
    if (words?.trim()) kept.set(e.index, [e.role, words])
  }
  for (const e of screen.elements.values()) if (e.role === 'heading') keep(e)
  const seen = new Set<number>()
  for (const c of screen.elements.values()) {
    if (!['button', 'link', 'menu button'].includes(c.role) || !sends(screen, c, CONTEXT_VERBS, true)) continue
    for (const box of ancestors(screen, c.index)) {
      if (!seen.has(box.index)) {
        seen.add(box.index)
        const inside = under(screen, box.index)
        if (NEAR_ROLES.includes(box.role) && inside.length <= NEAR_MAX) inside.forEach(keep)
        else for (const e of inside) if (e.parent === box.index) keep(e)
      }
      if (WIDE_ROLES.includes(box.role)) break
    }
  }
  return [...kept].sort((a, b) => a[0] - b[0]).map(([, words]) => words)
}

/** Numeric fields: a quantity's stepper, an amount's slider. Their value goes as a text field's does. */
const NUMBER_ROLES = ['stepper', 'slider']

/** The fields whose value would go, in reading order: every text field but a password (a recipient search box too), and every numeric field. */
const markFields = (screen: Screen): ScreenElement[] =>
  [...screen.elements.values()]
    .filter((e) => (TEXT_ROLES.includes(e.role) && e.role !== 'password') || NUMBER_ROLES.includes(e.role))
    .sort((a, b) => a.index - b.index)

/** A value the read printed cut (observation.ts `cutValue`): its first scalars, then `…(+n chars)`. */
export const isCutValue = (value: string | undefined): boolean => !!value && /…\(\+\d+ chars\)$/.test(value)

/** The fields and pop-ups the read printed cut: the hold reads each again whole (`state.get` with `element`, §4.4) before it binds the window. */
/** (`targets`: the words beside each control they may be, too, where the words are bound) */
export function cutFields(screen: Screen, targets: readonly HeldTarget[] = []): number[] {
  const sigs = targets.filter((t) => t.near).map((t) => t.sig)
  const beside = sigs.length ? [...screen.elements.keys()].filter((i) => sigs.includes(sigOf(screen, i)!)).flatMap((i) => around(screen, i).scope) : []
  const all = [...markFields(screen), ...[...screen.elements.values()].filter((e) => e.role === 'pop up'), ...beside]
  return [...new Set(all.filter((e) => isCutValue(e.value)).map((e) => e.index))]
}

/** The screen with these fields' values as read whole. */
export function withValues(screen: Screen, values: ReadonlyMap<number, string>): Screen {
  const elements = new Map(screen.elements)
  for (const [index, value] of values) {
    const e = elements.get(index)
    if (e) elements.set(index, { ...e, value })
  }
  return { ...screen, elements }
}

/**
 * A value as the mark binds it: a long one by its digest, so a change anywhere in it, past what a line shows too, is
 * a change. The two forms are tagged apart (`=` the text itself, `#` a digest), so a field holding the literal text
 * "#<digest of another value>" never binds as that value does.
 */
const boundValue = (value: string): string => (value.length > 160 ? `#${sha256Hex(value)}` : `=${value}`)

/** Controls whose state goes with a submit: what is ticked, switched on or chosen ("Include insurance", the plan picked). */
const STATE_ROLES = ['checkbox', 'radio', 'switch', 'tab']
const STATES_BOUND = ['checked', 'unchecked', 'mixed', 'selected']

/**
 * What each listbox has chosen: a `list` (a listbox's options, a picker of recipients or plans), never a `table` or
 * an `outline`, where a mail list or a sidebar keeps its rows. Every list is bound by the rows selected in it, so
 * choosing another option, or none, is a change; rows that come and go unselected (a list that grows) are not.
 */
function listMark(screen: Screen): [string, string, string][] {
  const chosen = new Map<number, string[]>()
  const sorted = [...screen.elements.values()].sort((a, b) => a.index - b.index)
  for (const e of sorted) if (e.role === 'list') chosen.set(e.index, [])
  for (const e of sorted) {
    if ((e.role !== 'row' && e.role !== 'cell') || !e.states.includes('selected')) continue
    const box = ancestors(screen, e.index).find((a) => ['list', 'table', 'outline'].includes(a.role))
    if (box?.role === 'list') chosen.get(box.index)?.push(e.name ?? e.value ?? '')
  }
  return [...chosen].map(([index, rows]) => ['list', screen.elements.get(index)?.name ?? '', JSON.stringify(rows)])
}

/** Each tickable control's state, each pop-up's chosen option and each listbox's chosen rows, in reading order, as `[role, name, state or tagged choice]`. */
function controlMark(screen: Screen): [string, string, string][] {
  const controls = [...screen.elements.values()]
    .filter((e) => STATE_ROLES.includes(e.role) || e.role === 'pop up')
    .sort((a, b) => a.index - b.index)
    .map((e): [string, string, string] => [e.role, e.name ?? '', e.role === 'pop up' ? boundValue(e.value ?? '') : e.states.filter((x) => STATES_BOUND.includes(x)).join(' ')])
  return [...controls, ...listMark(screen)]
}

/**
 * What the window holds that would go: the app, every field's name and value (a long value by its digest), who it
 * goes to (`sendContext`), and what is ticked or chosen (`controlMark`). Each entry is a tuple, never words joined
 * by a separator, so no name or value can spill into the next part ("Message" holding "hello|=PAY" never binds as
 * "Message|=hello" holding "PAY"). A part with nothing in it is left out.
 */
export function screenMark(screen: Screen): string {
  const fields = markFields(screen).map((e): [string, string, string] => [e.role, e.name ?? '', boundValue(e.value ?? '')])
  const context = sendContext(screen)
  const controls = controlMark(screen)
  const app = screen.app.bundleId ?? screen.app.name
  return JSON.stringify(controls.length ? [app, fields, context, controls] : context.length ? [app, fields, context] : [app, fields])
}

/** The containers a confirm opens in: a web page's or an app's dialog, a Mac sheet, an alert. */
const DIALOG_ROLES = ['dialog', 'sheet', 'alert']
/** A confirm's own button that names no verb: it answers the question its dialog asks. */
const PLAIN_CONFIRMS = ['yes', 'ok', 'okay', 'confirm']

/**
 * The one control that confirms a held act in a dialog the act's own steps opened, or null: his press on "Remove" is
 * his answer to the "Remove Dana?" that the click brings up, so the two are one act and one card. `before` is the
 * window as the press read it, `after` as it is once the steps ran; `label` is the act's own word ("Remove").
 *
 * Only a dialog that was not on the screen before counts, so a Remove beside the one he pressed, in a window that was
 * already a dialog, is never found. In it, the control must carry the act's own verb ("Remove", "Remove member"), or
 * be a plain Yes, OK or Confirm in a dialog whose words name the verb. Exactly one such control, enabled, or none:
 * two would make the host choose, and a field in the dialog holding text is something more to send, so nothing then.
 */
export function confirmOf(before: Screen, after: Screen, label: string): number | null {
  const verb = norm(label)
  if (!verb || !(OUTWARD_VERBS as readonly string[]).includes(verb)) return null
  const had = new Set([...before.elements.keys()].filter((i) => DIALOG_ROLES.includes(before.elements.get(i)!.role)).map((i) => sigOf(before, i)))
  const opened = [...after.elements.values()].filter((e) => DIALOG_ROLES.includes(e.role) && !had.has(sigOf(after, e.index)) && !ancestors(after, e.index).some((a) => DIALOG_ROLES.includes(a.role)))
  const found: number[] = []
  for (const dialog of opened) {
    const inside = under(after, dialog.index)
    if (inside.some((e) => TEXT_ROLES.includes(e.role) && (e.value ?? '').trim() !== '')) return null
    const words = norm([dialog, ...inside].flatMap((e) => [e.name ?? '', e.role === 'text' ? (e.value ?? '') : '']).join(' '))
    const asks = words === verb || words.startsWith(`${verb} `) || words.includes(` ${verb} `) || words.endsWith(` ${verb}`)
    for (const e of inside) {
      if (!pressable(e) || e.states.includes('disabled')) continue
      const own = sends(after, e)
      if (own === verb || (asks && PLAIN_CONFIRMS.includes(norm(e.name ?? '')))) found.push(e.index)
    }
  }
  return found.length === 1 ? found[0]! : null
}

/** Words of a question that name nobody and nothing: every other word is taken for a name, and so is any number. */
const PLAIN_WORDS: ReadonlySet<string> = new Set(
  'a an the this that it its is are was be been do does did you your yours sure want to would like really from in on at of for by if not no cannot can t s re ll will may now again permanently forever immediately undo undone action continue proceed member person user item file message entry row contact guest yes ok okay confirm'.split(' ')
)
/** Plain words that are also names, of people or accounts: plain only in lower case, or at a sentence's start. */
const NAMES_TOO = ['an', 'do', 'in', 'on', 'be', 'by', 'can', 'no']
/** And those that begin no question of the plain kind: never plain with a capital, at a sentence's start either. */
const NAMES_FIRST = ['will', 'may', 'guest', 'user']
const wordsOf = (text: string): string[] => text.normalize('NFKC').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)

/** The runs of words in a question that are not plain: "Remove Dana Lee from Moderators?" gives "Dana Lee" and "Moderators". */
function namedIn(text: string, verb: string): string[][] {
  const stem = verb.replace(/e$/, '')
  const forms = [verb, `${verb}s`, `${verb}d`, `${verb}ed`, `${stem}ed`, `${stem}ing`, `${stem}es`]
  const runs: string[][] = []
  for (const sentence of text.split(/[.?!:;,\n]+/)) {
    let run: string[] = []
    const words = wordsOf(sentence)
    words.forEach((word, n) => {
      const w = word.toLowerCase()
      const name = word !== w && (NAMES_FIRST.includes(w) || (NAMES_TOO.includes(w) && !(n === 0 && words.length > 1)))
      const plain = forms.includes(w) || (PLAIN_WORDS.has(w) && !name)
      if (!plain) run.push(w)
      if ((plain || n === words.length - 1) && run.length) (runs.push(run), (run = []))
    })
  }
  return runs
}

/**
 * The question a dialog asks, when it names something the card he approved did not say; null when it asks for the same
 * act, and its confirm at `index` (`confirmOf`) is part of his press. The host looks for no names: every word off a
 * short plain list, every number and every "all" or "others" must have stood on the card, each run of them together,
 * and one of them beside the control he pressed. A heading or a title only adds to that: "from Moderators". A question
 * the read cut asks for something else whatever it shows.
 */
export function asksOther(before: Screen, after: Screen, index: number, label: string, targets: readonly HeldTarget[]): string | null {
  const dialog = ancestors(after, index).findLast((e) => DIALOG_ROLES.includes(e.role))
  if (!dialog) return null
  const inside = [dialog, ...under(after, dialog.index)]
  const said = inside.filter((e) => e.index === index || !['button', 'menu button'].includes(e.role)).flatMap((e) => [e.name, e.value]).filter((w): w is string => !!w?.trim())
  // What the read cut is unseen: it may name anybody.
  if (inside.some(isCut)) return said.join(' ')
  const runs = said.flatMap((text) => namedIn(text, norm(label).split(' ')[0]!))
  if (!runs.length) return null
  const names = targets.flatMap((t) => (JSON.parse(t.sig) as [string, string][]).map(([, name]) => name))
  // The words round a Send or a Pay are bound in the window's mark: its fields, and the lines beside it.
  const beside = targets.flatMap((t) => t.near?.words ?? [...markFields(before).map((e) => e.value ?? ''), ...sendContext(before).filter(([role]) => role !== 'heading').map(([, w]) => w), (JSON.parse(t.sig) as [string, string][])[0]?.[1] ?? ''])
  const more = [...names, before.title ?? '', before.app.name, ...[...before.elements.values()].filter((e) => e.role === 'heading').map((e) => e.name ?? e.value ?? '')]
  const holds = (texts: string[], run: string[]): boolean => texts.some((text) => ` ${wordsOf(text).join(' ').toLowerCase()} `.includes(` ${run.join(' ')} `))
  return runs.every((run) => holds(beside, run) || holds(more, run)) && runs.some((run) => holds(beside, run)) ? null : said.join(' ')
}

// ── what is selected, for a held step that acts on it ──

const LIST_ROLES = ['table', 'outline', 'list']
/** Chosen, but no row an act takes: where the window stands, one answer of several, the item under the pointer. */
const NO_ROW_ROLES = ['tab', 'radio', 'menu item']
const chosen = (e: ScreenElement): boolean => e.states.includes('selected') && !NO_ROW_ROLES.includes(e.role)

/** What a step acts on among its targets: of a drag, what it drags and not where it lands. */
const takenBy = (a: ComputerAction, step: number, targets: readonly HeldTarget[]): HeldTarget[] =>
  targets.filter((t) => t.step === step && (a.action !== 'left_click_drag' || t.param === 'start_element'))

/**
 * Whether a held step shares, deletes, invites and the like (`BESIDE_VERBS`) with no row of its own: a menu pick, a
 * key, a button in a toolbar. It acts on what is selected, so that is bound too. A button in a row, or in the group
 * that is an item of a list, acts on that; a key acts on what is selected even with the focus in a row.
 */
export function actsOnSelected(steps: readonly ComputerAction[], targets: readonly HeldTarget[], label: string): boolean {
  return steps.some((a, step) => {
    if (PASSIVE.includes(a.action)) return false
    const own = takenBy(a, step, targets)
    return own.length ? own.some((t) => (t.near ? !hasRow(a, t, t.near) : besideVerb(label))) : besideVerb(label)
  })
}

function hasRow(a: ComputerAction, t: HeldTarget, near: HeldNear): boolean {
  const roles = (JSON.parse(t.sig) as [string, string][]).map(([role]) => role)
  if (['key', 'hold_key'].includes(a.action) && ['row', 'cell'].includes(roles[0]!)) return false
  const list = roles.findIndex((role, at) => at > 0 && LIST_ROLES.includes(role))
  return near.in === 'row' || (near.in === 'group' && roles.slice(1, Math.max(list, 1)).includes('group'))
}

/** `actsOnSelected`, and a drag of a selected row, which takes every selected one with it. */
const takesSelected = (steps: readonly ComputerAction[], targets: readonly HeldTarget[], label: string, screen: Screen): boolean =>
  actsOnSelected(steps, targets, label) ||
  (besideVerb(label) && steps.some((a) => a.action === 'left_click_drag' && a.start_element !== undefined && [screen.elements.get(a.start_element), ...ancestors(screen, a.start_element)].some((e) => e && chosen(e))))

/**
 * How far the rule for rows out of view (`mayReachOn`) gives way, by the act's own word and every control its steps
 * name: `all`; for a share, a move and access, only where a list shows no sign that its rows can be picked
 * (`unpicked`); for a delete or a remove, only in a page's list of links or plain groups (`plain`), since no reader
 * says of any other that they cannot be.
 */
type Ease = 'all' | 'unpicked' | 'plain'
function easeOf(steps: readonly ComputerAction[], targets: readonly HeldTarget[], label: string): Ease {
  const names = [label, ...targets.map((t) => (JSON.parse(t.sig) as [string, string][])[0]?.[1]), ...steps.map((a) => a.menu?.split('>').at(-1))]
  const says = (...verbs: string[]): boolean => names.some((name) => outwardVerb(name, verbs))
  return says('delete', 'remove') ? 'plain' : says('share') || BESIDE_FLAGS.includes(label) ? 'unpicked' : 'all'
}

/** Whether every step presses something that stands in a page: no menu's pick, key or drag. */
const pressesInPage = (steps: readonly ComputerAction[], targets: readonly HeldTarget[]): boolean =>
  steps.every((a, step) => {
    if (PASSIVE.includes(a.action)) return true
    if (a.menu !== undefined || ['key', 'hold_key', 'left_click_drag'].includes(a.action)) return false
    const own = targets.filter((t) => t.step === step).map((t) => (JSON.parse(t.sig) as [string, string][]).map(([role]) => role))
    return own.length > 0 && own.every((roles) => roles[0] !== 'menu item' && roles.includes('web area'))
  })

/**
 * A window kept for his press: `screenMark`, and what is selected when a step acts on that (`actsOnSelected`), with
 * how far its rule gives way (`Ease`). It stays one text, as an item keeps it. `from`: the window a drag into this one
 * starts in, where what it takes is.
 */
export function heldMark(steps: readonly ComputerAction[], targets: readonly HeldTarget[], label: string, screen: Screen, from = screen): string {
  const window = screenMark(screen)
  if (!takesSelected(steps, targets, label, from)) return window
  const unread = actedOn(from, steps, targets).some((e) => isList(from, e) && (linesIn(from, e).length > 0 || cannotSay(from)))
  const ease = easeOf(steps, targets, label)
  const now = selectedIn(from, steps, targets, ease)
  return JSON.stringify({ window, selected: 'mark' in now ? now.mark : null, ease, ...(unread ? { unread } : {}) })
}

/** The two halves of a drag's mark: the window it starts in as it is now, with what was selected there, and the one it lands in. */
export function dropMarks(mark: string, from: Screen): { start: string; end: string } {
  const { window, selected, ease } = markParts(mark)
  return { start: selected === undefined ? screenMark(from) : JSON.stringify({ window: screenMark(from), selected, ease }), end: window }
}

/**
 * Why no press on a held step could ever go: its rows out of view may be selected (`unseen`: none in view is; `edge`:
 * the selection reaches where they begin), two places say the same (`alike`), nothing says whose it is or it was read
 * cut (`silent`), or it drags by position (`place`). Such a step is not kept: his press would be for nothing.
 */
export type Unkept = 'unseen' | 'edge' | 'alike' | 'silent' | 'place'
export function unkept(steps: readonly ComputerAction[], targets: readonly HeldTarget[], label: string, screen: Screen): Unkept | null {
  if (besideVerb(label) && steps.some((a) => a.action === 'left_click_drag' && (a.start_element === undefined || (a.element === undefined && dropApp(a) === undefined)))) return 'place'
  const near = nearFails(targets)
  if (near || !takesSelected(steps, targets, label, screen)) return near
  const now = selectedIn(screen, steps, targets, easeOf(steps, targets, label))
  return 'why' in now ? now.why : null
}
/** The same, by a control's words alone: all that a step read on another computer brings of its window. */
export function nearFails(targets: readonly HeldTarget[]): Unkept | null {
  const off = targets.find((t) => t.near && t.near.count !== 1)
  return off ? (off.near!.count ? 'alike' : 'silent') : null
}

/** Whether a step kept for his press acts on what is selected in a window that has, or may have, rows out of view: his item says so. */
export const rowsUnread = (mark: string): boolean => markParts(mark).unread === true

const markParts = (mark: string): { window: string; selected?: string | null; ease?: Ease; unread?: boolean } => (mark.startsWith('{') ? JSON.parse(mark) : { window: mark })

/** A step that acts on what is selected, kept with no word of what that was: held before it was kept, or by an older Docket on another computer. It never runs. */
export const lacksSelected = (steps: readonly ComputerAction[], targets: readonly HeldTarget[], label: string, mark: string): boolean =>
  markParts(mark).selected === undefined && actsOnSelected(steps, targets, label)

/** An act kept with too little to say whose it is, by its words or its selection. */
export const keptShort = (p: { tool: string; args: Record<string, unknown>; targets: readonly HeldTarget[]; label: string; mark: string }): boolean =>
  lacksNear(p.label, p.targets) || (p.tool !== 'computer_apps' && lacksSelected((p.args.actions ?? [p.args]) as ComputerAction[], p.targets, p.label, p.mark))

/** Where the steps may find rows selected: the window, or for the buttons of a question, which names what it asks, the question alone. */
function actedOn(screen: Screen, steps: readonly ComputerAction[], targets: readonly HeldTarget[]): ScreenElement[] {
  const asked = steps.every((a, step) => PASSIVE.includes(a.action) || takenBy(a, step, targets).some((t) => (JSON.parse(t.sig) as [string, string][]).some(([role]) => DIALOG_ROLES.includes(role))))
  return [...screen.elements.values()].filter((e) => !asked || ancestors(screen, e.index).some((up) => DIALOG_ROLES.includes(up.role)))
}

const isList = (screen: Screen, e: ScreenElement): boolean =>
  LIST_ROLES.includes(e.role) || (!!screen.more?.has(e.index) && !!kidsOf(screen).get(e.index)?.some((kid) => kid.role === 'row'))
/** The Mac's reader says how many rows of a list are out of view, and on which side. */
const linesIn = (screen: Screen, list: ScreenElement): { above: number; below: number }[] => [list, ...under(screen, list.index)].flatMap((e) => screen.more?.get(e.index) ?? [])
/** Windows' reader leaves the rows out of view out and says nothing, and a cut read cannot say where it was cut. */
const cannotSay = (screen: Screen): boolean => !!screen.cut || !!screen.app.bundleId?.toLowerCase().endsWith('.exe')

/** The rows of a page's lists picked by a tick box in them. The window's mark binds each box by where it stands, not whose it is. */
function tickedRows(screen: Screen, all: readonly ScreenElement[]): ScreenElement[] {
  const rows = new Set<ScreenElement>()
  for (const e of all) {
    if (e.role !== 'checkbox' || !e.states.includes('checked')) continue
    const up = [e, ...ancestors(screen, e.index)]
    const list = up.findIndex((x) => LIST_ROLES.includes(x.role))
    if (list > 0 && up.some((x) => x.role === 'web area')) rows.add(up.slice(0, list).find((x) => x.role === 'row') ?? up[list - 1]!)
  }
  return [...rows]
}

/**
 * The selected rows by their words, wherever they stand; the rows beside them come and go. For a press in a page the
 * ticked ones too, which count as selected in a long list where the rule for rows out of view is strict. Or why that
 * cannot be told, and the press is out of date: a row that says nothing or was read cut, one whose words a row not
 * selected says too, and rows out of view that may be selected (`mayReachOn`).
 */
function selectedIn(screen: Screen, steps: readonly ComputerAction[], targets: readonly HeldTarget[], ease: Ease): { mark: string } | { why: Unkept } {
  const all = actedOn(screen, steps, targets)
  const page = pressesInPage(steps, targets)
  const marked = all.filter((e) => chosen(e) && !ancestors(screen, e.index).some(chosen))
  const ticked = (page ? tickedRows(screen, all) : []).filter((e) => ![e, ...ancestors(screen, e.index)].some(chosen))
  const long = (e: ScreenElement): boolean => ancestors(screen, e.index).some((up) => LIST_ROLES.includes(up.role) && linesIn(screen, up).length > 0)
  const picked = [...marked, ...(ease === 'all' ? [] : ticked.filter(long))]
  const isPicked = (e: ScreenElement): boolean => picked.includes(e) || chosen(e)
  const words = (e: ScreenElement): string => {
    const box = ancestors(screen, e.index).find((up) => LIST_ROLES.includes(up.role))
    return JSON.stringify([box?.role ?? '', box?.name ?? '', e.role, ...[e, ...under(screen, e.index)].flatMap((x) => [x.name, x.value]).filter((w) => !!w?.trim())])
  }
  if (picked.some((e) => under(screen, e.index).some(isCut) || isCut(e) || !((e.name ?? e.value)?.trim() || under(screen, e.index).some(saysWhose)))) return { why: 'silent' }
  const said = picked.map(words).sort()
  const roles = new Set(picked.map((e) => e.role))
  if (all.some((e) => roles.has(e.role) && ![e, ...ancestors(screen, e.index)].some(isPicked) && said.includes(words(e)))) return { why: 'alike' }
  const reach = (list: ScreenElement, by = ease): ReturnType<typeof mayReachOn> => mayReachOn(screen, list, picked, by, page)
  // A tree beside the list a step acts on keeps its own place: its one row at an edge the reader cannot tell of is no
  // run of rows where another list has rows picked, and those are judged as strictly as ever.
  const apart = (a: ScreenElement, b: ScreenElement): boolean => a !== b && !ancestors(screen, a.index).includes(b) && !ancestors(screen, b.index).includes(a)
  const beside = (tree: ScreenElement): boolean =>
    tree.role === 'outline' && !reach(tree, 'all') && all.some((o) => LIST_ROLES.includes(o.role) && apart(o, tree) && under(screen, o.index).some((e) => picked.includes(e)) && !reach(o))
  for (const e of all) {
    const why = reach(e)
    if (why && !(why === 'edge' && beside(e))) return { why }
  }
  return { mark: boundValue(JSON.stringify(ticked.length ? [said, ticked.map(words).sort()] : said)) }
}

/**
 * Whether more may be selected in a list than its rows in view show: some are out of view and none in view is
 * selected, or what is selected reaches the edge they lie beyond, as a run of rows or Select all does. Where the
 * reader cannot say (`cannotSay`), either edge counts.
 *
 * It gives way (`ease`) where a step may well act on no row of the list. For a press in a page (`page`), whose lists
 * of links and tables stand beside buttons of their own: none in view selected is bound as none. Where the reader
 * cannot say: one row alone at an edge, as a sidebar's first item is, is bound as it is.
 */
function mayReachOn(screen: Screen, list: ScreenElement, picked: readonly ScreenElement[], ease: Ease, page: boolean): 'unseen' | 'edge' | null {
  if (!isList(screen, list)) return null
  const inside = under(screen, list.index)
  const lines = linesIn(screen, list)
  const blind = cannotSay(screen)
  if (!lines.length && !blind) return null
  const rowOf = (e: ScreenElement): ScreenElement => [e, ...ancestors(screen, e.index)].find((x) => x.role === 'row') ?? e
  const mine = new Set(picked.filter((e) => inside.includes(e)).map(rowOf))
  if (!mine.size) {
    if (!lines.length) return null
    const kids = ancestors(screen, list.index).some((e) => e.role === 'web area') ? kidsOf(screen).get(list.index) : undefined
    // (a page's list of plain groups, a feed, has no row to select, whatever the step)
    const feed = kids?.every((e) => e.role === 'group')
    const ticks = inside.some((e) => e.role === 'checkbox')
    const gives = ease === 'all' || (!ticks && (ease === 'unpicked' || !!kids?.every((e) => e.role === 'group' || e.role === 'link')))
    return kids && (page || feed) && gives ? null : 'unseen'
  }
  const rows = inside.filter((e) => e.role === 'row' || [...mine].some((m) => m.role === e.role))
  const reached = (e: ScreenElement | undefined): boolean => !!e && [e, ...ancestors(screen, e.index)].some((x) => mine.has(x))
  // (a page's table may keep its head in view as a row, so the second one may be the edge)
  const either = blind && !(ease === 'all' && mine.size === 1)
  const below = (either || lines.some((l) => l.below)) && reached(rows.at(-1))
  const above = lines.some((l) => l.above) ? rows.slice(0, 2).some(reached) : either && reached(rows[0])
  return below || above ? 'edge' : null
}

/**
 * The held steps as they must run on the screen as it is now: each target
 * found again by what it is, its index rewritten when the service numbered
 * the window anew. Null when the screen moved on: a field's text changed, a
 * target is gone or is no longer the only one of its kind where it was,
 * the focus or what lies under a click is something else. `pointer` is where
 * the thread's calls have left the pointer since: a click with no target must
 * still find it on what he was shown.
 */
export function restage(steps: readonly ComputerAction[], targets: readonly HeldTarget[], mark: string, screen: Screen, pointer: PointerAt = null): ComputerAction[] | null {
  const kept = markParts(mark)
  if (screenMark(screen) !== kept.window) return null
  if (kept.selected !== undefined) {
    const now = selectedIn(screen, steps, targets, kept.ease ?? 'plain')
    if (!('mark' in now) || now.mark !== kept.selected) return null
  }
  const order = [...screen.elements.keys()].sort((a, b) => a - b)
  const out = steps.map((a) => ({ ...a }))
  /** clicks with no target, checked once every index above them is rewritten */
  const pointed: [number, number][] = []
  for (const t of targets) {
    let same = order.filter((i) => sigOf(screen, i) === t.sig)
    // A row is found by its words, wherever it is now; nothing else is: it stands where it stood, among as many.
    if (t.near?.in === 'row') same = same.filter((i) => saysSame(screen, i, t.near!))
    if (same.length !== (t.near?.in === 'row' ? 1 : t.count)) return null
    const index = same[t.near?.in === 'row' ? 0 : t.ordinal]
    if (index === undefined) return null
    if (t.near ? t.near.count !== 1 || nearOf(screen, index).count !== 1 || around(screen, index).mark !== t.near.mark : besideControl(screen, index)) return null
    const step = out[t.step]
    if (!step) return null
    if (t.param === 'focus') {
      if (screen.focused !== index) return null
    } else if (t.param === 'point') {
      if (targetlessClick(step)) pointed.push([t.step, index])
      else if (namedClick(step) || namedKeys(step)) {
        if (namedTarget(screen, step.named!) !== index) return null
      } else if (!step.coordinate || elementAt(screen, step.coordinate) !== index) return null
    } else step[t.param] = index
  }
  for (const [step, index] of pointed) if (pointedAt(screen, pointerAfter(out.slice(0, step), pointer)) !== index) return null
  return out
}
