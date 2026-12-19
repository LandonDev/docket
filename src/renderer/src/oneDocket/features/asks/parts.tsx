import { readFileSync } from 'node:fs'
import type { ReactNode } from 'react'
import { Activity, ArrowUp, Blocks, ChevronDown, ChevronLeft, ChevronRight, Inbox, Layers, MessageMultiple, Plus, Search, Settings, Workflow, X } from '../../../chrome/icons'
import { DialogFooter } from '../../../chrome/ConfirmDialog'
import { Modal, ModalBody } from '../../../chrome/Modal'
import { IconButton } from '../../../chrome/TitleBar'
import { WorkspaceGlyph, workspaceLook } from '../../../chrome/WorkspaceGlyph'
import { Button } from '../../../components/ui/button'
import { Input } from '../../../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select'
import { StatusMark } from '../../../components/ui/status'
import { cn } from '../../../lib/cn'
import { TypeGlyph } from '../../../surfaces/threads/TypeGlyph'
import { TabContents } from '../../frame/WorkspaceRow'
import type { Row } from '../../frame/rows'
import { afterBurst, afterWrong, BURST_NOTES, GARDEN, OTHERS, STATE_MARK, type Ask, type Step, type Thread } from './asks'
import { Picture } from './Picture'

// The preview's fresh app stylesheet omits feature sheets loaded by the renderer.
const frame = readFileSync(new URL('../../frame/frame.css', import.meta.url), 'utf8')

export const SCENES = [
  ['list', 'One workspace'],
  ['all', 'All workspaces'],
  ['open', 'An ask, opened'],
  ['said', 'Asks from a message'],
  ['fix', 'Fix the split'],
  ['wrong', 'Still wrong'],
  ['burst-said', 'Fourteen in one message'],
  ['burst', 'Fourteen, a minute on'],
  ['empty', 'Nothing asked yet']
] as const
export type Scene = (typeof SCENES)[number][0]

// One page holds every scene of a look: the address's hash picks the one on screen, the frame's
// colour scheme (or ?theme=) picks the theme, and ?bare leaves the scene strip out of a picture.
const PAGE_CSS = `
body { padding: 0 !important; }
main { width: auto !important; }
.preview-themes, .preview-label { display: none !important; }
.preview-fixture { display: none; margin: 0 !important; }
.preview-fixture.on { display: block; }
html.bare .look-bar { display: none; }
.look-bar, .look-quiet { scrollbar-width: none; }
`
const PAGE_JS = `(function(){var q=new URLSearchParams(location.search),t=q.get('theme'),d=document.documentElement,m=matchMedia('(prefers-color-scheme: light)');
var light=t?t==='light':m.matches;d.classList.toggle('theme-light',light);d.style.colorScheme=light?'light':'dark';
if(q.has('bare')){d.classList.add('bare');document.body.classList.add('preview-shot')}
if(window.__look)return;window.__look=1;
function show(){var s=document.getElementById(location.hash.slice(1)),all=document.querySelectorAll('.preview-fixture'),on=s?s.closest('.preview-fixture'):all[0];
for(var i=0;i<all.length;i++)all[i].classList.toggle('on',all[i]===on)}
document.addEventListener('DOMContentLoaded',show);addEventListener('hashchange',show);
document.addEventListener('click',function(e){var g=e.target.closest&&e.target.closest('[data-go]');if(g)location.hash=g.getAttribute('data-go')});
m.addEventListener('change',function(){location.reload()})})()`

const tab = (label: string, count = 0, running = 0): Row => ({ key: `code:preview:${label}`, label, glyph: 'code:preview:' + label, offline: false, count, running }) as Row
const TABS = [tab('Garden', 2, 3), tab('Museum', 0, 1), tab('Press')]

function Tab({ row, active }: { row: Row; active: boolean }) {
  return (
    <Button variant="ghost" size="sm" className="one-choice relative" aria-current={active || undefined}>
      <TabContents row={row} titleRef={() => {}} />
    </Button>
  )
}

