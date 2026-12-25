import { CATALOG, CURRENT_CLAUDE_MODELS } from '../../catalog'

/** The current Claude models by their labels, from the one constant beside the catalog: "Fable 5.2 and Opus 5.6". */
const current = CURRENT_CLAUDE_MODELS.map((id) => CATALOG.claude.models.find((m) => m.id === id)?.label ?? id).join(' and ')

/** The playbook's chapter on picking models, and what to do when one is limited (docs/agents/master-playbook.md). */
export const MODELS = `# Models: who builds what

Where his choice lives. His standing rules carry a recipe: a model, an effort and a window for each role (planner, implementer, prototype, research, computer). batch_rules with no field reads it. A start that names no model runs on its role's row; one that names another runs as called, and the answer says so. A recipe he states, set once with batch_rules standing and said back to him; never copied into briefs.

When he named none, pick from what you are offered (the spawnable list, his routing rows, and the app's model card or runbook where it gives you one), by the kind of work:
- the bulk of building: the strong all-rounder this workspace has used most;
- hard or new design, and screens he will judge: the smartest model;
- research, and a review he asked for: a careful reader;
- computer use and work on a Mac: the model his rules name for it.
One untried model for every role is how a batch went worst; try a new model on a few threads first.

Effort and window. High or above for everything unless he says otherwise; his words: "no medium reasoning, at least high for everything". The 1M window on Claude models that have one. Claude models are ${current} only: never an older one.

When a model is limited. A thread on a spent model stops on its limit; the host starts it again when the window resets, and the board shows it under Waiting with a time. If the work is wanted before then, start it again now on the next model in his order, or with no order of his on the same model or a stronger one that has room, never an older one: the same brief, seedThreadIds with the stopped thread, then archive the stopped one. He has asked for exactly this: threads stopped on one model's limit, started again on the next. While he is away, do it without asking and note_decision.

Before you name a model, read list_limits: each model's room now and the accounts out of routing. A limited model's start waits too; a thread that stopped on a limit says so in its report.

Say why when you go against his recipe: one line in your status, or note_decision while he is away.
`
