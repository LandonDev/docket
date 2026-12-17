import { kindOf, minutesIn, type StepKind } from './kinds'

/**
 * A staged plan: a task list whose tasks fall in three stages, read by their place in it
 * (docs/agents/etas-briefs.md "The staged plan"). A thread is asked to list its build tasks, then each review
 * round it expects with its fixes, then the landing, each with minutes. `kindOf` reads a task alone; a stage
 * reads where it stands, so "Fixes, round 1 (8m)" is a build by kind and part of the review by stage.
 */
export type Stage = 'build' | 'review' | 'landing'

export interface StagedStep {
  name: string
  /** the kind the track read from its name; read here when absent */
  kind?: StepKind
  /** the minutes it carries now; read from its name when absent */
  minutes?: number | null
}

export interface Staged {
  /** minutes by stage: `review` is the review tasks themselves, `fixes` the others between the first review and the landing */
  build: number
  review: number
  fixes: number
  landing: number
  /** the review rounds the thread expects */
  rounds: number
  tasks: number
}

/** A name that opens the review stage in a list with no review task: a master reviews between its turns, and it lists the fixes alone. */
const OPENS_REVIEW = /\bround\s+\d+\b|\bfindings\b/i
const ROUND = /\bround\s+(\d+)\b|\b(\d+)\s+rounds\b/gi

const kind = (s: StagedStep): StepKind => s.kind ?? kindOf(s.name)

/** Each step's stage, by position: build up to the first review or landing task, review up to the first landing task, landing from there on. */
export function stageOf(steps: readonly StagedStep[]): Stage[] {
  const kinds = steps.map(kind)
  const land = kinds.indexOf('land')
  const end = land < 0 ? steps.length : land
  let review = kinds.slice(0, end).indexOf('review')
  if (review < 0) review = steps.slice(0, end).findIndex((s) => OPENS_REVIEW.test(s.name))
  return steps.map((_, i) => (i >= end ? 'landing' : review >= 0 && i >= review ? 'review' : 'build'))
}

/** The minutes a staged plan gives each stage and the rounds it expects. A task with no minutes counts none. */
export function stagedOf(steps: readonly StagedStep[]): Staged {
  const stages = stageOf(steps)
  const out: Staged = { build: 0, review: 0, fixes: 0, landing: 0, rounds: 0, tasks: steps.length }
  let named = 0
  let reviews = 0
  steps.forEach((s, i) => {
    const minutes = s.minutes === undefined ? (minutesIn(s.name) ?? 0) : (s.minutes ?? 0)
    if (stages[i] === 'build') out.build += minutes
    else if (stages[i] === 'landing') out.landing += minutes
    else {
      const isReview = kind(s) === 'review'
      if (isReview) reviews++
      out[isReview ? 'review' : 'fixes'] += minutes
      for (const m of s.name.matchAll(ROUND)) named = Math.max(named, Number(m[1] ?? m[2]))
    }
  })
  // "Review, 2 rounds (20m)" is one task and two rounds; three review tasks with no number are three.
  out.rounds = Math.min(Math.max(reviews, named), 99)
  return out
}

/** Whether a list is a staged plan at all: it gives minutes and names what comes after the build. */
export const isStaged = (s: Staged): boolean => s.review + s.fixes + s.landing > 0
