import { afterEach, describe, expect, it } from 'vitest'
import { fileMakerFor, fileMovedHooks, registerFileMaker, registerFileMoved, type FileMaker } from './hooks'

/** The three registries a kind's pillar fills for Files (hooks.ts): each empty until something registers, each registration with its off. */

const offs: (() => void)[] = []
afterEach(() => {
  for (const off of offs.splice(0)) off()
})
const maker = (forms: FileMaker['forms']): FileMaker => ({ forms, blank: async () => {} })

describe('the makers', () => {
  it('answers none until a kind registers, then only for the forms it names', () => {
    expect(fileMakerFor('document', 'docx')).toBeNull()
    const docx = maker(['docx'])
    offs.push(registerFileMaker('document', docx))
    expect(fileMakerFor('document', 'docx')).toBe(docx)
    expect(fileMakerFor('document', 'tcdoc')).toBeNull()
    expect(fileMakerFor('sheet', 'docx')).toBeNull()
  })

  it('lets a later registration replace the earlier, and an old off never removes the new one', () => {
    const first = maker(['xlsx'])
    const second = maker(['xlsx', 'tcsheet'])
    const offFirst = registerFileMaker('sheet', first)
    offs.push(registerFileMaker('sheet', second))
    offFirst()
    expect(fileMakerFor('sheet', 'tcsheet')).toBe(second)
  })
})

describe('what is re-keyed on a rename', () => {
  it('hands back a list of its own: a hook that registers another while they run does not change this run', () => {
    offs.push(registerFileMoved(() => void offs.push(registerFileMoved(() => {}))))
    const run = fileMovedHooks()
    for (const hook of run) hook({ at: 'thread' }, { at: 'thread' }, { db: null as never, dataDir: '', host: '' })
    expect(run).toHaveLength(1)
    expect(fileMovedHooks()).toHaveLength(2)
  })
})
