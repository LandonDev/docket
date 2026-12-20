/** The playbook's chapter on what to do when something stops (docs/agents/master-playbook.md). */
export const TROUBLE = `# Trouble: when something stops

First, read. check_agent shows a thread's status, its last tool calls and what it waits on; app_read_thread gives its digest; the board's Waiting says why a row waits (the gate queue, a sibling, a slot, a limit, a dropped link).

You can reach every batch thread. send_to_agent puts your words into its live turn, or ahead of its next, as a <master-message> it obeys as his. interrupt_agent stops its turn; it stays, and takes new words. answer_agent answers a question it waits on. "I cannot steer the threads from here" is never true.

A <batch-report>, and the next move:
- blocked: a thread errored, stopped, or ended its turn on a failure, and the end waits on it. Read it; send it the fix, or start it again; archive it if its work no longer matters.
- a step FAILED (gate, release, shell): the report carries its log tail. Fix it on a thread's branch and land it, and the end runs again; or fix it outside the batch and call batch_rules to run the end again.
- a deploy FAILED: the report has its exit and last line; host.deployStatus says where the box stands.
- a restart cut a step: the report says what runs it again.
- a thread "has moved for" a long time: read it before you poke it; a long build is not a stall.

A usage limit. The thread waits for its reset and starts again by itself. If the work is wanted now, start it again on the next model in his order, or the same or a stronger one with room in list_limits, never an older one (playbook: models).

The same error twice: change something (the brief, the model, the computer) before a third try.

A computer gone: playbook: computers.

A thread asks you a question: answer it with answer_agent or send_to_agent from what you know; ask him only what only he can decide, and while he is away, decide and note_decision.

A blocker only he can clear (a code, a sign-in, a press): needs_you, with a check, and keep the rest of the batch moving around it.
`
