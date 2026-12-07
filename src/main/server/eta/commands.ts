/**
 * What a shell command a thread runs is, so its time is kept with its own kind
 * (`command/<key>`, host.ts): the port of the ETA research's classify.py
 * (.temp-code/reports/eta/operations.md §2.2). The command is unwrapped from
 * `bash -c`, its heredocs dropped, split into segments with quotes kept whole,
 * each segment stripped of its prefixes and matched against RULES. A segment
 * piped into is never classified, and a quoted string never matches.
 */

/** What a command runs. */
export interface CommandClass {
  /** every kind found in the command's segments, the costliest first (a chain `typecheck && vitest x` has two) */
  kinds: string[]
  /** the kind that carries the time; 'other' when there is none */
  primary: string
  /** the command is that one operation and nothing else that costs time */
  pure: boolean
  /** what moves a kind's time: vitest_n, vitest_list, vitest_project, gate_tier, gate_only, shot, e2e, frozen, rebase_op, push_master, sleep_s */
  detail: Record<string, unknown>
  /** the folders it changes into */
  dirs: string[]
  /** it runs through the heavy queue (`.temp-code/bin/heavy`) */
  heavy: boolean
}

/** The kind of a segment's head; the first match wins, so the order matters. */
const RULES: [string, RegExp][] = [
  ['release', /^(?:bun (?:\S*\/)?scripts\/release\.ts|(?:bun|npm) run release(?::publish)?\b|(?:\S*\/)?scripts\/release-publish(?:-win)?\.sh)/],
  ['gate', /^(?:(?:bun|npm) run gate\b|bun (?:\S*\/)?scripts\/gate\.ts\b)/],
  ['journeys', /^(?:(?:bun|npm) run journeys\b|bun (?:\S*\/)?scripts\/journeys\/run\.ts\b)/],
  ['docket_walk', /^(?:(?:bun|npm) run script:docket-walk\b|bun (?:\S*\/)?scripts\/journeys\/docket-walk\.ts\b)/],
  ['preview_smoke', /^(?:(?:bun|npm) run script:preview-smoke\b|bun (?:\S*\/)?scripts\/ui-preview-smoke\.ts\b)/],
  ['e2e', /^(?:(?:bun|npm) run script:e2e-[\w-]+|(?:bun|node|tsx|bunx tsx|npx tsx|bun --preload \S+|bun --bun) (?:\S*\/)?scripts\/e2e-[\w.-]+\.(?:ts|mjs|js))/],
  ['build', /^(?:(?:bunx |npx |bun x )?electron-vite build\b|(?:bun|npm) run build\b(?!:))/],
  ['dev_instance', /^(?:(?:bunx |npx |bun x )?electron-vite (?:dev|preview)\b|(?:bun|npm) run (?:dev|dev:prod|preview)\b)/],
  ['typecheck', /^(?:(?:bun|npm) run typecheck\s*$|bun (?:\S*\/)?scripts\/typecheck\.ts\b)/],
  ['typecheck_node', /^(?:(?:bun|npm) run typecheck:node\b|(?:bunx |npx |bun x |node_modules\/\.bin\/)?tsc\b[^\n]*\btsconfig\.node\.json\b)/],
  ['typecheck_web', /^(?:(?:bun|npm) run typecheck:web\b|(?:bunx |npx |bun x |node_modules\/\.bin\/)?tsc\b[^\n]*\btsconfig\.web\.json\b)/],
  ['tsc_other', /^(?:bunx |npx |bun x |node_modules\/\.bin\/)?tsc\b/],
  ['vitest', /^(?:(?:bunx |npx |bun x |bun --bun x |bun --bun |node_modules\/\.bin\/)?vitest\b|(?:bun|npm) run (?:test|vitest|test:jsdom|test:node)\b)/],
  ['bun_test', /^bun test\b/],
  ['check_bundle', /^(?:(?:bun|npm) run check:bundle\b|bun (?:\S*\/)?scripts\/check-bundle-size\.ts\b)/],
  ['ui_preview', /^(?:(?:bun|npm) run ui:preview\b|bun (?:\S*\/)?scripts\/ui-preview\.ts\b)/],
  ['gen_swift', /^(?:(?:bun|npm) run gen:swift(?:-computer)?\b|bun (?:\S*\/)?scripts\/gen-swift-(?:contract|computer)\.ts\b)/],
  ['bun_install', /^bun (?:install|i)\b/],
  ['git_worktree_add', /^git (?:-C \S+ )?worktree add\b/],
  ['git_fetch', /^git (?:-C \S+ )?fetch\b/],
  ['git_rebase', /^git (?:-C \S+ )?rebase\b/],
  ['git_push', /^git (?:-C \S+ )?push\b/],
  ['git_commit', /^git (?:-C \S+ )?commit\b/],
  ['git_merge', /^git (?:-C \S+ )?merge\b/],
  ['git_pull', /^git (?:-C \S+ )?pull\b/],
  ['git_clone', /^git clone\b/],
  ['swift', /^(?:swift (?:build|test)\b|\S*\/swift (?:build|test)\b)/],
  ['soak', /^bun (?:\S*\/)?scripts\/measure-renderer-soak\.ts\b/],
  ['lint', /^(?:(?:bunx |npx )?eslint\b|(?:bun|npm) run lint\b|(?:bunx |npx )?biome\b)/],
  ['wait_loop', /^(?:until|while)\b/],
  ['sleep', /^sleep\b/]
]

