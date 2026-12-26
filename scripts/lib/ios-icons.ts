/**
 * The phone's glyphs (docs/IOS-DESIGN.md "Marks"): each SF Symbol name the app drew, and the
 * desktop's Hugeicons drawing that replaces it. scripts/gen-ios-icons.ts reads this table and
 * writes ios/TempCode/Sources/Icons.xcassets, Design/Icon.swift and the contact sheet.
 *
 * A key is the name the Swift code already uses (the old symbol name), so a name that arrives
 * as data (a tool's glyph, a file kind from the client package) still resolves. A value is a
 * Hugeicons export from @hugeicons/core-free-icons, or shapes drawn here on the same 24 grid
 * with the same 1.5 stroke where the catalog has none.
 *
 * The desktop's own choice comes first (src/renderer/src/chrome/icons.tsx, work/icons.tsx,
 * surfaces/threads/threadTypes.ts, components/ui/status.tsx): a thing has one drawing on both.
 * The free set is stroke only, so a `.fill` name takes its outline: a chosen or filled state
 * needs its own cue in the view (weight, ink, a fill behind it), never a second drawing.
 */

export type Shape = readonly [tag: 'path' | 'circle' | 'rect', attrs: Record<string, string>]
export type Drawing = string | readonly Shape[]

const stroke = { stroke: 'currentColor', strokeWidth: '1.5', strokeLinecap: 'round', strokeLinejoin: 'round' } as const

/** A solid dot: `circle.fill`, the unread and live marks. */
const dot: Shape[] = [['circle', { cx: '12', cy: '12', r: '5', fill: 'currentColor' }]]
/** Needs you, the desktop's CircleDot: a dot in a ring. */
const ringDot: Shape[] = [
  ['circle', { cx: '12', cy: '12', r: '9', ...stroke }],
  ['circle', { cx: '12', cy: '12', r: '3', fill: 'currentColor' }],
]
/** A screen blanked: the clicker's Blank, the outline filled. */
const screenFilled: Shape[] = [['rect', { x: '3', y: '5', width: '18', height: '14', rx: '2.5', fill: 'currentColor', ...stroke }]]
const screen: Shape[] = [['rect', { x: '3', y: '5', width: '18', height: '14', rx: '2.5', ...stroke }]]
/** The desktop's SlashSquare (chrome/icons.tsx): skills and commands. */
const slashSquare: Shape[] = [
  ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '3', ...stroke }],
  ['path', { d: 'M9 17L15 7', ...stroke }],
]
/** LifeOS's mark (work/icons.tsx): a ring with a meridian and two parallels. */
const lifeos: Shape[] = [
  ['circle', { cx: '12', cy: '12', r: '9', stroke: 'currentColor', strokeWidth: '1.5' }],
  ['path', { d: 'M12 3v18M4.5 8.5c4 2.5 11 2.5 15 0M4.5 15.5c4-2.5 11-2.5 15 0', stroke: 'currentColor', strokeLinecap: 'round', strokeWidth: '1.5' }],
]
/** Bitbucket's bucket, no catalog drawing: a pail in the catalog's line. */
const bucket: Shape[] = [
  ['path', { d: 'M4 6h16l-1.6 12.2a2 2 0 0 1-2 1.8H7.6a2 2 0 0 1-2-1.8L4 6Z', ...stroke }],
  ['path', { d: 'M9.5 10.5h5l-.6 4h-3.8l-.6-4Z', ...stroke }],
]

