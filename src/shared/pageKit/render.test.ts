import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { KIT_PAGE_POLICY, renderKitDocument, renderParts } from './render'
import { KIT_SCRIPT, KIT_SCRIPT_HASH } from './runtime'
import { PartError, readParts } from './schema'
import { pageGuide, PART_GUIDES, PARTS_GUIDE } from './guide'
import { ticks } from './chart'

const draw = (parts: unknown) => renderParts(readParts(parts))

describe('each part from its data', () => {
  it('text: the first is the lead; paragraphs, a list and a section heading', () => {
    const html = draw(['The finding **first**.\n\nA second paragraph.', '## Where the time went', '- one\n- two'])
    expect(html).toContain('<div class="k-text k-lead" data-part="text-1"><p>The finding <strong>first</strong>.</p><p>A second paragraph.</p></div>')
    expect(html).toContain('<h2 class="k-h1" data-part="text-2">Where the time went</h2>')
    expect(html).toContain('<ul><li>one</li><li>two</li></ul>')
  })

  it('heading: its level and detail', () => {
    expect(draw([{ heading: 'Each build', detail: 'Sorted by wait' }])).toBe('<main class="k-page"><h2 class="k-h1" data-part="heading-1">Each build<span class="k-detail">Sorted by wait</span></h2></main>')
    expect(draw([{ heading: 'Small', level: 2 }])).toContain('<h3 class="k-h2"')
  })

  it('table: numbers on the end edge, tones, details, a total, a caption; stacks only past three columns', () => {
    const html = draw([{ table: { columns: ['Build', 'State', { name: 'Score', end: true }], rows: [['Side column', { text: 'Landed', tone: 'ok', detail: 'two rounds' }, 9.5], ['Usage', { text: 'Failed', tone: 'bad' }, null]], total: ['All', '', 1234.5], caption: 'By wait' } }])
    // Three columns keep their columns; a cell with a line under it makes the rows start on their first line.
    expect(html).toContain('<table class="k-table k-long">')
    expect(html).toContain('<th scope="col" class="k-end">Score</th>')
    expect(html).toContain('<td class="k-ok" data-h="State">Landed<span class="k-sub">two rounds</span></td>')
    expect(html).toContain('<td class="k-end" data-h="Score">9.5</td>')
    expect(html).toContain('<tfoot><tr><td data-h="Build">All</td><td data-h="State"></td><td class="k-end" data-h="Score">1,234.5</td></tr></tfoot>')
    expect(html).toContain('<p class="k-cap">By wait</p>')
    expect(draw([{ table: { columns: ['a', 'b', 'c', 'd'], rows: [[1, 2, 3, 4]] } }])).toContain('k-table k-stack')
  })

  it('facts, scores and a call-out', () => {
    expect(draw([{ facts: [['Waited', '42 min']] }])).toContain('<dl class="k-facts" data-part="facts-1"><dt>Waited</dt><dd>42 min</dd></dl>')
    const scores = draw([{ scores: [{ value: '4 of 6', label: 'Landed' }, { value: '1', label: 'Needs you', note: 'a pick', tone: 'warn' }] }])
    expect(scores).toContain('<dl class="k-scores" data-part="scores-1" data-n="2">')
    expect(scores).toContain('<div><dd class="k-score k-warn">1</dd><dt>Needs you</dt><dd class="k-note">a pick</dd></div>')
    const callout = draw([{ callout: 'Overview waits on your pick', text: 'Two looks.', tone: 'warning' }])
    expect(callout).toContain('<div class="k-callout k-warn" role="note"')
    expect(callout).toContain('<div class="k-callout-title">Overview waits on your pick</div><div class="k-callout-text">Two looks.</div>')
  })

  it('bars: a round scale, widths against its top, one neutral series, a tone, a stacked legend', () => {
    const one = draw([{ chart: { kind: 'bars', unit: 'min', rows: [['Reviews', 220], ['Waiting on him', 84, 'warn']] } }])
    expect(one).toContain('aria-label="Reviews: 220 min"')
    expect(one).toContain('--w:88.00%') // 220 of a 250 top
    expect(one).toContain('--c:var(--chart-neutral)')
    expect(one).toContain('--c:var(--warning)')
    expect(one).toContain('<span style="--x:100.00%">250 min</span>')
    expect(one).not.toContain('k-legend')
    const stacked = draw([{ chart: { series: ['Work', 'Waiting'], rows: [{ name: 'Maps', values: [4, 14] }] } }])
    expect(stacked).toContain('<ul class="k-legend"><li><i style="--c:var(--chart-1)"></i>Work</li>')
    expect(stacked).toContain('--f:14;--c:var(--chart-2)')
    expect(ticks(220)).toEqual([0, 50, 100, 150, 200, 250])
    expect(ticks(18)).toEqual([0, 5, 10, 15, 20])
  })

  it('a toned row of a stacked chart keeps each segment its series colour, and marks the row by its name', () => {
    const html = draw([{ chart: { series: ['Work', 'Waiting'], rows: [{ name: 'Your read', values: [10, 6], tone: 'warn' }, ['Maps', 4, 14]] } }])
    expect(html).toContain('<span class="k-bar-name k-warn" style="grid-row:1" title="Your read">Your read</span>')
    expect(html).toContain('<i style="--f:10;--c:var(--chart-1)"></i><i style="--f:6;--c:var(--chart-2)"></i>')
    expect(html).not.toContain('--c:var(--warning)')
    expect(html).toContain('<span class="k-bar-name" style="grid-row:2" title="Maps">Maps</span>')
    // With one series the bar itself takes the tone, and the name stays quiet.
    const one = draw([{ chart: { rows: [['Your read', 16, 'warn']] } }])
    expect(one).toContain('--c:var(--warning)')
    expect(one).toContain('<span class="k-bar-name" style=')
  })

  it('a series may carry a tone: its segments and its legend dot take it, so "Failed" is never a chart green', () => {
    const html = draw([{ chart: { series: [{ name: 'Solved', tone: 'ok' }, 'Partly', { name: 'Failed', tone: 'bad' }], rows: [['All', 149, 52, 67]] } }])
    expect(html).toContain('<ul class="k-legend"><li><i style="--c:var(--success)"></i>Solved</li><li><i style="--c:var(--chart-2)"></i>Partly</li><li><i style="--c:var(--destructive)"></i>Failed</li></ul>')
    expect(html).toContain('<i style="--f:149;--c:var(--success)"></i><i style="--f:52;--c:var(--chart-2)"></i><i style="--f:67;--c:var(--destructive)"></i>')
    expect(html).toContain('aria-label="All: Solved 149, Partly 52, Failed 67"')
    expect(() => readParts([{ chart: { series: [{ name: 'x', tone: 'loud' }, 'y'], rows: [['a', 1, 2]] } }])).toThrow('part 1 (chart): series 1\'s tone must be "ok", "warn", "bad" or "info"; got "loud"')
    expect(() => readParts([{ chart: { series: [7, 'y'], rows: [['a', 1, 2]] } }])).toThrow(/^part 1 \(chart\): series 1 must be a name or \{name, tone\?\}/)
  })

  it('share: each row is its own split of 100% on a percent axis, its total still on the right edge', () => {
    const html = draw([{ chart: { share: true, series: ['Solved', 'Failed'], rows: [['All', 201, 67], ['Nov 14 – 17', 43, 11], ['None', 0, 0]] } }])
    expect(html).toContain('<div class="k-bars k-share">')
    expect(html.match(/--w:100\.00%/g)).toHaveLength(2)
    expect(html).toContain('style="--w:0.00%"')
    expect(html).toContain('<span style="--x:50.00%">50%</span>')
    expect(html).toContain('<span class="k-bar-val" style="grid-row:2" aria-hidden="true">54</span>')
    expect(() => readParts([{ chart: { share: true, rows: [['a', 1]] } }])).toThrow(/share draws each row as its split of 100%, so it needs two or more series/)
  })

  it('bars: each row carries its figure on the right edge, the total of a stacked row', () => {
    expect(draw([{ chart: { unit: 'min', rows: [['Reviews', 220]] } }])).toContain('<span class="k-bar-val" style="grid-row:1" aria-hidden="true">220 min</span>')
    expect(draw([{ chart: { series: ['a', 'b'], rows: [['All', 149, 52]] } }])).toContain('<span class="k-bar-val" style="grid-row:1" aria-hidden="true">201</span>')
  })

  it('table: a column of running text, or a cell with a line under it, makes rows start on their first line; running text stacks when narrow', () => {
    expect(draw([{ table: { columns: ['a', 'b'], rows: [[1, 2]] } }])).toContain('<table class="k-table">')
    expect(draw([{ table: { columns: ['a', { name: 'b', wrap: true }], rows: [[1, 'long words']] } }])).toContain('<table class="k-table k-stack k-long">')
    expect(draw([{ table: { columns: ['a', 'b'], rows: [[1, { text: 'x', detail: 'under it' }]] } }])).toContain('<table class="k-table k-long">')
  })

  it('three scores stay three a row when narrow only if every value is short', () => {
    const three = (values: string[]) => draw([{ scores: values.map((value) => ({ value, label: 'x' })) }])
    expect(three(['9', '8', '6'])).toContain('data-n="3" data-short>')
    expect(three(['9 days', '8', '6'])).toContain('data-n="3">')
    expect(draw([{ scores: [{ value: '1', label: 'a' }, { value: '2', label: 'b' }] }])).not.toContain('data-short')
  })

  it('a call-out is a note, never a live region', () => {
    for (const tone of ['warn', 'bad', 'info', 'ok']) expect(draw([{ callout: 'x', tone }])).toContain(`<div class="k-callout k-${tone}" role="note"`)
  })

  it('pictures: numbered in a row, one alone takes the column', () => {
    const row = draw([{ pictures: [['/tmp/a.png', 'At rest'], '/tmp/b.png'], size: 's' }])
    expect(row).toContain('<ul class="k-pics" data-part="pictures-1" style="--h:160px">')
    expect(row).toContain('<figure data-item="1"><img src="/tmp/a.png" alt="At rest"><figcaption><b>1</b><span>At rest</span></figcaption></figure>')
    expect(draw([{ pictures: [{ src: '/tmp/a.png', caption: 'Only' }] }])).toContain('k-pics k-one')
  })

  it('keeps an id a thread gave, else the kind and its count', () => {
    expect(draw([{ id: 'costs', facts: [['a', 'b']] }, { facts: [['c', 'd']] }])).toMatch(/data-part="costs".*data-part="facts-2"/)
  })
})

