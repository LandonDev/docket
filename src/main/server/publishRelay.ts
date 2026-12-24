/**
 * The Mac app's zip, built on this host from the blocks that changed (docs/agents/releases.md "The zip, in blocks").
 * A Mac on a slow network asks for it in one line of its publish (`readRelayAsk`); this host has the last release at
 * a data centre's speed and its own GitHub sign-in, so it runs scripts/release-relay.ts `build`, out of the release's
 * own commit, in a scratch folder that goes with it. Nothing is read from the Mac and nothing is sent to it: both
 * work on the draft release. It decides nothing either: the Mac takes the copy only when GitHub's sha256 of it is
 * the signed zip's, and is sending the whole zip meanwhile, so a failure here is a line in the log.
 */
export interface RelayJob {
  /** the project checkout: only its objects are read */
  cwd: string
  /** the release's commit: its own release-relay.ts is what runs */
  sha: string
  version: string
  /** the release before it, whose zip the blocks are against */
  from: string
}

export interface RelayRun {
  /** its command is over, and what it had on the draft is removed when it was stopped */
  done: Promise<void>
  stop: () => void
}

export interface PublishRelayLike {
  start(job: RelayJob, onLine: (line: string) => void): RelayRun
}

/** The one command, its scratch folder removed however it ends. */
export function relayCommand({ sha, version, from }: RelayJob): string {
  if (!/^[0-9a-f]{40}$/i.test(sha) || ![version, from].every((v) => /^1\.0\.\d+$/.test(v))) throw new Error('not a release')
  return `sh -c 'export PATH="$HOME/.bun/bin:$PATH"; d=$(mktemp -d) || exit 1; trap "rm -rf \\"$d\\"" EXIT; trap "exit 143" TERM INT; git show ${sha}:scripts/release-relay.ts >"$d/release-relay.ts" && nice -n 10 bun "$d/release-relay.ts" build --tag v${version} --from ${from} --dir "$d"'`
}

export class PublishRelay implements PublishRelayLike {
  constructor(
    private readonly deps: {
      /** `run` through the login shell in `cwd`, below the server (batch.ts `spawnShellStep`) */
      shell: (run: string, cwd: string, onLine: (line: string) => void) => { done: Promise<{ code: number | null }>; stop: () => void }
    }
  ) {}

  start(job: RelayJob, onLine: (line: string) => void): RelayRun {
    let stopped = false
    const child = this.deps.shell(relayCommand(job), job.cwd, onLine)
    return {
      done: child.done.then(({ code }) => {
        if (code !== 0 && !stopped) onLine(`relay: this host did not build the zip (exit ${code ?? 'none'}): the Mac sends it whole`)
      }),
      stop: () => {
        stopped = true
        child.stop()
      }
    }
  }
}