/** Each SF Symbol name the phone drew, to its drawing. */
export const IOS_ICONS: Record<string, Drawing> = {
  // Arrows and chevrons
  'arrow.clockwise': 'Refresh01Icon',
  'arrow.counterclockwise.circle': 'UndoIcon',
  'arrow.down': 'ArrowDown02Icon',
  'arrow.down.right.and.arrow.up.left': 'ArrowShrink01Icon',
  'arrow.forward.circle': 'CircleArrowRight02Icon',
  'arrow.triangle.2.circlepath': 'ReloadIcon',
  'arrow.triangle.branch': 'GitBranchIcon',
  'arrow.triangle.merge': 'GitMergeIcon',
  'arrow.triangle.pull': 'GitPullRequestIcon',
  'arrow.trianglehead.2.clockwise': 'ReloadIcon',
  'arrow.turn.down.right': 'CornerDownRightIcon',
  'arrow.up': 'ArrowUp02Icon',
  'arrow.up.circle': 'CircleArrowUp02Icon',
  'arrow.up.doc': 'FileUploadIcon',
  'arrow.up.forward.app': 'LinkSquare02Icon',
  'arrow.uturn.backward': 'UndoIcon',
  'arrow.uturn.backward.circle': 'UndoIcon',
  'arrow.uturn.forward': 'RedoIcon',
  'arrowshape.turn.up.left': 'ArrowTurnBackwardIcon',
  'arrowshape.turn.up.right': 'ArrowTurnForwardIcon',
  'chevron.down': 'ArrowDown01Icon',
  'chevron.left': 'ArrowLeft01Icon',
  'chevron.right': 'ArrowRight01Icon',
  'chevron.up': 'ArrowUp01Icon',
  'chevron.up.chevron.down': 'UnfoldMoreIcon',

  // Threads, people, talk
  'bubble.left': 'Comment01Icon',
  'bubble.left.fill': 'Comment01Icon',
  'bubble.left.and.bubble.right': 'MessageMultiple01Icon',
  'bubble.left.and.text.bubble.right': 'Message01Icon',
  'message': 'Message01Icon',
  'phone': 'CallIcon',
  'plus.bubble': 'CommentAdd01Icon',
  'questionmark.bubble': 'BubbleChatQuestionIcon',
  'text.bubble': 'BubbleChatIcon',
  'text.quote': 'TextSelectionIcon',
  'person': 'UserIcon',
  'person.2': 'UserMultipleIcon',
  'person.3': 'UserGroupIcon',
  'person.crop.circle': 'UserCircleIcon',
  'person.crop.circle.badge.plus': 'UserAdd01Icon',
  'map': 'MapsIcon',
  'map.fill': 'MapsIcon',
  flag: 'Flag02Icon',
  'flag.checkered': 'MilestoneIcon',
  'checklist': 'CheckListIcon',
  'checklist.checked': 'CheckListIcon',
  'binoculars': 'Telescope01Icon',
  'binoculars.fill': 'Telescope01Icon',
  'wrench': 'Wrench01Icon',
  'crown': 'CrownIcon',
  'crown.slash': 'CrownMinusIcon',
  'target': 'Target02Icon',
  'sparkles': 'SparklesIcon',
  'puzzlepiece.extension': 'PuzzleIcon',

  // State
  'checkmark': 'Tick02Icon',
  'checkmark.circle': 'CheckmarkCircle02Icon',
  'checkmark.circle.fill': 'CheckmarkCircle02Icon',
  'checkmark.seal': 'CheckmarkBadge01Icon',
  'checkmark.shield': 'ShieldCheckIcon',
  'checkmark.square.fill': 'CheckmarkSquare02Icon',
  'shield': 'Shield01Icon',
  'xmark.shield': 'ShieldXIcon',
  'circle': 'CircleIcon',
  'circle.circle': 'CircleDotIcon',
  'circle.dashed': 'CircleDashedIcon',
  'circle.dotted': 'CircleDashedIcon',
  'circle.fill': dot,
  'square': 'SquareIcon',
  'exclamationmark.circle': 'AlertCircleIcon',
  'exclamationmark.triangle': 'Alert02Icon',
  'info.circle': 'InformationCircleIcon',
  'questionmark.circle': 'HelpCircleIcon',
  'minus.circle': 'MinusSignCircleIcon',
  'xmark': 'Cancel01Icon',
  'xmark.circle': 'CancelCircleIcon',
  'xmark.circle.fill': 'CancelCircleIcon',
  'xmark.square': 'CancelSquareIcon',
  'hand.raised.fill': ringDot,
  'hourglass': 'HourglassIcon',
  'hourglass.circle.fill': 'HourglassIcon',
  'clock': 'Clock01Icon',
  'clock.arrow.circlepath': 'WorkHistoryIcon',
  'lock': 'SquareLock02Icon',
  'lock.open': 'SquareUnlock01Icon',
  'key': 'Key01Icon',
  'eye': 'ViewIcon',
  'eye.slash.fill': 'ViewOffIcon',
  'pin': 'PinIcon',
  'pin.fill': 'PinIcon',
  'pin.slash': 'PinOffIcon',
  'pin.slash.fill': 'PinOffIcon',
  'star': 'StarIcon',
  'star.slash': 'StarOffIcon',
  'moon': 'Moon02Icon',
  'sun.max': 'Sun03Icon',
  'sunrise': 'SunriseIcon',
  'wifi.exclamationmark': 'WifiError01Icon',
  'wifi.slash': 'WifiOff01Icon',

  // Verbs
  'plus': 'Add01Icon',
  'pencil': 'PencilEdit02Icon',
  'pencil.line': 'PencilEdit01Icon',
  'square.and.pencil': 'PencilEdit02Icon',
  'trash': 'Delete02Icon',
  'archivebox': 'ArchiveIcon',
  'archivebox.fill': 'ArchiveIcon',
  'tray.and.arrow.up': 'ArchiveRestoreIcon',
  'tray.and.arrow.up.fill': 'ArchiveRestoreIcon',
  'tray.and.arrow.down': 'InboxDownloadIcon',
  'doc.on.doc': 'Copy01Icon',
  'doc.on.doc.fill': 'Copy01Icon',
  'doc.on.clipboard': 'ClipboardPasteIcon',
  'square.on.square': 'Layers01Icon',
  'square.and.arrow.up': 'Share08Icon',
  'square.and.arrow.down': 'Download01Icon',
  'link': 'Link01Icon',
  'magnifyingglass': 'Search01Icon',
  'text.magnifyingglass': 'FileSearchIcon',
  'ellipsis': 'MoreHorizontalIcon',
  'ellipsis.circle': 'MoreHorizontalCircle01Icon',
  'slider.horizontal.3': 'PreferenceHorizontalIcon',
  'line.3.horizontal.decrease.circle': 'FilterIcon',
  'line.3.horizontal.decrease.circle.fill': 'FilterIcon',
  'gearshape': 'Settings01Icon',
  'sidebar.leading': 'SidebarLeftIcon',
  'paperplane': 'SentIcon',
  'printer': 'PrinterIcon',
  'power': 'PowerIcon',
  'hammer': 'HammerIcon',
  'highlighter': 'HighlighterIcon',
  'text.badge.plus': 'ListPlusIcon',
  'textformat.size.larger': 'ZoomInIcon',
  'textformat.size.smaller': 'ZoomOutIcon',
  'equal': 'EqualSignIcon',
  'number': 'HashtagIcon',
  'keyboard': 'KeyboardIcon',
  // a whole screen's Keys menu on the phone (LivePicture.swift): the keys its keyboard has not
  'command': 'CommandIcon',

  // Playing and recording
  'play': 'PlayIcon',
  'play.fill': 'PlayIcon',
  'pause': 'PauseIcon',
  'pause.fill': 'PauseIcon',
  'stop': 'SquareIcon',
  'stop.fill': 'SquareIcon',
  'stop.circle': 'StopCircleIcon',
  'play.rectangle': 'Presentation01Icon',
  'play.square.stack': 'PlayIcon',
  'av.remote': 'RemoteControlIcon',
  'mic': 'Mic01Icon',
  'mic.fill': 'Mic01Icon',
  'waveform': 'AudioWave01Icon',
  'film': 'Video01Icon',
  'rectangle': screen,
  'rectangle.fill': screenFilled,

  // Places and Work's things
  'house': 'Home01Icon',
  'tray': 'InboxIcon',
  'briefcase': 'Briefcase01Icon',
  'envelope': 'Mail01Icon',
  'envelope.open': 'MailOpen01Icon',
  'envelope.badge': 'Mail01Icon',
  'calendar': 'Calendar03Icon',
  'calendar.badge.exclamationmark': 'CalendarRemove01Icon',
  'camera': 'Camera01Icon',
  'newspaper': 'News01Icon',
  'chart.bar.doc.horizontal': 'CalendarCheckIn01Icon',
  'dollarsign.circle': 'ReceiptIcon',
  'list.clipboard': 'CheckListIcon',
  'list.bullet.clipboard': 'ClipboardListIcon',
  'list.bullet.rectangle': 'CheckListIcon',
  'list.bullet': 'LeftToRightListBulletIcon',
  'list.number': 'LeftToRightListNumberIcon',
  // The hosted editor's format row (Work/Items/HostedItemView.swift), the desktop's own (work/icons.tsx).
  'bold': 'TextBoldIcon',
  'italic': 'TextItalicIcon',
  'note.text': 'Note01Icon',
  'square.stack': 'Briefcase01Icon',
  'square.stack.3d.up': 'Briefcase01Icon',
  'rectangle.split.3x1': 'KanbanIcon',
  'square.grid.2x2': 'GridViewIcon',
  'gamecontroller': 'GameController01Icon',
  'safari': 'SafariIcon',
  'globe': 'GlobeIcon',
  'cloud': 'CloudIcon',

  // Files
  'folder': 'Folder01Icon',
  'doc': 'File01Icon',
  'doc.text': 'FileTextIcon',
  'doc.badge.plus': 'FilePlusCornerIcon',
  'doc.plaintext': 'Txt01Icon',
  'doc.richtext': 'Pdf01Icon',
  'doc.viewfinder': 'ScanIcon',
  'doc.text.viewfinder': 'ScanTextIcon',
  'tablecells': 'Xls01Icon',
  'rectangle.on.rectangle': 'Presentation01Icon',
  'photo': 'Image01Icon',
  'photo.on.rectangle': 'Image02Icon',
  'externaldrive': 'HardDriveIcon',
  'shippingbox': 'Package01Icon',

  // Computers
  'desktopcomputer': 'ComputerIcon',
  'laptopcomputer': 'LaptopIcon',
  'iphone': 'SmartPhone01Icon',
  'macwindow': 'AppWindowIcon',
  'server.rack': 'ServerStack01Icon',
  'cpu': 'CpuIcon',
  'network': 'ElectricPlugsIcon',
  'qrcode': 'QrCodeIcon',
  'terminal': 'ComputerTerminal01Icon',
  'cursorarrow.rays': 'CursorInWindowIcon',
  'gauge.with.dots.needle.33percent': 'DashboardSpeed01Icon',
  'bucket': bucket,
}