describe('a part\'s words never become markup', () => {
  it('escapes every field', () => {
    const evil = '<img src=x onerror=alert(1)>'
    const html = draw([
      evil,
      { heading: evil, detail: evil },
      { table: { columns: [evil], rows: [[evil], [{ text: evil, detail: evil }]] } },
      { facts: [[evil, evil]] },
      { scores: [{ value: evil, label: evil, note: evil }, { value: '1', label: evil }] },
      { callout: evil, text: evil },
      { chart: { unit: evil, rows: [[evil, 1]] } },
      { pictures: [['/tmp/a".png', evil]] }
    ])
    expect(html).not.toMatch(/<img src=x/)
    expect(html).not.toMatch(/onerror=alert\(1\)>/)
    expect(html).toContain('/tmp/a&quot;.png')
  })

  it('a kit page carries its rule first, and the rule reaches nothing', () => {
    const doc = renderKitDocument(readParts(['x']), '</title><script>alert(1)</script>')
    expect(doc).toMatch(/^<!doctype html><html lang="en" data-kit="1"><head><meta http-equiv="Content-Security-Policy"/)
    expect(doc).toContain('&lt;/title&gt;&lt;script&gt;')
    expect(KIT_PAGE_POLICY).toContain("default-src 'none'")
    expect(KIT_PAGE_POLICY).toContain(`script-src '${KIT_SCRIPT_HASH}'`)
    // One script, the kit's own, after the parts.
    expect(doc.match(/<script>/g)).toHaveLength(1)
    expect(doc).toContain(`<script>${KIT_SCRIPT}</script></body>`)
    expect(KIT_PAGE_POLICY).toContain("img-src data:")
  })
})

