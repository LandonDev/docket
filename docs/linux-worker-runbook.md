# A new Linux worker, from its address to its first thread

One server takes under an hour, most of it waiting. The same steps set up every worker; only the name changes
(`cosmic-worker-1`, `-2`, `-3`…). How it works, and why: [linux-workers.md](agents/linux-workers.md).

The server needs Ubuntu 24.04, x86_64, a public address and root by ssh key. Write its address in place of `IP`.

## What only Landon can do

1. **At the order:** give the provider the public key of "Linux workers" (Settings › Servers › Keys, Copy) and the
   Mac's own `~/.ssh/id_ed25519.pub`. If it takes one key, give the Mac's; if it sends a password instead, step 1's
   other way asks for it on a card.
2. **GitHub**, during step 4: it shows a code and waits 15 minutes; type it at github.com/login/device. Docket's own
   build needs it, and so does every clone and push.
3. **Allow**, at step 5: the Mac shows three words; press Allow when the server shows the same three.
4. **Cosmic's private Maven**, for cosmic-sky's Gradle builds only: `cosmicMavenUser` and `cosmicMavenToken` in
   `/srv/agents/home/.gradle/gradle.properties`, mode 600, owned by `agents`.

Nothing else is typed on the server, and no secret is copied from tempcode-box.

## The steps

Run them on the Mac in a Docket checkout on master. A thread can run them too (last section).

| | Do | Takes | Undo |
|---|---|---|---|
| 1 | `ssh root@IP true`, and once more with the second key (below) | 1 min | nothing changed |
| 2 | `scripts/worker/apply.sh root@IP --hardware short` then `--hardware status` until it says PASS | 11 min | nothing changed |
| 3 | `scripts/worker/apply.sh root@IP --name cosmic-worker-1 --dry-run` | 1 min | nothing changed |
| 4 | the same without `--dry-run`, with `--second-key linux-workers.pub` | 15 to 25 min | reinstall the server; the login rules alone: `/usr/local/lib/docket-worker/undo-access` |
| 5 | Join it (below) | 2 min | Computers › the worker › Remove |
| 6 | Computers › the worker: **Clone all** | 5 to 15 min | delete the checkouts |
| 7 | step 4's command again: it ends in PASS | 1 min | |

**Step 1, the second key.** The setup turns passwords off only after two keys have each opened a login. Ask any
thread: "Add the server at IP and put the Linux workers key on it." It uses `server_setup` and `server_key install`, which
logs in with the key once and so proves it. With no second key, open the provider's console, log in there once, and give step 4
`--console` in its place.

**Step 2** runs as a service, so the connection may drop. A server that has crashed before gets `--hardware long`
(8 hours) and `--long-check` in step 4: Docket is not installed on it until the long check has passed.

**Step 4** stops at the first thing that is wrong and says what to do; the same command goes on from there. The new login
rules and firewall go back by themselves after 15 minutes unless a fresh login came in; the script makes that login.

**Step 5, the join.** On the Mac: Settings › Computers › Add a computer… › Set up a new computer. Name it as in step 4,
Kind: One of my own computers, untick LifeOS and Folders. Make the link, Copy. Then `ssh root@IP`, run `docket-join`, paste at
its prompt (nothing shows), and press Allow on the Mac when both show the same three words. The link works once, for 15 minutes.

After step 7 threads run there: placement takes it from then on, and Computers shows it. No restart anywhere.

## The kernel

Docket's Electron needs AppArmor to put a profile on it. Under Ubuntu's HWE kernel 7.0.0-56 the profile loads and never
attaches; under 6.8, the box's own, it does. Setup installs 6.8, keeps newer HWE kernels off, and stops before it builds
Docket if the profile does not attach. If it stops there, a newer kernel is already installed and boots first. As root:

```bash
awk -F"'" '/^submenu/ {s=$4} /menuentry .*6\.8\.0-.*-generic/ && !/recovery/ {print s">"$4}' /boot/grub/grub.cfg | head -1
```

Put what it prints in `/etc/default/grub` as `GRUB_DEFAULT="…"`, run `update-grub`, have the provider's console at hand,
`reboot`, see `uname -r` say 6.8, then run step 4's command again. That line names one kernel: after a later 6.8 update,
print it and set it again, or remove the 7.0 packages once 6.8 runs and put `GRUB_DEFAULT=0` back.

## Later

- **Update:** Computers › Updates › Update all… brings workers with it. By hand, on the worker as root: `box-update master`.
  One that does not start goes back to the version before.
- **Check:** step 4's command ends in the check, and skips what is done. PASS, or the name of what is missing.
- **Take one out:** Computers › the worker: turn off Start new threads here, then Move…. What stays is named with why;
  a thread at work goes once it rests: press Move… again. Then Remove.
- **It died:** its threads start again elsewhere from the board ("Start again…"), from what they pushed and what the box
  keeps for them. Then Remove.

## From a thread, with no Mac shell

Add the server and put the key on it (step 1). Then by `server_run`, as root:

```bash
apt-get update -q && apt-get install -y git && git clone --depth 1 https://github.com/LandonDev/docket /opt/docket-kit
bash /opt/docket-kit/scripts/worker/hardware-check.sh short        # then: … status
bash /opt/docket-kit/scripts/worker/setup.sh --name cosmic-worker-1 --dry-run
bash /opt/docket-kit/scripts/worker/setup.sh --name cosmic-worker-1  # exits 10 once: run it again in a new call
```

`server_run` keeps one connection open between calls, and `server_setup` test makes no new one, so setup never sees the
fresh login it waits for. Before the second run, end that connection's own `sshd` process on the server: the next call logs in anew.
An open session is no proof, since it began before the new login rules.

The join stays his: he makes the link and pastes it himself, so it is never in a thread.