/** Kinds by the time they carry: a command's primary is the first it holds. */
const PRIORITY = ['release', 'gate', 'soak', 'journeys', 'e2e', 'docket_walk', 'preview_smoke', 'build', 'vitest_suite', 'typecheck', 'typecheck_node', 'typecheck_web', 'vitest_files', 'ui_preview', 'dev_instance', 'swift', 'bun_install', 'git_clone', 'git_worktree_add', 'git_rebase', 'git_pull', 'git_merge', 'git_push', 'git_fetch', 'git_commit', 'check_bundle', 'gen_swift', 'tsc_other', 'lint', 'bun_test', 'wait_loop', 'sleep']

/** Heads that cost nothing an estimate cares about: reads, moves, prints. */
const TRIVIAL = new Set('cd export echo printf ls cat head tail grep rg egrep fgrep wc sed awk cut sort uniq tr pwd true false date mkdir ln cp mv rm touch test [ [[ stat realpath readlink basename dirname which type command jq tee xargs find du df source . set unset shopt sleep0 git'.split(' '))
const GIT_TRIVIAL = /^git (?:-C \S+ )?(?:status|log|diff|show|rev-parse|branch|remote|config|ls-files|ls-tree|cat-file|describe|tag|stash|add|reset|checkout|switch|restore|worktree list|worktree remove|worktree prune|merge-base|blame|grep|shortlog|for-each-ref|symbolic-ref|name-rev|rev-list|cherry|log)\b/
const TOOLS = new Set(['bun', 'bunx', 'npx', 'npm', 'node', 'git', 'tsc', 'vitest', 'swift', 'electron-vite', 'eslint', 'python3', 'bash', 'sh'])
const PREFIX_WORDS = new Set(['nohup', 'time', 'command', 'exec', 'setsid', 'caffeinate', 'sudo', 'builtin'])
const VITEST_VALUE_FLAGS = new Set(['--reporter', '--project', '-t', '--testNamePattern', '--config', '-c', '--pool', '--maxWorkers', '--minWorkers', '--root', '-r', '--dir', '--outputFile', '--environment', '--testTimeout', '--shard', '--poolOptions.forks.singleFork', '--exclude', '--hookTimeout', '--retry', '--mode', '--sequence.concurrent', '--coverage.include', '--include'])
const VITEST_WORDS = new Set(['vitest', 'x', 'run', 'test', 'test:jsdom', 'test:node'])

