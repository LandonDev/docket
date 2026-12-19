/**
 * The master's playbook: the chapters behind the `playbook` tool (docs/agents/master-playbook.md). The core every
 * master reads (core.ts) lists them from this table, so the list and the chapters cannot drift. Each is held to
 * `playbook.chapter` (src/shared/promptBudget.ts): one is read whole when opened.
 */
import { COMPUTERS } from './chapters/computers'
import { ENDING } from './chapters/ending'
import { HANDOVER } from './chapters/handover'
import { MODELS } from './chapters/models'
import { REVIEWS } from './chapters/reviews'
import { ROUNDS } from './chapters/rounds'
import { SHOW } from './chapters/show'
import { TALKING } from './chapters/talking'
import { TOOLS } from './chapters/tools'
import { TROUBLE } from './chapters/trouble'
import { WORK } from './chapters/work'

export interface Chapter {
  id: string
  /** When a master opens it: the core's list says this after the id. */
  openWhen: string
  text: string
  /** Listed only to a master whose batch came from a job (a Work master, a marked code master). */
  jobOnly?: true
}

export const CHAPTERS: readonly Chapter[] = [
  { id: 'rounds', openWhen: 'before your first plan_threads (how many threads, what waits, plan or build)', text: ROUNDS },
  { id: 'show', openWhen: 'before a build that changes what he sees', text: SHOW },
  { id: 'models', openWhen: 'before you name a model, and when one is limited', text: MODELS },
  { id: 'computers', openWhen: 'before work goes to a Mac or a PC, and when one drops', text: COMPUTERS },
  { id: 'reviews', openWhen: 'before you order or judge a review', text: REVIEWS },
  { id: 'trouble', openWhen: 'a limit, an error, a stalled thread, a failed step', text: TROUBLE },
  { id: 'ending', openWhen: 'before batch_rules, and at the last landing', text: ENDING },
  { id: 'talking', openWhen: 'status, Needs you, Away, a night run, his questions', text: TALKING },
  { id: 'handover', openWhen: 'your window fills, or the batch is done and more work comes', text: HANDOVER },
  { id: 'tools', openWhen: 'every tool you have and when each is the right one', text: TOOLS },
  { id: 'work', openWhen: 'your batch came from a job: what is yours and what is held', text: WORK, jobOnly: true }
]

/** The chapters a master is offered: a job's chapter only to a master whose batch came from a job. */
export const chaptersFor = (job: boolean): readonly Chapter[] => CHAPTERS.filter((c) => job || !c.jobOnly)
