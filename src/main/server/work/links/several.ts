import { isAbsolute } from 'node:path'
import { z } from 'zod'
import type { WorkTool } from '../modules'

/**
 * A repo with several jobs (docs/agents/workspace-links.md "A repo with two jobs"): its plain threads have each job's
 * tools, and one call is for one job. A tool takes `job`; a call that names none runs only where what it names (an
 * item of the thread's canvas, a path in a job's folder) says whose it is, and is answered with the jobs otherwise.
 * Pure: ctx.ts `inJob` runs the call as the job this picks.
 */
export interface JobChoice {
  name: string
  /** the job's ids: on this computer, and on the computer that keeps it */
  ids: readonly string[]
  /** its id here where the thread has the job's tools; absent: its reads alone (Purdue, a job he keeps apart, one whose home has not answered) */
  job?: string
}

const listed = (jobs: readonly JobChoice[]): string => jobs.map((j) => `"${j.name}"`).join(', ')

/** Every short single line in a call's arguments, however deep: what may name a thing. A document's own text is never read. */
function* namesIn(value: unknown, depth = 0): Generator<string> {
  if (typeof value === 'string') {
    if (value && value.length <= 1024 && !value.includes('\n')) yield value
  } else if (value && typeof value === 'object' && depth < 5) for (const inner of Object.values(value)) yield* namesIn(inner, depth + 1)
}

/** The jobs the things a call names belong to, by their ids here. `item`: the job an item of a canvas was filed under; `folder`: the job whose folder holds a path. */
export function jobsNamed(args: unknown, look: { item(id: string): string | null; folder(path: string): string | null }): Set<string> {
  const jobs = new Set<string>()
  let left = 400
  for (const name of namesIn(args)) {
    if (left-- <= 0) break
    const job = isAbsolute(name) || /^[A-Za-z]:[\\/]/.test(name) ? look.folder(name) : look.item(name)
    if (job) jobs.add(job)
  }
  return jobs
}

/** The job a call is for, or the words that refuse it: no job named and none told, a job it cannot be for, or things of another job. */
export function pickChoice(tool: string, offered: readonly JobChoice[], all: readonly JobChoice[], named: unknown, told: ReadonlySet<string>): JobChoice | string {
  const nameOf = (id: string): string => all.find((j) => j.job === id)?.name ?? 'another job'
  let picked: JobChoice | undefined
  if (named === undefined || named === null || named === '') {
    if (told.size > 1) return `refused: that names things of ${[...told].map(nameOf).join(' and ')}. One call is for one job.`
    picked = offered.length === 1 ? offered[0] : told.size ? offered.find((j) => j.job === [...told][0]) : undefined
    if (!picked) return `name the job: pass job as one of ${listed(offered)}`
  } else {
    const word = String(named).trim()
    picked = offered.find((j) => j.ids.includes(word)) ?? offered.find((j) => j.name.toLowerCase() === word.toLowerCase())
    if (!picked) {
      const known = all.find((j) => j.ids.includes(word) || j.name.toLowerCase() === word.toLowerCase())
      return known ? `refused: this thread only reads ${known.name}, and ${tool} is not one of its reads there. It is offered for ${listed(offered)}` : `no linked job "${word}"; this repo is linked to ${listed(all)}`
    }
  }
  const other = [...told].find((id) => id !== picked!.job)
  return other ? `refused: that names a thing of ${nameOf(other)}, and this call is for ${picked.name}. One call is for one job.` : picked
}

/** A tool as a thread of several jobs is listed it: with `job`, and the jobs it is offered for. `read`: how it runs for a job the thread only reads. */
export function withJob(tool: WorkTool, offered: readonly JobChoice[], read?: WorkTool['run']): WorkTool {
  const many = offered.length > 1
  const words = many ? `Which job this is for: one of ${listed(offered)}.` : `The job, ${listed(offered)}; it may be left out.`
  const shape = { job: (many ? z.string() : z.string().optional()).describe(words) }
  return {
    ...tool,
    // (a refined object takes no plain `extend`)
    input: (tool.input as z.ZodObject<z.ZodRawShape>).safeExtend(shape),
    jobs: offered,
    run: read ?? (async () => ({ content: [{ type: 'text', text: `name the job: pass job as one of ${listed(offered)}` }], isError: true }))
  }
}