describe('an error names the part, the field and the shape wanted', () => {
  const error = (parts: unknown) => {
    try {
      readParts(parts)
    } catch (err) {
      expect(err).toBeInstanceOf(PartError)
      return (err as Error).message
    }
    throw new Error('no error')
  }

  it('in one line, with an example', () => {
    expect(error({})).toMatch(/^parts must be a list, e\.g\. \[/)
    expect(error([{ tabel: {} }])).toMatch(/^part 1 names no part \("tabel"\)\. Parts: text, heading/)
    expect(error(['ok', { table: { columns: ['a'], rows: [['x', 'y']] } }])).toBe('part 2 (table): row 1 has 2 cells for 1 columns.')
    expect(error([{ table: { columns: ['a'], rows: ['x'] } }])).toMatch(/^part 1 \(table\): row 1 must be a list of cells, e\.g\. \["Side column", 9\.5\]; got "x"$/)
    expect(error([{ scores: [{ value: 1, label: 'a' }] }])).toMatch(/^part 1 \(scores\) must be two to four/)
    expect(error([{ callout: 'x', tone: 'loud' }])).toBe('part 1 (callout): tone must be "ok", "warn", "bad" or "info"; got "loud"')
    expect(error([{ pictures: [['shot.png']] }])).toMatch(/^part 1 \(pictures\): picture 1 must be the absolute path of a picture file/)
    expect(error([{ chart: { rows: [['a', 'x']] } }])).toMatch(/^part 1 \(chart\): row 1 must be \[name, number\]/)
    expect(error([{ html: '<b>x</b>' }])).toMatch(/^part 1: "html" comes in a later kit/)
    expect(error([{ steps: [['a', null, 'loud'], ['b']] }])).toBe('part 1 (steps): step 1\'s state must be "done", "now", "warn" or "failed"; got "loud"')
    expect(error([{ steps: [] }])).toMatch(/^part 1 \(steps\) must be 2 to 30 steps, each \[title, detail\?, state\?\], e\.g\. /)
    expect(error([{ timeline: [['9:02 AM']] }])).toMatch(/^part 1 \(timeline\): moment 1 must be \[time, title, detail\?, tone\?\]/)
    expect(error([{ compare: { before: 5, after: 'x' } }])).toMatch(/^part 1 \(compare\): before must be one of /)
    expect(error([{ checklist: [['x', 'yes']] }])).toBe('part 1 (checklist): line 1\'s done must be true or false; got "yes"')
    expect(error([{ board: [{ lane: 'a' }] }])).toMatch(/^part 1 \(board\): lane 1 must be \{lane, items\}/)
    expect(error([{ diff: 5 }])).toMatch(/^part 1 \(diff\) must be a unified diff or \{before, after\}/)
    expect(error([{ chart: { kind: 'line', x: ['a', 'b'], series: { A: [1] } } }])).toBe('part 1 (chart): series "A" must be 2 numbers, one a point of x; got 1')
    expect(error([{ chart: { kind: 'columns', x: ['a'], series: { A: [-1] } } }])).toMatch(/^part 1 \(chart\): series "A", point 1 must be a number 0 or more; got -1$/)
    expect(error([{ chart: { kind: 'pie', rows: [] } }])).toMatch(/^part 1 \(chart\): kind must be "bars", "columns" or "line"/)
    expect(error([{ tabs: [{ tab: 'a', parts: ['x'] }] }])).toMatch(/^part 1 \(tabs\) must be two to eight of \{tab, parts\}/)
    expect(error([{ fold: 'x', parts: [{ tabs: [] }] }])).toBe('part 1 (fold), part 1 (tabs): a fold or tabs cannot hold another fold or tabs; put its parts in this one.')
    expect(error([{ table: { columns: ['a'], rows: [['x']], sort: 'yes' } }])).toBe('part 1 (table): sort must be true or false; got "yes"')
    for (const message of [error({}), error([{ tabel: 1 }]), error([{ facts: 'x' }])]) expect(message).not.toContain('\n')
  })
})

describe('parts read from a file', () => {
  const error = (parts: unknown) => {
    try {
      readParts(parts, { fromFile: true })
    } catch (err) {
      return (err as Error).message
    }
    throw new Error('no error')
  }

  it('name the field and the kind of thing found, never the file\'s own text', () => {
    const secret = 'hunter2-SECRET'
    const messages = [
      error([{ [secret]: secret }]),
      error([{ callout: 'x', tone: secret }]),
      error([{ table: { columns: ['a'], rows: [secret] } }]),
      error([{ table: { columns: [{ nam: secret }], rows: [[1]] } }]),
      error([{ chart: { kind: secret, rows: [['a', 1]] } }]),
      error([{ chart: { rows: [[secret, secret]] } }]),
      error([{ pictures: [[secret]] }]),
      error([{ heading: 'x', level: secret }]),
      error([{ facts: [[secret]] }]),
      error({ [secret]: secret })
    ]
    for (const message of messages) expect(message).not.toContain('hunter2')
    expect(messages[1]).toBe('part 1 (callout): tone must be "ok", "warn", "bad" or "info"; got words')
    expect(messages[2]).toBe('part 1 (table): row 1 must be a list of cells, e.g. ["Side column", 9.5]; got words')
    expect(messages[0]).toMatch(/^part 1 names no part\. Parts: text, heading/)
    // The same parts sent by the thread itself still show what it sent.
    expect(() => readParts([{ callout: 'x', tone: secret }])).toThrow(/got "hunter2-SECRET"/)
  })
})

describe('page_guide', () => {
  it('lists every part, one at a time, and the free page\'s rules', () => {
    for (const name of Object.keys(PART_GUIDES)) expect(PARTS_GUIDE).toContain(`- ${name}:`)
    expect(pageGuide({ part: 'table' })).toBe(PART_GUIDES.table)
    expect(pageGuide({ free: true })).toMatch(/^A free page sits in a reply/)
    expect(pageGuide({ part: 'nope' })).toMatch(/^No part "nope"\./)
  })

  it('every example in the guide reads as a part', () => {
    // The first balanced {...} in each line, with its optional marks filled in as a thread would.
    const firstObject = (line: string) => {
      const start = line.indexOf('{"')
      let depth = 0
      for (let i = start; i < line.length; i++) {
        if (line[i] === '{') depth++
        else if (line[i] === '}' && --depth === 0) return line.slice(start, i + 1)
      }
      return undefined
    }
    for (const line of Object.values(PART_GUIDES)) {
      const example = firstObject(line)
      if (!example) continue
      const filled = example
        .replace(/"(\w+)"\?:/g, '"$1":')
        .replace(/"s"\|"m"\|"l"/, '"m"')
        .replace(/"warn"\|"info"\|"bad"\|"ok"/, '"warn"')
        .replace(/1 or 2/, '1')
        .replace(/\[\.\.\.\]/, '["All", 1, "x"]')
        .replace(/, …/g, '')
        .replace(/"…"/g, '"x"')
      expect(() => readParts([JSON.parse(filled)]), line).not.toThrow()
    }
  })

  it('stays the size the plan gives it', () => {
    // Seventeen parts, one line each; it loads only when a thread asks, never in a first request.
    expect(new TextEncoder().encode(PARTS_GUIDE).length).toBeLessThan(3_600)
    expect(readFileSync(new URL('./guide.ts', import.meta.url), 'utf8')).toContain('FREE_PAGE_GUIDE')
  })
})

describe('the rest of the parts', () => {
  const EVIL = '<img src=x onerror=alert(1)>"\'&'
  const SAFE = '&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'

  it('every word of every new part is escaped: none becomes markup', () => {
    const html = draw([
      { steps: [[EVIL, EVIL, 'done'], [EVIL]] },
      { timeline: [[EVIL, EVIL, EVIL, 'ok']] },
      { compare: { before: { facts: [[EVIL, EVIL]] }, after: { code: EVIL }, labels: [EVIL, EVIL] } },
      { compare: { before: EVIL, after: { text: EVIL } } },
      { checklist: [[EVIL, true], EVIL] },
      { board: [{ lane: EVIL, items: [[EVIL, EVIL]] }] },
      { code: EVIL, lang: EVIL, file: EVIL },
      { diff: `--- a/x\n+++ b/${EVIL}\n@@ -1 +1 @@ ${EVIL}\n-${EVIL}\n+${EVIL}` },
      { diff: { before: EVIL, after: `${EVIL}\nmore`, file: EVIL } },
      { fold: EVIL, parts: [EVIL] },
      { tabs: [{ tab: EVIL, parts: [EVIL] }, { tab: 'b', parts: ['c'] }] },
      { chart: { kind: 'line', x: [EVIL, 'b'], series: { [EVIL]: [1, 2] }, unit: EVIL, caption: EVIL } },
      { chart: { kind: 'columns', x: [EVIL], series: { [EVIL]: [3] }, caption: EVIL } },
      { table: { columns: [EVIL], rows: [[EVIL]], sort: true, filter: true } }
    ])
    expect(html).not.toMatch(/<img|onerror=alert\(1\)>|<script/)
    expect(html).toContain(SAFE)
  })

  it('steps: five or fewer in a row, more down the page; a done step shows a check, a state its ink and its word', () => {
    const html = draw([{ steps: [['Plan', null, 'done'], ['Build', 'In its own worktree', 'now'], ['Land', null, 'failed']] }])
    expect(html).toMatch(/^<main class="k-page"><ol class="k-steps" data-part="steps-1"><li data-item="1"><span class="k-n k-ok"><svg/)
    expect(html).toContain('<span class="k-t"><span class="k-sr">Done: </span>Plan</span>')
    expect(html).toContain('<span class="k-n k-info">2</span><span class="k-t"><span class="k-sr">Now: </span>Build</span><span class="k-d">In its own worktree</span>')
    expect(html).toMatch(/<span class="k-n k-bad"><svg[^>]*><circle cx="12" cy="12" r="10"\/><path d="m15 9-6 6"\/>/)
    expect(draw([{ steps: ['1', '2', '3', '4', '5', '6'] }])).toContain('<ol class="k-steps k-down"')
  })

  it('timeline: the time, a dot in its tone, what happened', () => {
    expect(draw([{ timeline: [['9:02 AM', 'Batch started', 'Six threads'], ['11:40 AM', 'Landed', null, 'ok']] }])).toBe(
      '<main class="k-page"><ol class="k-time" data-part="timeline-1">' +
        '<li data-item="1"><span class="k-when">9:02 AM</span><span class="k-dot" aria-hidden="true"></span><span class="k-what"><span class="k-t">Batch started</span><span class="k-d">Six threads</span></span></li>' +
        '<li data-item="2"><span class="k-when">11:40 AM</span><span class="k-dot k-ok" aria-hidden="true"></span><span class="k-what"><span class="k-t">Landed</span></span></li></ol></main>'
    )
  })

  it('compare: two labelled columns, or one picture each as a line to drag', () => {
    const pair = draw([{ compare: { before: { facts: [['Wait', '48 min']] }, after: { facts: [['Wait', '9 min']] } } }])
    expect(pair).toContain('<div class="k-pair" data-part="compare-1"><div><h3 class="k-label">Before</h3><dl class="k-facts"><dt>Wait</dt><dd>48 min</dd></dl></div><div><h3 class="k-label">After</h3>')
    const slide = draw([{ compare: { before: { pictures: ['/a/b.png'] }, after: { pictures: [['/a/c.png', 'Open']] }, labels: ['Then', 'Now'] } }])
    expect(slide).toContain('<figure class="k-slide" data-part="compare-1"><div class="k-stage" style="--at:50%"><img src="/a/b.png" alt="Then"><img class="k-after" src="/a/c.png" alt="Now: Open">')
    expect(slide).toContain('<input type="range" min="0" max="100" value="50" aria-label="Then and Now">')
  })

  it('checklist, board, code and fold', () => {
    expect(draw([{ checklist: [['Land', true], 'Pick'] }])).toContain('<li data-item="1" class="k-done"><svg')
    const board = draw([{ board: [{ lane: 'Waiting', items: [['Overview', 'Needs a pick']] }, { lane: 'Landed', items: ['Side column'] }] }])
    expect(board).toContain('<div class="k-board" data-part="board-1"><section><h3 class="k-label">Waiting<span class="k-count">1</span></h3><ul><li data-item="1"><span class="k-t">Overview</span><span class="k-d">Needs a pick</span></li></ul></section>')
    const code = draw([{ code: 'bun run gate', file: 'scripts/gate.ts' }])
    expect(code).toMatch(/^<main class="k-page"><div class="k-box k-codebox" data-part="code-1"><div class="k-file"><span class="k-path">scripts\/gate\.ts<\/span><\/div><pre class="k-code">bun run gate<\/pre><button type="button" class="k-copy" aria-label="Copy">/)
    const fold = draw([{ fold: 'Every run', parts: ['Inside', { facts: [['a', 'b']] }] }, 'After'])
    expect(fold).toContain('<details class="k-fold" data-part="fold-1"><summary><svg')
    expect(fold).toContain('Every run</summary><div class="k-body"><div class="k-text" data-part="text-1"><p>Inside</p></div><dl class="k-facts" data-part="facts-1">')
    expect(draw([{ fold: 'x', parts: ['y'], open: true }])).toContain('data-part="fold-1" open>')
  })

  it('tabs: the first panel open, the others hidden, each tab naming its panel', () => {
    const html = draw([{ tabs: [{ tab: 'Dark', parts: ['One'] }, { tab: 'Light', parts: ['Two'] }] }])
    expect(html).toContain('<div class="k-tablist" role="tablist"><button type="button" role="tab" id="tabs-1-t0" aria-controls="tabs-1-p0" aria-selected="true" tabindex="0">Dark</button><button type="button" role="tab" id="tabs-1-t1" aria-controls="tabs-1-p1" aria-selected="false" tabindex="-1">Light</button></div>')
    expect(html).toContain('<div class="k-panel" role="tabpanel" id="tabs-1-p0" aria-labelledby="tabs-1-t0" tabindex="0"><div class="k-text" data-part="text-1"><p>One</p></div></div>')
    expect(html).toContain('id="tabs-1-p1" aria-labelledby="tabs-1-t1" tabindex="0" hidden>')
  })

  it('diff: a unified diff by file with counts and numbers, or a before and an after', () => {
    const html = draw([{ diff: '--- a/x.ts\n+++ b/x.ts\n@@ -41,3 +41,3 @@\n keep\n-old\n+new\n@@ -90,1 +90,1 @@ fn\n-a\n+b' }])
    expect(html).toContain('<div class="k-file"><span class="k-path">x.ts</span><span class="k-counts"><span class="k-ok">+2</span><span class="k-bad">−2</span></span></div>')
    expect(html).toContain('<div><span>41</span><span></span><span>keep</span></div><div class="k-del"><span>42</span><span>−</span><span>old</span></div><div class="k-add"><span>42</span><span>+</span><span>new</span></div><div class="k-hunk"><span></span><span></span><span>fn</span></div>')
    const pair = draw([{ diff: { before: 'a\nb\nc', after: 'a\nc\nd', file: 'x.ts' } }])
    expect(pair).toContain('<span class="k-ok">+1</span><span class="k-bad">−1</span>')
    // A changed line reads removed, then added.
    expect(draw([{ diff: { before: 'a\nb', after: 'a\nc' } }])).toContain('<div class="k-del"><span>2</span><span>−</span><span>b</span></div><div class="k-add"><span>2</span><span>+</span><span>c</span></div>')
    expect(pair).toContain('<div><span>1</span><span></span><span>a</span></div><div class="k-del"><span>2</span><span>−</span><span>b</span></div><div><span>2</span><span></span><span>c</span></div><div class="k-add"><span>3</span><span>+</span><span>d</span></div>')
    // Two files, two blocks.
    expect(draw([{ diff: '+++ b/a\n@@ -1 +1 @@\n+x\n+++ b/b\n@@ -1 +1 @@\n-y' }])).toMatch(/^<main class="k-page"><div class="k-diffs" data-part="diff-1"><div class="k-box">.*<div class="k-box">/)
  })

  it('a sortable table keeps a key where words would sort wrong, and a filtered one a field above it', () => {
    const html = draw([{ table: { columns: ['Build', { name: 'Waited', end: true }, 'Score'], rows: [['Side', '1 hr 5 min', 9.5], ['Usage', '12 min', null]], sort: true, filter: true } }])
    expect(html).toMatch(/^<main class="k-page"><div class="k-filtered" data-part="table-1"><label class="k-filter"><svg[^>]*>.*<\/svg><input type="search" placeholder="Filter" aria-label="Filter" autocomplete="off"><\/label><div class="k-scroll"><table class="k-table k-sort">/)
    expect(html).toContain('<th scope="col" class="k-end"><button type="button">Waited<svg')
    expect(html).toContain('<td class="k-end" data-v="3900" data-h="Waited">1 hr 5 min</td>')
    expect(html).toContain('<td data-v="9.5" data-h="Score">9.5</td>')
    expect(html).toContain('<td data-h="Score"></td>')
    expect(html).toContain('<p class="k-none" role="status" hidden>Nothing matches.</p></div></main>')
  })

  it('line and columns: three hairlines over the data, ticks thinned, figures at each point, a table for a screen reader', () => {
    const line = draw([{ chart: { kind: 'line', x: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], series: { Claude: [12, 18, 16, 28, 31, 26], Codex: [4, 7, 14, 12, 21, 19] } } }])
    // 31 tops out at 40: three lines at 0, 20 and 40.
    expect(line.match(/<i style="--y:[\d.]+%"><\/i>/g)).toHaveLength(3)
    expect(line).toContain('<span style="--y:0%">40</span>')
    // The ends sit apart, so each line is named at its end with its last figure, and there is no legend.
    expect(line).toContain('<div class="k-ends" aria-hidden="true"><span style="--y:35%"><i style="--c:var(--chart-1)"></i><span>Claude</span><b>26</b></span>')
    // The legend is there too, for a narrow frame, where the end names give way to it.
    expect(line).toContain('<ul class="k-legend k-narrow"><li><i style="--c:var(--chart-1)"></i>Claude</li>')
    expect(line).toContain('<title>Wed: Claude 16, Codex 14</title>')
    expect(line).toContain('<table class="k-sr"><thead><tr><th></th><th>Claude</th><th>Codex</th></tr></thead><tbody><tr><th>Mon</th><td>12</td><td>4</td></tr>')
    // Six names: every other one goes in a narrow frame.
    expect(line).toContain('<span class="k-xn" style="--x:20%">Tue</span>')
    // Ends close together are nudged apart, no label more than 10px off its line; three on one point cannot be, so
    // a legend names them instead.
    expect(draw([{ chart: { kind: 'line', x: ['a', 'b'], series: { A: [1, 10], B: [2, 10.2] } } }])).toContain('<div class="k-ends"')
    expect(draw([{ chart: { kind: 'line', x: ['a', 'b'], series: { A: [1, 10], B: [2, 10.1], C: [3, 10.2] } } }])).toContain('<ul class="k-legend">')
    // One line has no legend at all: its end says its figure.
    expect(draw([{ chart: { kind: 'line', x: ['a', 'b'], series: { A: [1, 10] } } }])).not.toContain('k-legend')
    // A null breaks a line in two.
    expect(draw([{ chart: { kind: 'line', x: ['a', 'b', 'c', 'd', 'e'], series: { A: [1, 2, null, 4, 5] } } }]).match(/<polyline /g)).toHaveLength(2)
    const cols = draw([{ chart: { kind: 'columns', unit: 'min', x: ['W1', 'W2'], series: { Claude: [12, 18], Codex: [4, 7] } } }])
    expect(cols).toContain('<span class="k-col" title="W2: Claude 18 min, Codex 7 min"><span class="k-colbar" style="--h:83.33%"><b>25</b><i style="--f:18;--c:var(--chart-1)"></i><i style="--f:7;--c:var(--chart-2)"></i></span></span>')
    expect(cols).toContain('<span style="--y:0%">30 min</span>')
    // A column's name starts at its own column and has the room of those it stands for, inside the plot.
    const days = draw([{ chart: { kind: 'columns', x: Array.from({ length: 14 }, () => 'Wednesday'), series: { A: Array.from({ length: 14 }, () => 1) } } }])
    expect(days).toContain('<span style="--x:3.57%;--l:0%;--ww:14.29%;--wn:28.57%;--aw:start;--an:start">Wednesday</span>')
    expect(days).toContain('<span style="--x:89.29%;--l:85.71%;--ww:14.29%;--wn:14.29%;--aw:start;--an:start">Wednesday</span>')
  })

  it('a fifth series folds into Other, so colour stays four hues in a fixed order', () => {
    const parts = readParts([{ chart: { kind: 'line', x: ['a', 'b'], series: { A: [1, 1], B: [1, 1], C: [1, 1], D: [1, 2], E: [3, null] } } }])
    const chart = parts[0] as Extract<(typeof parts)[number], { kind: 'line' | 'columns' }>
    expect(chart.series.map((s) => [s.name, s.values])).toEqual([['A', [1, 1]], ['B', [1, 1]], ['C', [1, 1]], ['Other', [4, 2]]])
  })
})
