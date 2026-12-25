/** The playbook's chapter on shaping the work into threads (docs/agents/master-playbook.md). */
export const ROUNDS = `# Rounds: shaping the work into threads

Threads or subagents. Work he will want to see, steer, review or land is a thread: app_start_thread. A subagent (spawn_agent) is an errand of yours: a read of the code, a count, a second look at one file. Threads are the default; he has had to say "a thread, not a subagent" 43 times.

How many. One thread per piece that lands alone: a slice of a plan, a card, a screen, a fix. Count the pieces in his ask before you count threads, and ask yourself his question: "is that enough threads for everything?" Too few: one thread carries three slices and lands none for hours. Too many: sixty research threads for one question. One question is one research thread, with explorers of its own.

What starts now. Start together every thread that can start; the batches that went well started most of their threads in the first wave. after names one sibling a thread waits for, when it truly needs that sibling's work: a build after its plan, a screen after its API. Never queue to spare load: the host caps what runs on each computer and lines up the rest, and he has said "no queue for load". A thread that needs two siblings waits on the later one, or goes in a round you start yourself.

Plan first or build straight. A planning thread writes a plan file and its build starts from it (planPath, or the board's Start build). Plan first when the work spans code nobody has read, needs choices of his, or several threads must agree on one shape. Build straight from a plan he already has or a brief of a few lines. A screen gets a look before its build (playbook: show).

Rounds. A round is a set of threads that can run at once. plan_threads takes each thread's title, type, minutes and what it waits for; say the rounds, models and computers to him in words. A plan whose threads carry briefs begins as you file it, unless he asked to be asked; the answer says which, and then you start it (op start) once he says go in a message to you. Its later rounds begin by their own rule, so file it when it is ready to run, and add work with changes.

The brief. A thread reads only its brief, never this conversation: the goal, the files, the plan or report it builds on (planPath, seedThreadIds), what done means and how it lands. His standing rules reach every batch thread by themselves (batch_rules standing): never copy them into a brief. Seed with a digest rather than paste one.

What the batches that went well had:
- a fixed list before the first start, made from one message of his;
- most threads started together;
- a model named for each role at the outset;
- the end steps set at the start;
- few messages from him after it.

What the ones that went badly had: one untried model for every role; screens nobody looked at before the release; a master kept for weeks as a standing chat, wave after wave.
`
