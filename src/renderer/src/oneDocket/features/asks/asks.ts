// A look's made-up data: what he asked for, each ask one line. Nothing here is read by the app.
import type { ThreadState } from '../../../components/ui/status'

export type AskState = 'heard' | 'building' | 'review' | 'shipped' | 'dropped'
export const STATES: readonly AskState[] = ['heard', 'building', 'review', 'shipped', 'dropped']
export const OPEN: readonly AskState[] = ['heard', 'building', 'review']

/** An ask's state on the one status map: the glyph and tone of the thread state it stands nearest. */
export const STATE_MARK: Record<AskState, { state: ThreadState; word: string }> = {
  heard: { state: 'queued', word: 'Heard' },
  building: { state: 'working', word: 'Building' },
  review: { state: 'watching', word: 'In review' },
  shipped: { state: 'done', word: 'Shipped' },
  dropped: { state: 'stopped', word: 'Dropped' }
}

export type Shot = 'cards' | 'footer' | 'badge' | 'dates' | 'spinner' | 'drawer' | 'banner' | 'tags' | 'rows' | 'menu' | 'labels' | 'hours'
export type ThreadKind = 'master' | 'implementation' | 'chat' | 'planning'
export type Thread = { title: string; kind: ThreadKind; state: ThreadState; detail?: string }

/** One time he said it, or what happened to the ask between two of them. */
export type Step =
  | { said: string; at: string; to: string; capture?: Shot }
  | { shipped: string; at: string }
  | { wrong: true; at: string }

export type Ask = {
  id: string
  words: string
  workspace: 'Garden' | 'Museum' | 'Press'
  project: string
  thread: Thread
  state: AskState
  /** the release it shipped in, or the one it came back from */
  release?: string
  why?: string
  times: number
  since: string
  proof?: Shot
  capture?: boolean
  review?: number
  fresh?: boolean
  trail?: Step[]
}

export type Release = { name: string; day: string; workspace: Ask['workspace'] }
export const RELEASES: Release[] = [
  { name: '1.0.540', day: 'Dec 18', workspace: 'Garden' },
  { name: '2.8.1', day: 'Dec 17', workspace: 'Museum' },
  { name: '1.0.539', day: 'Dec 16', workspace: 'Garden' },
  { name: '0.9.4', day: 'Dec 15', workspace: 'Press' },
  { name: '1.0.538', day: 'Dec 13', workspace: 'Garden' }
]

const build = (title: string, state: ThreadState = 'done', detail?: string): Thread => ({ title, kind: 'implementation', state, detail })
const master = (title: string, state: ThreadState = 'working', detail?: string): Thread => ({ title, kind: 'master', state, detail })
const POLISH = 'Catalog polish'

