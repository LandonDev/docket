# Saved Excel controls

`src/shared/work/excelView/controls.ts` reads the package and Work-kit snapshot
without changing either. `context.ts` opens only requested ZIP parts and defers
sheet XML until a reader needs it. Keep the pinned ZIP and XML imports in
`xml.ts`. The view allows 24 MiB per part, 96 MiB of inflation across reads,
and caches at most 16 million XML characters. Control output stops after
10,000 items and warns when it reaches a limit.

For modern checkboxes, follow the style’s `xfComplement` through the property
bag mapper, XFComplement, XFControls and Checkbox. A saved Boolean gives the
answer. An insertion default cannot answer for a blank cell. Leave ordinary
Booleans alone and keep text in a checkbox cell visible.

For a new workbook or a rule edit, `sheets/patch/rules-checkbox.ts` writes
each `checkbox` rule as cell formats. It copies the cell’s own format and
adds the checkbox extension. A blank becomes FALSE. Removing the rule
keeps the answers and leaves shared formats and feature bags intact.

work-kit's import (`xlsx/checkboxes.ts`) reads the same `xfComplement` as a
sheet `checkbox` rule, its cells grouped into column runs under one rule per
tab, so the grid draws and ticks them. `rules-checkbox.test.ts` proves the
trip: written here, imported by work-kit, the same rule, answers and
formats. LibreOffice and an Excel older than the in-cell checkbox see the
TRUE and FALSE beneath; a checkbox cell with a custom number format shows
that format's 1 or 0 there.

For floating controls, match worksheet properties, VML and drawing records by
shape ID. A VML checkbox can hold the only answer over an empty cell. Read
saved states and local linked cells. Show unknown if states disagree or no
answer survives. Radio groups use selection numbers. Never run a button,
read ActiveX payloads, display password text or fetch an external link.

`controls.test.xlsx` is a synthetic XlsxWriter fixture with three VML
checkboxes over empty cells, four modern checkboxes across two tabs, ordinary
Booleans, a note, a text box and a chart sheet. Run `controls.test.ts` after
a Work-kit update.

## What the sheet reader sees

`excelRead.ts` combines saved controls and previews with the grid’s own
chart and picture anchors. It lists objects only at their starting cells.
A chart with both a grid entry and a preview appears once. A partial
preview or a sheet protection notice says nothing about missing checkboxes.
A failed control read still warns before the cell values.

For `rows: "visible"`, `jobs.ts` uses the saved filter row list when present.
Otherwise it applies the filter to the requested rows, even when the filter
column falls outside the request. The same rows disappear from the cell
and object results. For an uncached filter, the reader checks up to 256
columns, 10,000 values per list and 255 characters per condition. A pattern
can have one `*` plus a trailing `*`. Beyond those limits the reader stops
and asks the caller to check in Excel. A normal read still works.

`excelGoogle.wire.test.ts` checks a fetched Mail copy and real workbook
opens. It compares package bytes before and after the read. In
`objects.xlsx`, the filter hides the picture at G2 and keeps G10.
In `charts.xlsx`, J2 holds a sparkline and K2 starts a chart.
