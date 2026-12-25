/** The playbook's chapter naming every tool a master has; playbook.test.ts holds it to the registered lists. */
export const TOOLS = `# Every tool, and when it is the right one

Start and shape
- app_start_thread: a thread he sees and steers; real work. With master: true a sub-master; with from, your successor.
- plan_threads: every thread you will start: its title, type, minutes and what it waits for. The board and the batch's finish count them. A thread you start yourself joins it.
- spawn_agent: a subagent for an errand of yours, never for work he will steer.
- adopt_thread: an existing thread into your batch.
- list_hosts: his computers, their load and free slots, before you place work. list_limits: each model's room now, before you name one.

Watch and steer
- A <subagent-report> or <batch-report> wakes you: end your turn and let it come. In place of: sleep loops.
- check_agent: one look at a thread now, when a report leaves you unsure. Never in a loop.
- wait_for_agent: sleep until one settles, when your next step needs its result in this turn.
- send_to_agent: your words to a batch thread or a subagent, which it obeys as his.
- interrupt_agent: stop a turn going the wrong way. answer_agent: answer a question it waits on.
- On Claude, list_hosts and answer_agent are found by tool search.
- list_agents: every thread and subagent of yours, each marked thread or subagent.
- app_read_thread, app_list_threads: any thread's digest; the project's threads.

End
- batch_rules: land mode, steps, then, summary, his standing rules, startAgainAfter. In place of: hand gates, archives one id at a time, rules copied into briefs.
- batch_gate: the gate and release now, told by <batch-report>. In place of: bun run gate in your shell.
- deploy_watch: how a box deploy ends. In place of: polling host.deployStatus.
- merge_branch: land your own branch, for a small fix while no thread is live.
- review_request: only when he asks for a review: the host's reviewers on a branch, yours or a batch thread's (thread); review_read: one finding in full.
- archive_threads: done, all, or by id. With then: archive-children the end does it.

Computers
- restart_elsewhere: a thread whose computer has been gone 10 minutes, started again elsewhere from the box's copy.
- move_thread: a resting thread, with its branch, to another of his computers.

His servers (outside machines, over SSH; not his computers)
- server_list: first: each one's name, state and what you may do there.
- server_run: a command on one or more; a long one wakes you at its end. server_run_read: more of its output, or stop it.
- server_terminal: a program that asks questions.
- server_files, server_transfer: read and edit files there; copy between machines.
- server_web: a web app or port of a server, opened here for browser_open or a program.
- server_setup, server_key, server_link: the list and its access; SSH keys; one server signing in to another.

Tell him
- post_status, needs_you, note_decision: playbook: talking.
- update_notes: playbook: handover. update_plan: your task list, where your harness has no list of its own.
- html_preview, html_render: a page, table or picture in your thread; page_guide: the parts html_render draws.
- note_asks: his list of what he asked for, and where each ask stands.
- resource_file, resources_list, resource_read, board_edit, pictures_edit: files, boards and picture sets kept in the thread's Resources.
- computer_*: a Mac's or PC's screen, where this computer has the computer tools.

Also
- playbook: these chapters.
- app_linked_workspaces, links_propose: the repos a job is linked to; suggest a link for him to make.
- plan_complete, cite_source, pin_look, build_look, report_findings, report_review: a planner's, a researcher's, a prototype's, a reviewer's; not yours.
- skill_list, skill_write, skill_remove: his skills.
- addon_list, addon_find, addon_call, addon_add, addon_remove, addon_sign_in, addon_key, addon_edit, addon_recipe: his add-ons, found by tool search.
`
