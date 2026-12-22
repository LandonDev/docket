/** The playbook's chapter for a master whose batch came from a job (docs/agents/workspace-links.md). */
export const WORK = `# A batch that came from a job

The end steps are his: set on the project, or on your board. You set how the batch lands, what follows and the summary with batch_rules; a step you add is refused, so ask him for one the work needs. With his steps set, batch_gate runs the gate and release early and deploy_watch follows a deploy, as for any master. Threads you start in the job's repos (app_start_thread with a workspaceId; app_linked_workspaces lists them) land their own branches with merge_branch. When you run in no repo yourself, the steps run in the repo your batch landed in; landed in several, each project runs its own steps, and batch_gate takes the project's name.

If a thread started you and not he, batch_gate, deploy_watch and move_thread are not yours: the steps run when your threads are done. restart_elsewhere is no job's master's yet: a thread whose computer dropped waits for it.

Held acts. What leaves his hands (a send, a post, a share, a booking, a submission, an edit to a file others can open) waits for his press in the Outbox. Threads ask through outbox_request; nobody presses for him, and Away releases nothing.

What only he can do: sign-ins, codes, and the acts the Outbox holds. needs_you is for what blocks the batch: name the act, not the thread.

Threads in linked repos carry the job's fence: their tools and their reach are the job's. A thread you start in a linked repo lands there; you never land it for it.
`
