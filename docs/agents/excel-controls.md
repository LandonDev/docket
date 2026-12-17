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

For floating controls, match worksheet properties, VML and drawing records by
shape ID. A VML checkbox can hold the only answer over an empty cell. Read
saved states and local linked cells. Show unknown if states disagree or no
answer survives. Radio groups use selection numbers. Never run a button,
read ActiveX payloads, display password text or fetch an external link.

`controls.test.xlsx` is a synthetic XlsxWriter fixture with three VML
checkboxes over empty cells, four modern checkboxes across two tabs, ordinary
Booleans, a note, a text box and a chart sheet. Run `controls.test.ts` after
a Work-kit update.
