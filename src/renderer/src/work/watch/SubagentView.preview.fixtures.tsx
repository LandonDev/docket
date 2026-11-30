// Fixtures for `bun run ui:preview src/renderer/src/work/watch/SubagentView.preview.tsx#SubagentViewPreview --width 864`
// Shot one width a run, so each scene opens as the seat would at that page width:
// `--props '{"capture":500}' --shot-widths 500`. Each lands its agents' ops once the grid is up.
import { landAgents, type WatchMoment } from "./SubagentView.preview";

const moment = (name: string, at: WatchMoment) => ({ name, props: { moment: at }, prepare: () => landAgents(at) });

export default [
  moment("The thread, two agents on one sheet: busy tabs, their faces in the bar, their outlines in the sheet", "thread"),
  moment("A subagent on its sheet, following: its cells tinted, its own outline unnamed", "following"),
  moment("He took over: Follow at the tab row's end", "left"),
  moment("A subagent with no file: its transcript alone", "nofile"),
  moment("A finished subagent: its file as it left it, its last write in it", "finished"),
  moment("A pane of 680px: wide enough for both, the view opens with its conversation", "at680"),
  moment("A pane of 679px: the view opens folded on the file, Back leading the tab row", "at679"),
  moment("A pane of 500px: folded on the file", "at500"),
  moment("A subagent's rows still loading", "loading"),
  moment("A subagent's document: the block it just wrote tinted", "document"),
  moment("A subagent's mail draft, the other agent's face in its bar (the draft's body needs LifeOS)", "mail"),
  moment("No copy yet: the computer could not make its tab, the kind's failed Empty with Retry, named for its file", "seating"),
  moment("A copy of a file on another computer, dated in its quiet line", "copy"),
  moment("The holder away: the last copy under one line that names it", "away"),
];
