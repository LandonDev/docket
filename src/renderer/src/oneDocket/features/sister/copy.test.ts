import { expect, it } from 'vitest'
import { answerParts } from './answer'
import { answerCopy, pageMarkdown } from './copy'

it('copies her words as the markdown she wrote: marks, a table, code and a link all kept', () => {
  const answer = 'Two are **left**.\n\n| Thread | Done by |\n|---|---|\n| Check the map links | 2:50 PM |\n\n```ts\nconst a = 1\n```\n\nSee [the plan](https://example.com/plan).'
  expect(answerCopy(answerParts(answer, true).blocks)).toBe(answer)
})

it('leaves her order for the master out: a copy takes what the page shows', () => {
  const { blocks } = answerParts('It went back at round 2.\n\n```tell\nLand it before the maps.\n```', true)
  expect(answerCopy(blocks)).toBe('It went back at round 2.')
})

it('a page of hers copies as markdown that says the same, never as her JSON', () => {
  const page = {
    title: 'The week so far',
    parts: [
      'Thirty-one landed.',
      { heading: 'Landed by day', detail: 'Mon 15 to Fri 19' },
      { table: { columns: ['Thread', 'Rounds'], rows: [['Maps | north', 3], ['Captions\nsecond line', 1200]] } },
      { facts: [['Model', 'Opus'] as [string, string]] },
      { scores: [{ value: 31, label: 'Landed', note: 'this week' }] },
      { bars: [['Mon 15', 4] as [string, number]], unit: 'landed' },
      { timeline: [['9:12 AM', 'Review the captions', 'Round 3 started'] as [string, string, string], ['2:04 PM', 'Translate'] as [string, string]] },
    ],
  }
  const text = answerCopy(answerParts(`Here is the week.\n\n\`\`\`page\n${JSON.stringify(page)}\n\`\`\`\n\nOne pick waits on you.`, true).blocks)
  expect(text).toBe(
    [
      'Here is the week.',
      '## The week so far',
      'Thirty-one landed.',
      '### Landed by day\n\nMon 15 to Fri 19',
      '| Thread | Rounds |\n| --- | --- |\n| Maps \\| north | 3 |\n| Captions second line | 1,200 |',
      '- Model: Opus',
      '- Landed: 31 (this week)',
      '- Mon 15: 4 landed',
      '- 9:12 AM: Review the captions (Round 3 started)\n- 2:04 PM: Translate',
      'One pick waits on you.',
    ].join('\n\n'),
  )
  expect(text).not.toContain('{')
  expect(pageMarkdown({ title: 'T', parts: [{ table: { columns: ['A', 'B'], rows: [['only']] } }] })).toBe('## T\n\n| A | B |\n| --- | --- |\n| only |  |')
})

it('a page still on its way is no part of a copy', () => {
  expect(answerCopy(answerParts('Here it comes.\n\n```page\n{"title":', false).blocks)).toBe('Here it comes.')
})
