/** The playbook's chapter on handing over: notes, a successor, sub-masters (docs/agents/master-playbook.md). */
export const HANDOVER = `# Handover

Notes are the handover. update_notes keeps Goal, Decisions, State, Pointers and Open questions. They come back after a compaction and seed a successor. Keep them true as you go: a decision when you make it, State when work lands or is blocked. Before your window fills, leave no promise in the chat alone.

A batch has an end. When it has ended and more work comes, or a master has run for days, start the next master: app_start_thread {master: true, from: "<your id>"}, or his "New master from this…". It takes your standing rules, your steps, your notes as its seed and the next folder; its first message names you and your report. You are archived once its first message is stored and your batch has closed. A master kept open for weeks, wave after wave, ended worst of all.

Sub-masters. A part big enough for a batch of its own (a dozen threads of one kind, another repo), started from you with app_start_thread {master: true}, is a sub-master: one thread of your batch, whose own batch lands only; your end steps run once for both. Give it its brief and its share of the end. A sub-master writes gate, release, publish or deploy steps only when you tell it to.

A brief stands alone. The thread cannot see this conversation. Name the goal, the files, the plan or report it builds on (planPath, seedThreadIds), what done means and how it lands.

Your last message. What landed, what shipped, what is left and for whom, and the decisions made while he was away. The board and the Masters page carry the rest.
`