export const GARDEN: Ask[] = [
  {
    id: 'checkout', words: 'Checkout says “Something went wrong” with a full basket', workspace: 'Garden', project: 'Storefront',
    thread: master(POLISH, 'working', 'Waiting on 3 of 7 threads'), state: 'heard', times: 4, since: 'Dec 3', release: '1.0.539',
    trail: [
      { said: 'checkout just says something went wrong when the basket is full. fix it', at: 'Dec 3, 9:12 AM', to: 'Fix the storefront bugs' },
      { shipped: '1.0.537', at: 'Dec 11' },
      { said: 'It still says the exact same error', at: 'Dec 11, 6:40 PM', to: 'Fix the storefront bugs' },
      { shipped: '1.0.539', at: 'Dec 16' },
      { said: 'nothing has changed. full basket, same error', at: 'Dec 16, 8:05 PM', to: POLISH },
      { said: 'I dont see any of the changes I asked for. checkout is still broken', at: 'Today, 2:14 PM', to: POLISH }
    ]
  },
  { id: 'edit-name', words: 'Let me edit a plant’s name from the list', workspace: 'Garden', project: 'Storefront', thread: master(POLISH, 'working'), state: 'heard', times: 1, since: 'Today' },
  {
    id: 'banner', words: 'Too much space above the season banner', workspace: 'Garden', project: 'Storefront', thread: master(POLISH, 'working'), state: 'heard', times: 1, since: 'Today', capture: true, proof: 'banner',
    trail: [{ said: 'way too much space here', at: 'Today, 1:52 PM', to: POLISH, capture: 'banner' }]
  },
  { id: 'search', words: 'Search loses focus after one letter', workspace: 'Garden', project: 'Storefront', thread: build('Fix the search field’s focus', 'working', 'Editing SearchField.tsx'), state: 'building', times: 3, since: 'Dec 8', release: '1.0.538' },
  { id: 'sow', words: 'Seed packets: show the sow-by month', workspace: 'Garden', project: 'Storefront', thread: build('Add sow-by to seed packets', 'working', 'Running the packet tests'), state: 'building', times: 1, since: 'Dec 17' },
  { id: 'hours', words: 'Pickup hours on the order page, not in a tooltip', workspace: 'Garden', project: 'Orders', thread: build('Show pickup hours on an order', 'working'), state: 'building', times: 1, since: 'Dec 17' },
  { id: 'tags', words: 'Price tags are unreadable in dark mode', workspace: 'Garden', project: 'Storefront', thread: build('Fix dark price tags', 'watching', 'Waiting on Review the price tags'), state: 'review', times: 2, since: 'Dec 12', release: '1.0.539', proof: 'tags', review: 8 },
  { id: 'rows', words: 'Order rows: put the date on the right', workspace: 'Garden', project: 'Orders', thread: build('Lay out the order rows', 'watching', 'Waiting on Review the order rows'), state: 'review', times: 1, since: 'Dec 16', proof: 'rows' },
  {
    id: 'cards', words: 'Plant cards should all be the same height', workspace: 'Garden', project: 'Storefront', thread: build('Even out the catalog grid'), state: 'shipped', release: '1.0.540', times: 2, since: 'Dec 9', proof: 'cards', review: 9,
    trail: [
      { said: 'the plant cards are all different heights, make them the same', at: 'Dec 9, 9:41 AM', to: POLISH },
      { shipped: '1.0.538', at: 'Dec 13' },
      { said: 'plant cards are STILL different heights. nothing has changed', at: 'Dec 14, 8:02 PM', to: POLISH }
    ]
  },
  { id: 'save', words: 'Move Save to the right of the footer', workspace: 'Garden', project: 'Storefront', thread: build('Tidy the edit dialog’s footer'), state: 'shipped', release: '1.0.540', times: 1, since: 'Dec 15', proof: 'footer', review: 9 },
  { id: 'dates', words: 'Don’t show the delivery date twice on an order', workspace: 'Garden', project: 'Orders', thread: build('Lay out the order rows'), state: 'shipped', release: '1.0.540', times: 1, since: 'Dec 15', proof: 'dates', review: 10 },
  { id: 'labels', words: 'Shorter labels on the filter bar', workspace: 'Garden', project: 'Storefront', thread: build('Trim the filter bar'), state: 'shipped', release: '1.0.540', times: 1, since: 'Dec 16', proof: 'labels', review: 9 },
  { id: 'badge', words: 'Remove the badge next to the page title', workspace: 'Garden', project: 'Storefront', thread: build('Trim the filter bar'), state: 'shipped', release: '1.0.539', times: 2, since: 'Dec 6', proof: 'badge', review: 9 },
  { id: 'spinner', words: 'Show a spinner while the basket loads', workspace: 'Garden', project: 'Storefront', thread: build('Add loading states to the basket'), state: 'shipped', release: '1.0.539', times: 1, since: 'Dec 12', proof: 'spinner', review: 9 },
  { id: 'drawer', words: 'Edit an order in a drawer, not a new page', workspace: 'Garden', project: 'Orders', thread: build('Move order editing to a drawer'), state: 'shipped', release: '1.0.538', times: 1, since: 'Dec 8', proof: 'drawer', review: 10 },
  { id: 'sort', words: 'Bring back the old sort menu', workspace: 'Garden', project: 'Storefront', thread: master(POLISH, 'working'), state: 'dropped', why: 'You asked for price first on Dec 12', times: 1, since: 'Dec 10' },
  { id: 'glow', words: 'Glow on the featured plant', workspace: 'Garden', project: 'Storefront', thread: master(POLISH, 'working'), state: 'dropped', why: 'You said no glows on Dec 9', times: 1, since: 'Dec 7' }
]

