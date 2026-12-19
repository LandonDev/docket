import { cn } from '../../../lib/cn'
import type { Shot } from './asks'

// A look's stand-in for a screenshot: the made-up screen an ask is about, before and after.
// [x, y, width, height, ink, radius] on a 160 by 100 field.
type Box = [number, number, number, number, number, number?]
const BAR: Box = [0, 0, 160, 10, 0.07]
const TITLE: Box = [8, 17, 38, 5, 0.55, 2]
const line = (x: number, y: number, w: number, ink = 0.28): Box => [x, y, w, 3, ink, 1.5]
const card = (x: number, h: number): Box[] => [[x, 30, 44, h, 0.1, 3], [x + 4, 34, 36, Math.min(18, h - 16), 0.14, 2], line(x + 4, 30 + h - 9, 24)]
const orders = (y: number, dates: number): Box[] => [
  [8, y, 144, 12, 0.07, 2], line(14, y + 4.5, 46, 0.4),
  ...Array.from({ length: dates }, (_, index): Box => line(126 - index * 24, y + 4.5, 20, 0.3))
]

const SHOTS: Record<Shot, [Box[], Box[]]> = {
  cards: [[...card(8, 40), ...card(58, 58), ...card(108, 32)], [...card(8, 48), ...card(58, 48), ...card(108, 48)]],
  footer: [
    [[20, 14, 120, 76, 0.08, 4], line(28, 24, 40, 0.5), [28, 34, 104, 9, 0.08, 2], [28, 48, 104, 9, 0.08, 2], [28, 74, 26, 9, 0.6, 2], [58, 74, 26, 9, 0.16, 2]],
    [[20, 14, 120, 76, 0.08, 4], line(28, 24, 40, 0.5), [28, 34, 104, 9, 0.08, 2], [28, 48, 104, 9, 0.08, 2], [76, 74, 26, 9, 0.16, 2], [106, 74, 26, 9, 0.6, 2]]
  ],
  badge: [
    [TITLE, [50, 15.5, 22, 8, 0.3, 4], ...[32, 46, 60, 74].map((y): Box => [8, y, 144, 10, 0.07, 2])],
    [TITLE, ...[32, 46, 60, 74].map((y): Box => [8, y, 144, 10, 0.07, 2])]
  ],
  dates: [
    [TITLE, ...[30, 46, 62, 78].flatMap(y => orders(y, 2))],
    [TITLE, ...[30, 46, 62, 78].flatMap(y => orders(y, 1))]
  ],
  spinner: [[TITLE, [8, 30, 144, 60, 0.07, 3]], [TITLE, [8, 30, 144, 60, 0.07, 3], [73, 53, 14, 14, 0.45, 7], [76, 56, 8, 8, -1, 4]]],
  drawer: [
    [TITLE, [8, 30, 144, 9, 0.08, 2], [8, 44, 144, 9, 0.08, 2], [8, 58, 144, 9, 0.08, 2], [8, 76, 30, 9, 0.6, 2]],
    [TITLE, ...[30, 44, 58, 72].map((y): Box => [8, y, 80, 10, 0.07, 2]), [96, 10, 64, 90, 0.12], line(102, 20, 30, 0.5), [102, 30, 52, 8, 0.1, 2], [102, 42, 52, 8, 0.1, 2], [128, 84, 26, 9, 0.6, 2]]
  ],
  banner: [
    [TITLE, [8, 54, 144, 22, 0.16, 3], line(16, 63, 60, 0.5), [8, 82, 44, 14, 0.08, 2], [58, 82, 44, 14, 0.08, 2], [108, 82, 44, 14, 0.08, 2]],
    [TITLE, [8, 30, 144, 22, 0.16, 3], line(16, 39, 60, 0.5), [8, 58, 44, 34, 0.08, 2], [58, 58, 44, 34, 0.08, 2], [108, 58, 44, 34, 0.08, 2]]
  ],
  tags: [
    [...card(8, 48), ...card(58, 48), ...card(108, 48), [12, 36, 16, 7, 0.05, 3.5], [62, 36, 16, 7, 0.05, 3.5], [112, 36, 16, 7, 0.05, 3.5]],
    [...card(8, 48), ...card(58, 48), ...card(108, 48), [12, 36, 16, 7, 0.75, 3.5], [62, 36, 16, 7, 0.75, 3.5], [112, 36, 16, 7, 0.75, 3.5]]
  ],
  rows: [
    [TITLE, ...[30, 46, 62, 78].flatMap((y): Box[] => [[8, y, 144, 12, 0.07, 2], line(14, y + 4.5, 20, 0.3), line(40, y + 4.5, 50, 0.4)])],
    [TITLE, ...[30, 46, 62, 78].flatMap((y): Box[] => [[8, y, 144, 12, 0.07, 2], line(14, y + 4.5, 50, 0.4), line(126, y + 4.5, 20, 0.3)])]
  ],
  menu: [
    [TITLE, [104, 14, 48, 10, 0.12, 2], [104, 27, 48, 44, 0.16, 3], line(109, 34, 30, 0.5), line(109, 44, 36), line(109, 54, 26), line(109, 64, 32)],
    [TITLE, [104, 14, 48, 10, 0.12, 2], ...card(8, 48), ...card(58, 48), ...card(108, 48)]
  ],
  labels: [
    [TITLE, [8, 30, 46, 10, 0.14, 5], [58, 30, 52, 10, 0.14, 5], [114, 30, 46, 10, 0.14, 5], ...[48, 62, 76].map((y): Box => [8, y, 144, 10, 0.07, 2])],
    [TITLE, [8, 30, 26, 10, 0.14, 5], [38, 30, 30, 10, 0.14, 5], [72, 30, 24, 10, 0.14, 5], [100, 30, 28, 10, 0.14, 5], ...[48, 62, 76].map((y): Box => [8, y, 144, 10, 0.07, 2])]
  ],
  hours: [
    [TITLE, [8, 30, 144, 30, 0.1, 3], line(8, 68, 100), line(8, 76, 120), line(8, 84, 80)],
    [TITLE, line(104, 18, 48, 0.5), [8, 30, 144, 30, 0.1, 3], line(8, 68, 100), line(8, 76, 120), line(8, 84, 80)]
  ]
}

/** A picture of the made-up screen. `mark` draws the ring he placed when he pointed at it. */
export function Picture({ shot, after = false, mark = false, className }: { shot: Shot; after?: boolean; mark?: boolean; className?: string }) {
  const boxes = [BAR, ...SHOTS[shot][after ? 1 : 0]]
  return (
    <svg
      viewBox="0 0 160 100"
      role="img"
      aria-label={after ? 'After' : 'Before'}
      preserveAspectRatio="xMidYMid slice"
      className={cn('block aspect-[16/10] w-full rounded-lg bg-(--stage) text-foreground outline outline-1 -outline-offset-1 outline-image-outline', className)}
    >
      {boxes.map(([x, y, width, height, ink, radius = 0], index) =>
        ink < 0 ? (
          <rect key={index} x={x} y={y} width={width} height={height} rx={radius} fill="var(--stage)" />
        ) : (
          <rect key={index} x={x} y={y} width={width} height={height} rx={radius} fill="currentColor" fillOpacity={ink} />
        ))}
      {mark ? <circle cx="80" cy="36" r="9" fill="none" stroke="var(--accent)" strokeWidth="2" /> : null}
    </svg>
  )
}