/** The window's top row, as oneDocket/frame/Frame.tsx lays it out. */
function TopRow({ active, overview }: { active: string | null; overview: boolean }) {
  return (
    <div className="relative shrink-0 bg-sidebar text-[13px]">
      <header className="one-top flex min-h-10 min-w-0 select-none items-center gap-3 border-b border-border px-2">
        <div aria-hidden className="flex w-[62px] shrink-0 items-center gap-2 ps-1.5">
          {[0, 1, 2].map(dot => <span key={dot} className="size-3 rounded-full bg-foreground/15" />)}
        </div>
        <div className="one-leading flex shrink-0 items-center gap-1">
          <IconButton label="Back"><ChevronLeft /></IconButton>
          <div className="one-wide"><IconButton label="Show activity"><Activity /></IconButton></div>
        </div>
        <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
          <Button variant="ghost" size="sm" className="one-choice one-chats">
            <MessageMultiple aria-hidden className="size-4" />
            <span className="one-name" data-label="Chats">Chats</span>
          </Button>
          {TABS.map((row, index) => <span key={row.label} className={index ? 'contents max-[760px]:hidden' : 'contents'}><Tab row={row} active={row.label === active} /></span>)}
          <Button variant="ghost" size="sm" className="one-more text-muted-foreground tabular-nums min-[761px]:hidden">+2<ChevronDown aria-hidden className="one-chev" /></Button>
        </nav>
        <div className="flex items-center gap-1 max-[760px]:contents">
          <div className="one-wide flex items-center gap-1"><IconButton label="Inbox"><Inbox /></IconButton></div>
          <div className="one-tools flex items-center gap-1">
            <Button size="sm" variant="ghost" aria-label="Pages" className="one-pages"><Blocks /><span>Pages</span></Button>
            <Button size="sm" variant="ghost" className="one-choice ms-auto" aria-current={overview || undefined}>
              <Layers /><span className="one-name" data-label="Overview">Overview</span>
            </Button>
            <div className="one-wide"><IconButton label="Settings"><Settings /></IconButton></div>
          </div>
          <div className="one-actions flex items-center gap-1">
            <IconButton label="Search"><Search /></IconButton>
            <IconButton label="New thread"><Plus /></IconButton>
          </div>
        </div>
      </header>
    </div>
  )
}

/** A look's own strip over the window, never part of the design: which look this is, and its scenes. */
function LookBar({ look, scene }: { look: string; scene: Scene }) {
  return (
    <nav aria-label="Scenes" className="look-bar flex h-8 shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-sidebar px-2">
      <span className="me-2 shrink-0 text-xs font-medium text-muted-foreground">{look}</span>
      {SCENES.map(([id, label]) => (
        <Button key={id} variant="ghost" size="xs" data-go={id} aria-pressed={id === scene}
          className="text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground">
          {label}
        </Button>
      ))}
    </nav>
  )
}