/**
 * Drawings the desktop has and no old symbol name reaches: one SF name stood for two things
 * (`arrow.triangle.branch` was a branch and the orchestrate type), or the phone drew the thing
 * by hand. A key is ours, `tc.` first, and becomes an `Icon` case like any other.
 */
export const IOS_ICON_EXTRAS: Record<string, Drawing> = {
  // Thread types (threadTypes.ts) and agent roles
  'tc.type.orchestrate': 'GitForkIcon',
  'tc.agent.bot': 'BotIcon',
  // The status table (components/ui/status.tsx)
  'tc.status.needs-you': ringDot,
  'tc.status.plan-ready': 'FileTextIcon',
  // Hosts
  'tc.host.github': 'GithubIcon',
  'tc.host.gitlab': 'GitlabIcon',
  'tc.host.cloud': 'CloudServerIcon',
  // Places
  'tc.outbox': 'InboxUploadIcon',
  'tc.review': 'CalendarCheckIn01Icon',
  'tc.skill': slashSquare,
  'tc.addon': 'ElectricPlugsIcon',
  'tc.lifeos': lifeos,
  // Work's kinds (work/icons.tsx)
  'tc.kind.doc': 'Doc01Icon',
  'tc.kind.sheet': 'Xls01Icon',
  'tc.kind.slides': 'Presentation01Icon',
  'tc.kind.pdf': 'Pdf01Icon',
  'tc.kind.media': 'Image01Icon',
  'tc.kind.video': 'Video01Icon',
  'tc.kind.dashboard': 'DashboardSquare01Icon',
  'tc.kind.task': 'TaskDone01Icon',
  'tc.kind.task-add': 'TaskAdd01Icon',
  'tc.kind.person': 'UserIcon',
  'tc.kind.card': 'KanbanIcon',
  'tc.kind.selection': 'TextSelectionIcon',
  'tc.kind.chat': 'Message01Icon',
  'tc.kind.channel': 'HashtagIcon',
  'tc.kind.receipt': 'ReceiptIcon',
  'tc.kind.template': 'Layers01Icon',
  'tc.kind.routine': 'Clock01Icon',
  // Verbs the desktop names that the phone spelled with a near symbol
  'tc.attach': 'Attachment01Icon',
  'tc.mention': 'AtIcon',
  'tc.export': 'FileExportIcon',
  'tc.upload': 'Upload01Icon',
  'tc.move': 'FolderTransferIcon',
  'tc.folder-add': 'FolderAddIcon',
  'tc.folder-open': 'FolderOpenIcon',
  'tc.external': 'LinkSquare02Icon',
  'tc.expand': 'ArrowExpand01Icon',
  'tc.sidebar.trailing': 'SidebarRight01Icon',
  'tc.minus': 'MinusSignIcon',
  'tc.arrow.left': 'ArrowLeft02Icon',
  'tc.arrow.right': 'ArrowRight02Icon',
}

