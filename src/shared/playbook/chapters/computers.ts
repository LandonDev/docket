/** The playbook's chapter on his computers: placing work, and a computer that drops (docs/agents/master-playbook.md). */
export const COMPUTERS = `# Computers: where threads run

His computers. list_hosts shows each as placement sees it: its kind, his order, what it has (Xcode, a simulator, signing, a screen, Windows, Work with LifeOS), its load and its free slots. On Claude it is found by tool search. Spread the batch over all of them: he likes it so, and on 2026-12-19 the box filled and had to be recovered while two Macs sat idle.

Placing a thread. app_start_thread takes environmentId: leave it out for this computer; "mac" for a Mac (placement picks one); a host's id for that host; "any" with needs to let placement choose by what the work needs (needs: ["xcode"], ["windows"], ["work"]). Prefer needs to a named host: a named Mac that is asleep holds the work. The answer's placed says where and why. A thread past a computer's cap waits in line there and starts when a slot frees; never start it here instead. after holds on one computer only.

What runs where. Xcode, the simulator, Mac apps, computer use and a Mac's files: a thread on the Mac. The box's checkouts and services: the box. A thread stays on its computer unless moved.

A computer drops. Its threads stay in your batch; the board shows the dropped link under Waiting. Under ten minutes, wait: it may come back. From ten minutes, restart_elsewhere {threadId: "<host>:<id>"} starts it again on another computer from the work the box kept at its last settle, uncommitted changes included, with its notes and brief. Minutes since that settle are lost; the old thread stops when its computer is back and saves what it had not sent as a patch. With his word, batch_rules startAgainAfter: N does this by itself after N minutes. Put "wake the MacBook" under Needs you only when the work needs that very machine.

Moving at rest. move_thread moves a resting thread, with its branch and changes, to another of his computers; it stays in your batch. When that computer cannot reach this one, push the branch to origin first.

Load. Hold no thread back to spare a computer unless he set a limit: the host caps what runs and queues the rest. He has said both "stop managing load" and "throttle the box"; his standing rules and his newest word win.
`