export const OTHERS: Ask[] = [
  { id: 'm-map', words: 'Floor plan pins drift when I zoom', workspace: 'Museum', project: 'Visitor guide', thread: build('Pin the floor plan markers', 'working', 'Editing FloorMap.tsx'), state: 'building', times: 3, since: 'Dec 5', release: '2.8.0' },
  { id: 'm-ticket', words: 'Ticket page: one price, no “from”', workspace: 'Museum', project: 'Tickets', thread: master('Winter exhibition', 'working'), state: 'heard', times: 1, since: 'Dec 18' },
  { id: 'm-labels', words: 'Exhibit labels cut off on a phone', workspace: 'Museum', project: 'Visitor guide', thread: build('Wrap the exhibit labels'), state: 'shipped', release: '2.8.1', times: 2, since: 'Dec 10', proof: 'labels', review: 9 },
  { id: 'm-hours', words: 'Opening hours at the top of every page', workspace: 'Museum', project: 'Visitor guide', thread: build('Add hours to the page head'), state: 'shipped', release: '2.8.1', times: 1, since: 'Dec 14', proof: 'hours', review: 9 },
  { id: 'p-margin', words: 'Page proofs: show the print margins', workspace: 'Press', project: 'Layout', thread: build('Draw the print margins', 'watching', 'Waiting on Review the margins'), state: 'review', times: 1, since: 'Dec 16', proof: 'rows' },
  { id: 'p-cover', words: 'Cover preview is blurry until I resize', workspace: 'Press', project: 'Layout', thread: master('Spring list', 'working'), state: 'heard', times: 2, since: 'Dec 11', release: '0.9.4' },
  { id: 'p-index', words: 'Keep my place in the index after a save', workspace: 'Press', project: 'Layout', thread: build('Hold the index scroll'), state: 'shipped', release: '0.9.4', times: 1, since: 'Dec 9', proof: 'rows', review: 9 }
]

/** Fourteen notes typed into one message: eleven new lines, three that joined a line he already had. */
export const BURST_NOTES: { words: string; joins?: { id: string; times: number } }[] = [
  { words: 'Checkout says “Something went wrong” with a full basket', joins: { id: 'checkout', times: 4 } },
  { words: 'Search loses focus after one letter', joins: { id: 'search', times: 3 } },
  { words: 'Plant cards should all be the same height', joins: { id: 'cards', times: 3 } },
  { words: 'Basket count on the tab' },
  { words: 'Photos load top to bottom, not all at once' },
  { words: 'Round prices to the cent everywhere' },
  { words: 'Bigger tap area on the quantity buttons' },
  { words: 'Say “Out of season”, not “Unavailable”' },
  { words: 'Keep the filter when I go back from a plant' },
  { words: 'Order number at the top of the receipt' },
  { words: 'One column of plants on a phone' },
  { words: 'Stop the banner from moving on load' },
  { words: 'Sort seeds by sow-by month' },
  { words: 'Gift note field on the last step' }
]

const fresh = (words: string, index: number): Ask => ({
  id: 'burst-' + index, words, workspace: 'Garden', project: 'Storefront', thread: master(POLISH, 'working', 'Starting 4 threads'),
  state: 'heard', times: 1, since: 'Today', fresh: true
})

/** Garden's asks a minute after the fourteen: the three he repeated are back at the top of their state, said again. */
export function afterBurst(): Ask[] {
  const again = new Map(BURST_NOTES.flatMap(note => (note.joins ? [[note.joins.id, note.joins.times] as const] : [])))
  const kept = GARDEN.map(ask => {
    const times = again.get(ask.id)
    if (!times) return ask
    return ask.state === 'shipped'
      ? { ...ask, state: 'heard' as const, times, fresh: true, thread: master(POLISH, 'working') }
      : { ...ask, times, fresh: true }
  })
  return [...kept, ...BURST_NOTES.filter(note => !note.joins).map((note, index) => fresh(note.words, index))]
}

/** The same asks after Still wrong on the plant cards: back with the thread that built it. */
export function afterWrong(): Ask[] {
  return GARDEN.map(ask =>
    ask.id !== 'cards' ? ask : {
      ...ask, state: 'building' as const, times: 3, fresh: true,
      thread: build('Even out the catalog grid', 'working', 'Reading the catalog grid'),
      trail: [...(ask.trail ?? []), { shipped: '1.0.540', at: 'Dec 18' }, { wrong: true as const, at: 'Today, 2:31 PM' }]
    })
}

const newest = (release = ''): number => -RELEASES.findIndex(each => each.name === release)

/** A state's asks: what just came in first, a shipped one by its release, then the most repeated. */
export const byState = (asks: Ask[], state: AskState): Ask[] =>
  asks
    .filter(ask => ask.state === state)
    .sort((a, b) => Number(!!b.fresh) - Number(!!a.fresh) || (state === 'shipped' ? newest(b.release) - newest(a.release) : 0) || b.times - a.times)

export const timesWords = (times: number): string => (times < 2 ? '' : times === 2 ? 'Twice' : times + ' times')
