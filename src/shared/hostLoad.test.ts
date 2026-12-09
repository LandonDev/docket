import { describe, expect, it } from 'vitest'
import { coresColumn, coresFigure, coresWords, costWeight, ofWords, sizeWords } from './hostLoad'

const GB = 1024 ** 3

describe('load figures in words', () => {
  it('says a size with as many figures as matter', () => {
    expect(sizeWords(84 * GB)).toBe('84 GB')
    expect(sizeWords(2.14 * GB)).toBe('2.1 GB')
    expect(sizeWords(412 * 1024 * 1024)).toBe('412 MB')
    expect(sizeWords(0)).toBe('0 MB')
  })

  it('says used of whole in one unit', () => {
    expect(ofWords(84.4 * GB, 90 * GB)).toBe('84 of 90 GB')
    expect(ofWords(5.26 * GB, 8 * GB)).toBe('5.3 of 8.0 GB')
    expect(ofWords(300 * 1024 * 1024, 512 * 1024 * 1024)).toBe('300 of 512 MB')
  })

  it('says cores', () => {
    expect(coresFigure(19.84)).toBe('19.8')
    expect(coresFigure(0.02)).toBe('0')
    expect(coresFigure(128.4)).toBe('128')
    expect(coresWords(1)).toBe('1 core')
    expect(coresWords(1.8)).toBe('1.8 cores')
    expect(coresWords(0)).toBe('0 cores')
  })

  it("keeps a column's idle row in tenths, under the others' digits", () => {
    expect(coresColumn(0.02)).toBe('0.0')
    expect(coresColumn(0.4)).toBe('0.4')
    expect(coresColumn(128.4)).toBe('128')
  })

  it('weighs a cost by its larger share of the two wholes', () => {
    const wholes = { cores: 32, memory: 90 * GB }
    expect(costWeight({ cpu: 16, memory: 9 * GB }, wholes)).toBe(0.5)
    expect(costWeight({ cpu: 1, memory: 45 * GB }, wholes)).toBe(0.5)
    expect(costWeight({ cpu: null, memory: 9 * GB }, wholes)).toBeCloseTo(0.1)
  })
})