const HEREDOC = /<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?(?:\n\2[ \t]*(?=\n|$)|(?=\n?$))/g
const OPEN_HEREDOC = /<<-?\s*['"]?\w+['"]?[\s\S]*$/
const SEPARATOR = /^[;&|()]+$/

/**
 * Python's shlex in posix mode with whitespace_split: quotes kept whole, a
 * backslash escapes. With `shell`, runs of `;&|()` are tokens of their own and
 * `#` starts a comment. Throws on an open quote or a trailing backslash.
 */
function shlex(s: string, shell: boolean): string[] {
  const punct = shell ? ';&|()' : ''
  const isSpace = (ch: string): boolean => ' \t\r\n'.includes(ch)
  const skipLine = (): void => {
    const nl = s.indexOf('\n', i)
    i = nl < 0 ? s.length : nl + 1
  }
  const out: string[] = []
  let i = 0
  let state = ' '
  while (state !== 'end') {
    let token = ''
    let quoted = false
    let back = 'a'
    for (;;) {
      const ch = i < s.length ? s[i++] : ''
      if (state === ' ') {
        if (!ch) state = 'end'
        else if (isSpace(ch)) continue
        else if (shell && ch === '#') skipLine()
        else if (ch === '\\') [back, state] = ['a', '\\']
        else if (punct.includes(ch)) [token, state] = [ch, 'c']
        else if (ch === '"' || ch === "'") state = ch
        else [token, state] = [ch, 'a']
        if (state === 'end') break
      } else if (state === 'a' || state === 'c') {
        if (!ch) {
          state = 'end'
          break
        }
        if (isSpace(ch) || (shell && ch === '#')) {
          if (!isSpace(ch)) skipLine()
          state = ' '
          if (token || quoted) break
        } else if (state === 'c') {
          if (punct.includes(ch)) token += ch
          else {
            i--
            state = ' '
            break
          }
        } else if (ch === '"' || ch === "'") state = ch
        else if (ch === '\\') [back, state] = ['a', '\\']
        else if (!punct.includes(ch)) token += ch
        else {
          i--
          state = ' '
          if (token || quoted) break
        }
      } else if (state === '\\') {
        if (!ch) throw new Error('No escaped character')
        if ((back === '"' || back === "'") && ch !== '\\' && ch !== back) token += '\\'
        token += ch
        state = back
      } else {
        quoted = true
        if (!ch) throw new Error('No closing quotation')
        if (ch === state) state = 'a'
        else if (ch === '\\' && state === '"') [back, state] = [state, '\\']
        else token += ch
      }
    }
    if (token || quoted) out.push(token)
  }
  return out
}

/** The script inside `bash -c '…'` (Codex's `/bin/bash -lc "…"`); null for anything else. */
function unwrapBashC(s: string): string | null {
  const m = /^\s*(?:\/bin\/|\/usr\/bin\/)?(?:bash|sh|zsh)\s+-l?c\s+([\s\S]*)$/.exec(s)
  if (!m) return null
  const rest = m[1].trim()
  try {
    return shlex(rest, false)[0] ?? ''
  } catch {
    if (rest[0] !== '"' && rest[0] !== "'") return rest
    return /["']$/.test(rest.slice(1)) ? rest.slice(1, -1) : rest.slice(1)
  }
}

/** The command's segments, each with whether it is piped into. */
function segments(command: string): [string[], boolean][] {
  const s = command
    .replace(HEREDOC, ' __heredoc__\n')
    .replace(OPEN_HEREDOC, ' __heredoc__')
    .replace(/\\\n/g, ' ')
    .replace(/\n/g, ' ; ')
    .replace(/\d*>&\d+|&>>?/g, ' ')
    .replace(/\d*>>?\s*(?=[^\s&|;])\S+/g, ' ')
  let tokens: string[]
  try {
    tokens = shlex(s, true)
  } catch {
    // Open quotes (a command cut short): a crude split.
    tokens = s.split(/(&&|\|\||;|\||\(|\))/).flatMap((p) => (/^(?:&&|\|\||;|\||\(|\))$/.test(p) ? [p] : p.split(/\s+/).filter(Boolean)))
  }
  const segs: [string[], boolean][] = []
  let cur: string[] = []
  let piped = false
  for (const t of [...tokens, ';']) {
    if (!SEPARATOR.test(t)) {
      cur.push(t)
      continue
    }
    if (cur.length) segs.push([cur, piped])
    cur = []
    piped = t === '|'
  }
  return segs
}

/** A segment without its prefixes (`VAR=x`, env, timeout, nice, heavy, …); empty for one that costs nothing. */
function strip(tokens: string[], into: { dirs: string[]; heavy: boolean }): string[] {
  const t = [...tokens]
  const flags = (withValue: string[]): void => {
    while (t.length && t[0].startsWith('-')) if (withValue.includes(t.shift()!) && t.length) t.shift()
  }
  while (t.length) {
    const w = t[0]
    const base = w.slice(w.lastIndexOf('/') + 1)
    if (['do', 'then', 'else', 'elif', 'if', '!', '{'].includes(w) && t.length > 1) t.shift()
    else if (['done', 'fi', 'esac', '}', 'do', 'then', 'else', 'export', 'source', '.'].includes(w)) return []
    else if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) t.shift()
    else if (w === 'env') {
      t.shift()
      while (t.length && (t[0].startsWith('-') || t[0].includes('='))) {
        if (t[0] === '-u' || t[0] === '--unset') t.shift()
        t.shift()
      }
    } else if (w === 'cd') {
      if (t.length > 1 && t[1] !== '-') into.dirs.push(t[1])
      return []
    } else if (w === 'timeout' || w === 'gtimeout') {
      t.shift()
      flags(['-s', '-k', '--signal', '--kill-after'])
      if (t.length && /^\d+[smhd]?$/.test(t[0])) t.shift()
    } else if (w === 'nice') {
      t.shift()
      if (t[0] === '-n') t.splice(0, 2)
      else if (t.length && /^-\d+$|^-n\d+$/.test(t[0])) t.shift()
    } else if (w === 'ionice') {
      t.shift()
      flags(['-c', '-n', '-p'])
    } else if (w === 'stdbuf' || w === 'flock') {
      t.shift()
      flags([])
      if (w === 'flock') t.shift()
    } else if (w.includes('/') && TOOLS.has(base)) t[0] = base
    else if (base === 'heavy') {
      into.heavy = true
      t.shift()
      while (t.length && ['--tc', '--now', '--low'].includes(t[0])) t.shift()
    } else if (PREFIX_WORDS.has(w)) {
      t.shift()
      if (w === 'sudo') flags([])
    } else break
  }
  return t
}

/** The filters after `vitest [run]` or `bun run test`. */
function vitestFiles(rest: string[]): string[] {
  const files: string[] = []
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    if (['run', 'related', '--'].includes(a) && !files.length) continue
    if (a.startsWith('-')) {
      if (!a.includes('=') && VITEST_VALUE_FLAGS.has(a)) i++
      continue
    }
    if (/^(?:>|2>|&>|__heredoc__)/.test(a) || a === '2>&1') continue
    files.push(a)
  }
  return files
}

