import { describe, expect, it } from 'vitest'
import { runningStep } from './batchStatus'
import type { BatchStep } from './contract-batch'

const step = (kind: BatchStep['kind'], status: BatchStep['status'], startedAt?: number) => ({ name: kind[0]!.toUpperCase() + kind.slice(1), kind, status, at: 1, ...(startedAt ? { startedAt } : {}) })

describe('the step a line names as running', () => {
  it('is the first that runs, and the publish and the deploy as one while both do', () => {
    expect(runningStep([step('gate', 'passed'), step('release', 'pending')])).toBeNull()
    expect(runningStep([step('gate', 'running', 5), step('release', 'pending')])).toMatchObject({ name: 'Gate', startedAt: 5 })
    expect(runningStep([step('publish', 'running', 9), step('deploy', 'running', 7)])).toMatchObject({ name: 'Publish and Deploy', startedAt: 7 })
    expect(runningStep([step('publish', 'passed'), step('deploy', 'running', 7)])).toMatchObject({ name: 'Deploy' })
    // The land step is open from the first landing: it keeps the line, as before.
    expect(runningStep([step('land', 'running', 1), step('publish', 'running', 9), step('deploy', 'running', 9)])).toMatchObject({ name: 'Land' })
  })
})
