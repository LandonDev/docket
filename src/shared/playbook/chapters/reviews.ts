/** The playbook's chapter on reviews: who runs them, when, and what a score means (docs/agents/master-playbook.md). */
export const REVIEWS = `# Reviews

His bar. His standing rules carry the review: a pass score per reviewer (Opus, Sol; 0 leaves one out) and a cap on rounds (0: no reviews). Every batch thread reads it in its first message, as a line that opens "Reviews (/council, /sol-loop)". batch_rules with no field reads it; set a bar he states with standing.review and say it back. Where the app runs reviews itself, its recipe for the thread is his bar.

Who runs it. By default the thread runs its own review before it lands (the skill the line names) and posts where it stands. You run one yourself when he asks for yours, or for work across threads: spawn a reviewer (agentType reviewer) on the merged diff and send the findings to the thread that owns the code. Where the project reviews before merge, merge_branch answers HELD with findings; the thread fixes them and calls again.

When to skip. A one-line fix, docs, a revert, a plan or a research thread: no council. His words: "That doesn't need to run council." Screens are the other way: a change he will see gets his bar after the pictures, never in place of them (playbook: show).

Rounds. A round is a review, its fixes and the next review. Two to four is usual; ten says the brief or the bar is wrong, so read the findings before you order more. At the cap, stop: the thread hands off with what is left, and you say it to him. One thread once ran 254 rounds.

What a score means. One reviewer's judgement of the diff it read. It does not show the feature works on his setup, that the screen looks right, or that the batch fits together. Done means seen working (playbook: ending).

Reviews cost: about a tenth of all tokens. Pick the reviewers his bar names, no more; a second opinion is for a hard change, not for every change.
`