function classify(command: string, cwd: string | undefined): { c: CommandClass; other: boolean } {
  const s = command.replaceAll(' \\n ', '\n')
  const kinds: string[] = []
  const detail: Record<string, unknown> = {}
  const into = { dirs: [] as string[], heavy: false }
  let other = false
  for (const [tokens, piped] of segments(unwrapBashC(s) ?? s)) {
    if (piped) continue
    const t = strip(tokens, into)
    if (!t.length) continue
    if (['bash', 'sh', 'zsh', '/bin/bash', '/bin/sh'].includes(t[0]) && t.length >= 3 && ['-c', '-lc', '-ec'].includes(t[1])) {
      const sub = classify(t[2], cwd)
      kinds.push(...sub.c.kinds)
      into.dirs.push(...sub.c.dirs)
      into.heavy ||= sub.c.heavy
      other ||= sub.other
      Object.assign(detail, sub.c.detail)
      continue
    }
    const head = t.slice(0, 12).join(' ')
    let kind = RULES.find(([, re]) => re.test(head))?.[0]
    if (!kind) {
      if (!TRIVIAL.has(t[0]) || (t[0] === 'git' && !GIT_TRIVIAL.test(head))) other = true
      continue
    }
    if (kind === 'vitest') {
      let rest = t.slice(1)
      while (rest.length && VITEST_WORDS.has(rest[0])) rest = rest.slice(1)
      const files = vitestFiles(rest)
      kind = files.length ? 'vitest_files' : 'vitest_suite'
      detail.vitest_n = Number(detail.vitest_n ?? 0) + files.length
      detail.vitest_list = [...((detail.vitest_list as string[] | undefined) ?? []), ...files]
      if (t.includes('--project')) detail.vitest_project = t[t.indexOf('--project') + 1] ?? ''
    } else if (kind === 'gate') {
      detail.gate_tier = /--tier[= ](\w+)/.exec(head)?.[1] ?? 'default'
      const only = /--only[= ](\S+)/.exec(head)
      if (only) detail.gate_only = only[1]
    } else if (kind === 'ui_preview') detail.shot = t.some((x) => x.startsWith('--shot'))
    else if (kind === 'e2e') detail.e2e = /e2e-([\w-]+)/.exec(head)?.[1] ?? ''
    else if (kind === 'bun_install') detail.frozen = t.includes('--frozen-lockfile')
    else if (kind === 'git_rebase') detail.rebase_op = t.find((x) => ['--continue', '--abort', '--skip'].includes(x)) ?? 'start'
    else if (kind === 'git_push') detail.push_master = t.slice(2).some((x) => /(^|:)master$/.test(x))
    else if (kind === 'sleep') detail.sleep_s = Number(/^sleep (\d+(?:\.\d+)?)/.exec(head)?.[1] ?? 0)
    kinds.push(kind)
  }
  const ks = [...new Set(kinds)].sort((a, b) => PRIORITY.indexOf(a) - PRIORITY.indexOf(b))
  if (ks.includes('wait_loop') && ks.includes('sleep')) ks.splice(ks.indexOf('sleep'), 1)
  return { c: { kinds: ks, primary: ks[0] ?? 'other', pure: ks.length <= 1 && !other, detail, dirs: into.dirs, heavy: into.heavy }, other }
}