/** One scene: the window at the size of the frame it is shown in. */
export function Shell({ look, scene, tab: active = null, children }: { look: string; scene: Scene; tab?: string | null; children: ReactNode }) {
  return (
    <div id={scene} data-preview-stage="" className="look-scene one-window flex h-dvh min-w-0 flex-col overflow-hidden bg-background text-[13px]/5 text-foreground">
      <style>{frame + PAGE_CSS}</style>
      <script dangerouslySetInnerHTML={{ __html: PAGE_JS }} />
      <LookBar look={look} scene={scene} />
      <TopRow active={active} overview={active === null} />
      <div className="flex min-h-0 min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** Overview's head on its Asks view: the view, whose asks, the one filter and the search. */
export function AsksHead({ scope, again, children }: { scope: string; again: number; children?: ReactNode }) {
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2">
      <h2 className="sr-only">Overview</h2>
      <Select value="Asks">
        <SelectTrigger aria-label="View" size="sm"><SelectValue>Asks</SelectValue></SelectTrigger>
        <SelectContent>
          {['Workspaces', 'Catch-up', 'Timeline', 'Inspector', 'Asks'].map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
        </SelectContent>
      </Select>
      <Select value={scope}>
        <SelectTrigger aria-label="Workspace" size="sm" className="min-w-0 max-w-52"><SelectValue>{scope}</SelectValue></SelectTrigger>
        <SelectContent>
          {['All workspaces', 'Garden', 'Museum', 'Press'].map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
        </SelectContent>
      </Select>
      {again > 0 && (
        <Button size="sm" variant="ghost" aria-pressed={false} className="gap-1 px-2 text-muted-foreground">
          Asked again<span className="tabular-nums">{again}</span>
        </Button>
      )}
      {children}
      <Input type="search" aria-label="Find an ask" placeholder="Find an ask" className="ms-auto h-7 w-[min(34%,400px)] max-sm:order-last max-sm:w-full" />
    </header>
  )
}

/** An ask's state: the one status mark, with the ask's own word. */
export function AskMark({ ask, detail, word = true, className }: { ask: Ask; detail?: ReactNode; word?: boolean; className?: string }) {
  const mark = STATE_MARK[ask.state]
  return <StatusMark state={mark.state} still word={word ? mark.word : false} detail={detail} className={className} />
}

export function ThreadName({ thread, className }: { thread: Thread; className?: string }) {
  return (
    <span className={cn('flex min-w-0 items-center gap-1.5', className)}>
      {thread.kind === 'master'
        ? <Workflow aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        : <TypeGlyph type={thread.kind} className="size-3.5" />}
      <span className="truncate">{thread.title}</span>
    </span>
  )
}

export function Place({ ask, project = false, className }: { ask: Ask; project?: boolean; className?: string }) {
  const key = 'code:preview:' + ask.workspace
  return (
    <span className={cn('flex min-w-0 items-center gap-1.5', className)}>
      <WorkspaceGlyph {...workspaceLook(key)} projectKey={key} className="size-3.5 shrink-0" />
      <span className="truncate">{ask.workspace}{project ? ', ' + ask.project : ''}</span>
    </span>
  )
}

/** The picture a line carries: what he pointed at, or the screen after the change. */
export function Thumb({ ask, className }: { ask: Ask; className?: string }) {
  if (!ask.proof) return null
  return <Picture shot={ask.proof} after={!ask.capture} mark={ask.capture} className={cn('rounded-sm', className)} />
}

const detailOf = (ask: Ask): string | undefined =>
  ask.state === 'shipped' ? `in ${ask.release}`
    : ask.state === 'dropped' ? ask.why
      : ask.release ? `still wrong after ${ask.release}` : undefined

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-xs/7 text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  )
}

function TrailStep({ step }: { step: Step }) {
  if ('shipped' in step) return <li><StatusMark state="done" word="Shipped" detail={`in ${step.shipped}, ${step.at}`} /></li>
  if ('wrong' in step) return <li><StatusMark state="failed" word="Still wrong" detail={step.at} /></li>
  return (
    <li className="flex flex-col items-start gap-1">
      <div className="flex min-w-0 max-w-full items-baseline gap-1 text-xs text-muted-foreground">
        <span className="shrink-0 tabular-nums">{step.at}, to</span>
        <Button variant="link" size="xs" className="h-4 min-w-0 shrink px-0 font-normal"><span className="truncate">{step.to}</span></Button>
      </div>
      {step.capture ? <Picture shot={step.capture} mark className="max-w-64" /> : null}
      <p className="w-fit max-w-full rounded-xl bg-card px-3 py-2 text-[13px]/5 text-pretty">{step.said}</p>
    </li>
  )
}

/**
 * One ask, opened: his words, where it stands, the pictures, the thread that has it, the review, and every
 * time he said it. `wrong` is the moment after Still wrong: back with its thread, a field for what is wrong.
 */
export function AskDetail({ ask, place = false, wrong = false, heading = true }: { ask: Ask; place?: boolean; wrong?: boolean; heading?: boolean }) {
  const said = (ask.trail ?? [{ said: ask.words, at: ask.since, to: ask.thread.title }])
  const shots = ask.proof && !ask.capture
  return (
    <article className="flex min-w-0 flex-col gap-5">
      <header className="flex flex-col gap-2">
        {heading && <h3 className="text-base/6 font-semibold tracking-[-0.01em] text-pretty">{ask.words}</h3>}
        <div className="flex min-h-7 items-center gap-2">
          <AskMark ask={ask} detail={detailOf(ask)} className="text-[13px]" />
          {ask.state === 'shipped' && <Button size="sm" variant="secondary" data-go="wrong" className="ms-auto">Still wrong</Button>}
        </div>
        {wrong && (
          <div className="flex gap-2">
            <Input aria-label="What is still wrong" placeholder="Say what is still wrong" />
            <Button variant="secondary">Send</Button>
          </div>
        )}
      </header>
      {shots && ask.proof ? (
        <div className="grid grid-cols-2 gap-3">
          {[false, true].map(after => (
            <figure key={String(after)} className="flex flex-col gap-1.5">
              <Picture shot={ask.proof!} after={after} />
              <figcaption className="text-xs text-muted-foreground">{after ? 'After' : 'Before'}</figcaption>
            </figure>
          ))}
        </div>
      ) : null}
      <dl className="grid grid-cols-[4.75rem_minmax(0,1fr)] gap-x-2 gap-y-1">
        <Fact label="Thread">
          <Button variant="ghost" size="sm" className="-ms-2.5 max-w-full min-w-0 shrink justify-start font-normal">
            <ThreadName thread={ask.thread} />
          </Button>
          <StatusMark state={ask.thread.state} detail={ask.thread.detail} className="flex" />
        </Fact>
        {ask.review ? <Fact label="Review"><span className="leading-7 tabular-nums">{ask.review} of 10</span></Fact> : null}
        <Fact label={place ? 'Place' : 'Project'}>
          <span className="flex min-h-7 min-w-0 items-center gap-1">
            {place ? <Place ask={ask} project /> : <span className="truncate">{ask.project}</span>}
          </span>
        </Fact>
      </dl>
      <section className="flex flex-col gap-3">
        <h4 className="text-xs font-medium text-muted-foreground">You said</h4>
        <ol className="flex flex-col gap-3">{said.map((step, index) => <TrailStep key={index} step={step} />)}</ol>
      </section>
    </article>
  )
}

/** A pane's return line in a narrow window: the way back to the list. */
export function ReturnLine({ label = 'Asks' }: { label?: string }) {
  return (
    <div className="flex h-9 shrink-0 items-center border-b border-border px-1">
      <Button variant="ghost" size="sm" data-go="list" className="text-muted-foreground"><ChevronLeft />{label}</Button>
    </div>
  )
}

export type Note = { words: string; joins?: { id: string; times: number } }
const ordinal = (times: number): string => ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth'][times] ?? times + 'th'

/** Under his message: the asks the app read in it, each a line, a repeat joined to the line he already had. */
function AsksUnder({ notes, cap = 8 }: { notes: Note[]; cap?: number }) {
  const again = notes.filter(note => note.joins).length
  const shown = notes.length > cap + 1 ? notes.slice(0, cap) : notes
  return (
    <div className="flex flex-col">
      <div className="flex h-7 items-center gap-2 text-[13px] text-muted-foreground">
        <ChevronRight aria-hidden className="size-3.5 rotate-90" />
        <span><span className="font-medium text-foreground">{notes.length} asks</span>{again ? `, ${again} asked before` : ''}</span>
        <Button variant="ghost" size="xs" data-go="fix" className="ms-auto text-muted-foreground">Fix…</Button>
      </div>
      <ul className="rounded-lg border border-border">
        {shown.map((note, index) => (
          <li key={note.words} className={cn('flex h-8 items-center gap-3 px-3', index && 'border-t border-border')}>
            <span className="min-w-0 flex-1 truncate">{note.words}</span>
            {note.joins && <span className="shrink-0 text-xs font-medium">{ordinal(note.joins.times)} time</span>}
          </li>
        ))}
        {shown.length < notes.length && (
          <li className="border-t border-border px-1">
            <Button variant="ghost" size="sm" className="h-8 w-full justify-start text-muted-foreground">Show {notes.length - shown.length} more</Button>
          </li>
        )}
      </ul>
    </div>
  )
}

/** The dialog behind Fix…: the message, then one row an ask, each his to reword, join, remove or add to. */
function FixDialog({ message, notes }: { message: string; notes: Note[] }) {
  return (
    <Modal title="Asks in this message" size="md" onClose={() => {}}>
      <ModalBody>
        <p className="rounded-xl bg-card px-3 py-2 text-sm/[22px]"><span className="line-clamp-3">{message}</span></p>
        <ul className="flex flex-col gap-2">
          {notes.map(note => (
            <li key={note.words} className="grid grid-cols-[minmax(0,1fr)_10.5rem_auto] items-center gap-2 max-sm:grid-cols-[minmax(0,1fr)_auto]">
              <Input aria-label="Ask" defaultValue={note.words} className="max-sm:col-start-1 max-sm:row-start-1" />
              <Select value={note.joins ? 'joins' : 'new'}>
                <SelectTrigger aria-label="Line" className="w-full min-w-0 max-sm:col-start-1 max-sm:row-start-2">
                  <SelectValue>{note.joins ? 'Joins its line' : 'New line'}</SelectValue>
                </SelectTrigger>
                <SelectContent><SelectItem value="new">New line</SelectItem><SelectItem value="joins">Joins its line</SelectItem></SelectContent>
              </Select>
              <Button variant="ghost" size="icon-sm" aria-label="Not an ask" className="text-muted-foreground max-sm:col-start-2 max-sm:row-start-1"><X /></Button>
            </li>
          ))}
        </ul>
      </ModalBody>
      <DialogFooter onCancel={() => {}} confirmLabel="Save" onConfirm={() => {}} start={<Button variant="ghost" size="sm">Add ask</Button>} />
    </Modal>
  )
}

/** A master's thread, where an ask is made: he sends a message as he always has, and the asks in it are listed under it. */
export function ThreadPane({ message, notes, fix = false, detail }: { message: string; notes: Note[]; fix?: boolean; detail: string }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden">
        <div className="mx-auto flex w-full max-w-[768px] flex-col gap-3 px-4 pb-4">
          <p className="text-sm/[22px] text-pretty">The catalog grid and the edit dialog’s footer are out in 1.0.540. Three threads are still at work on the order page.</p>
          <p className="ms-auto w-fit max-w-[85%] rounded-xl bg-card px-3 py-2 text-sm/[22px] text-pretty">{message}</p>
          <AsksUnder notes={notes} />
          <StatusMark state="working" detail={detail} className="text-[13px]" />
        </div>
      </div>
      <div className="mx-auto w-full max-w-[768px] shrink-0 px-4 pb-4">
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-2">
          <span className="px-1.5 py-1 text-sm/[22px] text-faint-foreground">Message Catalog polish</span>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon-sm" aria-label="Add" className="text-muted-foreground"><Plus /></Button>
            <Button size="icon-sm" aria-label="Send" className="ms-auto" rounded><ArrowUp /></Button>
          </div>
        </div>
      </div>
      {fix && <FixDialog message={message} notes={notes} />}
    </div>
  )
}

