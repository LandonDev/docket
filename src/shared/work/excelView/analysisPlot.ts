import { plain } from './analysisCells'

export interface PlotSeries {
  name: string
  colour: string
  labels: string[]
  values: (number | null)[]
}

const rounded = (n: number) => Math.round(n * 100) / 100
const tick = (n: number) => String(Number(n.toPrecision(4)))

function text(x: number, y: number, value: string, length: number, anchor = 'middle') {
  const safe = plain(value, length)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
  return `<text x="${rounded(x)}" y="${y}" text-anchor="${anchor}">${safe}</text>`
}

// Inputs are limited to six series of 120 points each. Keep gaps at their point
// index. An XY plot positions marks by the saved X values, even out of order.
export function plot(
  title: string,
  series: PlotSeries[],
  mode: 'columns' | 'lines' | 'scatter',
  xTitle: string,
  yTitle: string
) {
  const numbers = series.flatMap((s) => s.values.filter((v): v is number => v !== null))
  if (!numbers.length) return
  const bottom = 242,
    left = 88,
    width = 448
  const top = 60 + 18 * Math.ceil(series.length / 3)
  const labels = series.find((s) => s.labels.length)?.labels ?? []
  const count = Math.max(...series.map((s) => s.values.length))
  const xs = series.flatMap((s) =>
    s.values.flatMap((v, i) => (v === null || mode !== 'scatter' ? [] : [Number(s.labels[i])]))
  )
  const minX = Math.min(...xs),
    maxX = Math.max(...xs)
  const low = Math.min(0, ...numbers),
    high = Math.max(0, ...numbers) || (low ? 0 : 1)
  const y = (v: number) => rounded(bottom - ((v - low) / (high - low)) * (bottom - top))
  const step = width / count
  const centre = (i: number) => left + step * (i + 0.5)
  const out = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="560" height="300" viewBox="0 0 560 300" font-family="system-ui,sans-serif" font-size="12" fill="#484d56" style="font-variant-numeric:tabular-nums">',
    '<rect width="560" height="300" fill="white" stroke="#dadee3" rx="8"/>',
    '<g fill="#20242a" font-weight="500">',
    text(14, 21, title, 44, 'start'),
    '</g>',
    text(546, 21, '2D approximation', 20, 'end'),
    text(left, top - 12, yTitle, 48, 'start'),
    text(312, 289, xTitle, 48)
  ]
  for (let k = 0; k <= 4; k++) {
    const v = low + (high - low) * (k / 4)
    out.push(
      `<path d="M${left} ${y(v)}h${width}" stroke="#e1e4e8"/>`,
      text(left - 8, y(v) + 4, tick(v), 12, 'end')
    )
  }
  out.push(`<path d="M${left} ${y(0)}h${width}" stroke="#9ba2ac"/>`)
  if (mode === 'scatter') {
    for (let k = 0; k <= 4; k++) {
      if (maxX === minX && k !== 2) continue
      out.push(
        text(
          left + width * (k / 4),
          263,
          tick(minX + (maxX - minX) * (k / 4)),
          12,
          k === 4 ? 'end' : k === 0 ? 'start' : 'middle'
        )
      )
    }
  } else {
    const stride = Math.ceil(count / 8)
    for (let i = 0; i < count; i += stride) {
      out.push(
        text(
          centre(i),
          263,
          labels[i] || String(i + 1),
          Math.min(14, Math.floor((step * stride) / 9), Math.floor((552 - centre(i)) / 5))
        )
      )
    }
  }
  series.forEach((s, j) => {
    const x = 14 + 180 * (j % 3),
      legendY = 41 + 18 * Math.floor(j / 3)
    const colour = /^[0-9a-f]{6}$/i.test(s.colour) ? '#' + s.colour : '#3569ac'
    out.push(
      `<rect x="${x}" y="${legendY - 8}" width="8" height="8" rx="2" fill="${colour}"/>`,
      text(x + 13, legendY, s.name, 19, 'start')
    )
    let path = '',
      move = true
    const bar = (step * 0.78) / series.length
    s.values.forEach((v, i) => {
      if (v === null) {
        move = true
        return
      }
      if (mode === 'columns') {
        out.push(
          `<rect x="${rounded(centre(i) + (j - series.length / 2) * bar)}" y="${Math.min(y(v), y(0))}" width="${rounded(bar * 0.94)}" height="${rounded(Math.abs(y(v) - y(0)))}" rx="2" fill="${colour}"/>`
        )
      } else {
        const xValue = Number(s.labels[i])
        const cx = rounded(
          mode === 'scatter'
            ? left + width * (maxX === minX ? 0.5 : (xValue - minX) / (maxX - minX))
            : centre(i)
        )
        path += `${move ? 'M' : 'L'}${cx} ${y(v)}`
        move = false
        out.push(`<circle cx="${cx}" cy="${y(v)}" r="2.5" fill="${colour}"/>`)
      }
    })
    if (path && mode === 'lines')
      out.push(`<path d="${path}" stroke="${colour}" stroke-width="2" fill="none"/>`)
  })
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(out.join('') + '</svg>')
}
