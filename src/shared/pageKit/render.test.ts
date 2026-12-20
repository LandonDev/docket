import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { KIT_PAGE_POLICY, renderKitDocument, renderParts } from './render'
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
    expect(KIT_PAGE_POLICY).toContain("script-src 'none'")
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
    expect(error([{ steps: [] }])).toMatch(/^part 1: "steps" comes in a later kit/)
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
    expect(new TextEncoder().encode(PARTS_GUIDE).length).toBeLessThan(2_000)
    expect(readFileSync(new URL('./guide.ts', import.meta.url), 'utf8')).toContain('FREE_PAGE_GUIDE')
  })
})