/** What a shell command runs (classify.py's classify). Never null: a command of nothing known is primary 'other'. `cwd` is taken as classify.py takes it, and not read yet. */
export function classifyCommand(command: string, cwd?: string): CommandClass {
  return classify(command, cwd).c
}

/** Kinds whose time is not the work's: a wait, a sleep, or nothing known. */
const UNTIMED = new Set(['wait_loop', 'sleep', 'other'])

/** A kind's key on its own, with the detail that moves its time twofold. */
function kindKey(kind: string, detail: Record<string, unknown>): string {
  if (kind === 'vitest_suite') return 'vitest/whole'
  if (kind === 'vitest_files') {
    const files = (detail.vitest_list as string[] | undefined) ?? []
    const n = files.length
    const count = n <= 1 ? '1' : n <= 3 ? '2-3' : n <= 10 ? '4-10' : '11+'
    return `vitest/${count}/${files.every((f) => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(f)) ? 'explicit' : 'pattern'}`
  }
  if (kind === 'e2e') return detail.e2e ? `e2e/${String(detail.e2e)}` : 'e2e'
  if (kind === 'gate') return `gate/${String(detail.gate_only ?? (detail.gate_tier && detail.gate_tier !== 'default' ? detail.gate_tier : 'commit'))}`
  return kind
}

/**
 * The key a command's time is kept under, without `command/`; null for one with
 * nothing worth timing (reads, `sleep`, a wait loop). A chain of different kinds
 * is `chain/<a>+<b>` (vitest's two kinds read as `vitest`, sorted, at most the
 * three costliest) when every kind in it is worth timing; else its primary's key.
 */
export function commandKey(c: CommandClass): string | null {
  if (UNTIMED.has(c.primary)) return null
  const names = [...new Set(c.kinds.map((k) => (k.startsWith('vitest_') ? 'vitest' : k)))]
  if (names.length > 1 && !c.kinds.some((k) => UNTIMED.has(k))) return `chain/${names.slice(0, 3).sort().join('+')}`
  return kindKey(c.primary, c.detail)
}

const LOAD_CLASS: Record<string, 'tsc' | 'build' | 'tests'> = {
  typecheck: 'tsc', typecheck_node: 'tsc', typecheck_web: 'tsc', tsc_other: 'tsc', gate: 'tsc',
  build: 'build', e2e: 'build', journeys: 'build', docket_walk: 'build', preview_smoke: 'build',
  vitest: 'tests', vitest_files: 'tests', vitest_suite: 'tests', bun_test: 'tests'
}

/** How a kind stretches with the box's load: 'tsc' and 'build' are CPU-bound runs, 'tests' spread over the cores; null for git, installs and the rest. */
export function loadClass(kind: string): 'tsc' | 'build' | 'tests' | null {
  return LOAD_CLASS[kind] ?? null
}