export const MESSAGE = 'plant cards are STILL different heights. nothing has changed. also move save to the right of the footer, price tags are unreadable in dark mode, dont show the delivery date twice on an order, and theres way too much space above the season banner'
export const MESSAGE_NOTES: Note[] = [
  { words: 'Plant cards should all be the same height', joins: { id: 'cards', times: 2 } },
  { words: 'Move Save to the right of the footer' },
  { words: 'Price tags are unreadable in dark mode' },
  { words: 'Don’t show the delivery date twice on an order' },
  { words: 'Too much space above the season banner' }
]
export const BURST_MESSAGE = 'I dont see any of the changes I asked for. checkout is still broken, search still drops focus after one letter, plant cards are different heights AGAIN. also: basket count on the tab, photos should load top to bottom, round prices to the cent, bigger tap area on the quantity buttons, say out of season not unavailable, keep the filter when I go back, order number at the top of the receipt, one column on a phone, stop the banner moving on load, sort seeds by sow-by month, gift note on the last step'

/** The scenes every look shares: where an ask is made is the master's thread, whatever the list looks like. */
export function sharedScene(look: string, scene: Scene): ReactNode | null {
  if (scene === 'said' || scene === 'fix') {
    return <Shell look={look} scene={scene} tab="Garden"><ThreadPane message={MESSAGE} notes={MESSAGE_NOTES} fix={scene === 'fix'} detail="Starting 2 threads" /></Shell>
  }
  if (scene === 'burst-said') {
    return <Shell look={look} scene={scene} tab="Garden"><ThreadPane message={BURST_MESSAGE} notes={BURST_NOTES} detail="Starting 4 threads" /></Shell>
  }
  return null
}

/** What each scene lists, and which ask is open in it. */
export function sceneAsks(scene: Scene): { asks: Ask[]; scope: string; open: string; all: boolean } {
  if (scene === 'all') return { asks: [...GARDEN, ...OTHERS], scope: 'All workspaces', open: 'banner', all: true }
  if (scene === 'wrong') return { asks: afterWrong(), scope: 'Garden', open: 'cards', all: false }
  if (scene === 'burst') return { asks: afterBurst(), scope: 'Garden', open: 'checkout', all: false }
  if (scene === 'empty') return { asks: [], scope: 'Garden', open: '', all: false }
  return { asks: GARDEN, scope: 'Garden', open: scene === 'open' ? 'checkout' : 'cards', all: false }
}
