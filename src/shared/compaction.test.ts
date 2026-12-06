import { describe, expect, it } from 'vitest'
import { CATALOG } from './catalog'
import { CLAUDE_COMPACT_OFFSET, claudeCompactWindow, claudeWindow, compactionPoint, STANDARD_WINDOW } from './compaction'

describe('the compaction point', () => {
  it('is 85% of a large window and leaves room for the request in a small one', () => {
    expect(compactionPoint(1_000_000)).toBe(850_000)
    expect(compactionPoint(1_048_576)).toBe(891_290)
    expect(compactionPoint(500_000)).toBe(425_000)
    // 15% of 200k (30k) would not hold a 32k answer: the reserve sets it.
    expect(compactionPoint(200_000)).toBe(157_000)
    for (const window of [128_000, 200_000, 272_000, 500_000, 1_000_000]) {
      expect(compactionPoint(window)).toBeLessThanOrEqual(window * 0.85)
      expect(window - compactionPoint(window)).toBeGreaterThanOrEqual(43_000)
    }
  })

  it("gives Claude Code the window it compacts at the point from, within the bounds it accepts", () => {
    expect(claudeCompactWindow(1_000_000) - CLAUDE_COMPACT_OFFSET).toBe(850_000)
    expect(claudeCompactWindow(200_000)).toBe(190_000)
    expect(claudeCompactWindow(1_048_576)).toBe(924_290)
    expect(claudeCompactWindow(50_000)).toBe(100_000)
    expect(claudeCompactWindow(5_000_000)).toBe(1_000_000)
  })

  it("reads a Claude thread's window from the catalog with 1M on, Standard's without", () => {
    for (const model of CATALOG.claude.models.filter((m) => !m.vendor)) {
      expect(claudeWindow({ model: model.id, context1m: true })).toBe(model.context)
      expect(claudeWindow({ model: model.id, context1m: false })).toBe(STANDARD_WINDOW)
    }
    expect(claudeWindow({ model: 'claude-fable-5-1[1m]', context1m: true })).toBe(1_000_000)
  })
})