/**
 * Symbol names that stay SF Symbols, each for its reason. The look guard
 * (scripts/ios-look-guard.test.ts) allows `systemName` for these alone.
 */
export const IOS_SYSTEM_SYMBOLS: Record<string, string> = {
  'keyboard.chevron.compact.down': "the keyboard's own dismiss key, drawn as iOS draws it",
}

/** A dotted name as a Swift case: `arrow.up.doc` is `arrowUpDoc`, `tc.kind.task-add` is `tcKindTaskAdd`. */
export function swiftCase(name: string): string {
  const parts = name.split(/[.\-]/).filter(Boolean)
  const id = parts.map((p, i) => (i === 0 ? p : p[0].toUpperCase() + p.slice(1))).join('')
  return SWIFT_KEYWORDS.has(id) ? `\`${id}\`` : /^[0-9]/.test(id) ? `_${id}` : id
}
const SWIFT_KEYWORDS = new Set(['repeat', 'case', 'switch', 'default', 'in', 'is', 'as', 'do', 'for', 'if', 'else', 'let', 'var', 'func', 'return', 'true', 'false', 'nil', 'self', 'super', 'init', 'class', 'struct', 'enum', 'protocol', 'extension', 'import', 'where', 'while', 'break', 'continue', 'throw', 'try', 'catch', 'guard', 'defer', 'operator', 'subscript', 'static', 'public', 'private', 'internal', 'open', 'any', 'some', 'Type', 'Self'])

/** Every drawn name: the old symbol names, then ours. */
export function allIcons(): [name: string, drawing: Drawing][] {
  return [...Object.entries(IOS_ICONS), ...Object.entries(IOS_ICON_EXTRAS)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
}
