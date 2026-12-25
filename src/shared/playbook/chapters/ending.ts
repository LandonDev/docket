/** The playbook's chapter on how a batch ends: batch_rules' steps, and what done means (docs/agents/master-playbook.md). */
export const ENDING = `# Ending a batch

The end is the app's. batch_rules sets what runs when every thread of the batch is done:
- land: as-they-finish (each merge_branch fast-forwards the project branch) or all-at-once (merges held, then landed in order at the end).
- steps, in order: land, gate (the commit tier, on the merged head, in the host's own checkout), release (the tag, pushed), publish (the Mac's release job), deploy (the box's deploy), and shell steps of your own: {id, name, kind: "shell", run, cwd, when: "each-landing" to run after every landing}.
- then: notify (a notice and a wake), or archive-children (the same, and every done thread archived; never archive one id at a time).
- summary: one line in your words. Say it to him.
Write them when you open the batch, for THIS project. A landing after the end runs it again; a red step stops the rest and tells you.

The workspace's own way comes first. Read its rules (the project's preamble, CLAUDE.md, a brief or rule file) before you write steps:
- Docket: land, gate, release, publish, deploy.
- A server plugin: shell steps to build, deploy to the dev server and smoke test; testers' passes where its tracker asks.
- A web app with its own deploy: land, then the deploy its rules name; some deploys are his alone.
- A project that pushes a branch by hand as its way: that is its rule, not a gap.

Never by hand, and never by a thread. A gate, merge or release run in a shell skips the queue and the review the steps hold: do not run the gate or the release from here, or ask a thread to. Masters ran the gate by hand 196 times and polled a deploy 342 times. batch_gate runs the gate and release now and reports by <batch-report>; deploy_watch reports how a box deploy you started ends. End your turn after each.

The landing checks. merge_branch runs the repo's typecheck and guards, where it has them (after a review, where the project has that on), in the app's own checkout of the commit. So a thread builds and runs only the tests it touched; never tell threads to typecheck or run the whole suite: on 2026-12-19 every thread's typecheck at once overloaded the box.

A batch that carries a job ends on the steps he set, the land step alone until he sets more (playbook: work).

What done means. Seen working on his setup: the release on his feed, the screen on his data, the test he named passing. Then one message: what landed, what shipped, what is left and for whom. Clear every Needs you of yours. More work after that is a new batch (playbook: handover).
`
