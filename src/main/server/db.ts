import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { ensureNotesTable } from './notes'
import { readSettingsWithPrefix } from './settingsPrefix'
import { keepSteerPoint, readOpenSteers, STEER_REST_MAX_MS, type Stamp } from './openSteers'
import {
  WORKSPACE_SNAPSHOT_MAX_BYTES,
  WorkspaceSnapshotSchema,
  type SessionSearchHit,
  type SessionSearchResult,
  type WorkspaceSnapshot
} from '@shared/contract-m3a'
import { mkdirSync } from 'node:fs'
import { recordFlush, recordSlowFlush, timed, yieldUntilIdle, type ReadKind } from './stalls'
import { ftsAnyQuery, ftsQuery, THREADS_SQL, TURN_ROW_SQL, TurnIndex, turnText, WORK_ROWS_SQL, type BackfillOptions } from './turnIndex'
import type { EventReader } from './dbWorkers'
import type { LastAnswer } from './accountScore'
import { dirname } from 'node:path'
import type { LinkFrom, OpenedRepo, SessionRepo } from '@shared/events'
import { PageRows, eventsPageAsync, projectRow, seedRowJson, type EventRead, type EventWindow, type RemoteEventRead } from './wire'
import type { EventsPage } from '@shared/wire'
import type { AgentEvent, ClearedNeed, EndedTask, EventRow, Failure, PreambleStamp, SessionMeta, SessionStatus } from '@shared/events'
import { clearedAfterMove, clearNeedRecord, type NeedClear } from '@shared/needEnds'

import type { ProjectMeta, WorkspaceMeta } from '@shared/domain'
import type { StartOn } from '@shared/defaults'
import type { FableFall } from '@shared/fableReturn'
import { DesignSystemSchema, type DesignSystem } from '@shared/designSystem'
import type { LogEntry } from '@shared/contract-log'
import type { GithubInboxRepo } from '@shared/contract-github'
import { ACCOUNT_PROVIDERS, type AccountPins } from '@shared/accounts'
import { parseThreadRules } from '@shared/rules'
import { parseUsed, type ServerUse } from '@shared/servers/used'
import { resolveModel, type ProviderId } from '@shared/catalog'

/**
 * node:sqlite, zero native deps (no electron-rebuild pain).
 * Two tables: sessions (the tree) and events (append-only log, the
 * source of truth the transcript is rendered from — T3-style).
 */

/** Where the scheduler's owed start is: waiting its turn, taken by a start, taken and then stopped by him (his Stop on
 *  disk before its settle), or cancelled with its row (Remove from queue, Archive), kept exact for his Restore.
 *  `dispatched` is a value older builds wrote: the record goes in the write that dispatches it. */
export type OwedStartState = 'waiting' | 'picked' | 'stopped' | 'cancelled' | 'dispatched'
/** The one start the scheduler owes a queued thread: the brief (its text and send options) or the boot nudge, and
 *  whether a teardown (Archive, Delete) sent his saved Stop. The thread's queue is saved apart
 *  (`saved_queues`), so no write of the record drops them. */
export type OwedStart = {
  kind: 'brief' | 'boot'
  input: { text?: string; opts?: Record<string, unknown>; restartedAt?: number; teardown?: boolean; /** a thread `reviveBootFailures` put back: its line is still to be said */ revived?: boolean }
  state: OwedStartState
}

/** The cold file beside the hot one: `temp-code.db` → `temp-code-cold.db`. */
export function coldPathFor(path: string): string {
  return path === ':memory:' ? ':memory:' : path.replace(/\.db$/, '') + '-cold.db'
}

const EVENTS_COLUMNS = `(
      session_id TEXT NOT NULL,
      seq        INTEGER NOT NULL,
      ts         INTEGER NOT NULL,
      payload    TEXT NOT NULL,
      PRIMARY KEY (session_id, seq)
    )`

/** The writer's page cache for the hot file, in KiB. */
export const HOT_CACHE_KIB = 16_384

export function openDb(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  // WAL keeps the file consistent at NORMAL; only the last commits before
  // a power cut can be lost. FULL fsynced the WAL on every one of the two
  // autocommits each streamed event makes, and a build writing beside it
  // stretched single commits to 45-150 ms on the loop the sidebar's open
  // round trips wait on.
  // Sorts and the page walk's queue stay in memory, never a temp file on the disk a build is writing. The page
  // cache is 16 MiB where SQLite's own is 2: the loop's reads find a thread's newest pages in it. No busy_timeout:
  // nothing else writes this file while the app holds it (the checkpoint worker's PASSIVE never blocks a writer), and
  // a wait would stall the loop where a failure now says so at once.
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -${HOT_CACHE_KIB};
    CREATE TABLE IF NOT EXISTS sessions (
      id         TEXT PRIMARY KEY,
      parent_id  TEXT,
      provider   TEXT NOT NULL,
      model      TEXT NOT NULL,
      reasoning  TEXT NOT NULL,
      agent_type TEXT NOT NULL,
      title      TEXT NOT NULL,
      cwd        TEXT NOT NULL,
      status     TEXT NOT NULL,
      archived   INTEGER NOT NULL DEFAULT 0,
      permission TEXT NOT NULL DEFAULT 'edits',
      native_id  TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    -- The job a plain repo thread carries (sessions.ts recordPlainJob): his own unfenced thread in a repo he linked to a job. Read
    -- by the host alone, never sent on the wire; its fence, scope and mark are untouched.
    CREATE TABLE IF NOT EXISTS session_job (
      session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    -- One kind of thread (work/oneKind.ts): one row per thread that carries its job, read by the host alone, never sent on the wire.
    CREATE TABLE IF NOT EXISTS session_one_kind (
      session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL,
      instructions TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS session_repos (
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      link_id TEXT NOT NULL,
      sector TEXT NOT NULL,
      workspace_id TEXT NOT NULL,
      project_id TEXT,
      base TEXT NOT NULL,
      target TEXT NOT NULL,
      cwd TEXT NOT NULL,
      mode TEXT NOT NULL CHECK(mode IN ('read', 'write')),
      branch TEXT,
      CHECK ((mode = 'read') = (branch IS NULL)),
      PRIMARY KEY (session_id, link_id),
      UNIQUE (session_id, workspace_id)
    );
    CREATE TABLE IF NOT EXISTS events ${EVENTS_COLUMNS};
    CREATE TABLE IF NOT EXISTS workspaces (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      path       TEXT NOT NULL,
      git        INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS projects (
      id           TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name         TEXT NOT NULL,
      mode         TEXT NOT NULL,
      branch       TEXT,
      cwd          TEXT NOT NULL,
      archived     INTEGER NOT NULL DEFAULT 0,
      created_at   INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS github_inbox_repos (
      repo       TEXT PRIMARY KEY,
      fetched_at INTEGER NOT NULL,
      error      TEXT,
      items      TEXT NOT NULL
    );
    -- A thread's working notes (threadNotes.ts): the mirror of
    -- attachmentDir(session)/notes.md for the renderer, search and
    -- archived threads whose directory is gone.
    CREATE TABLE IF NOT EXISTS session_notes (
      session_id TEXT PRIMARY KEY,
      text       TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS session_folds (
      session_id    TEXT PRIMARY KEY,
      folded_seq    INTEGER NOT NULL,
      fold_version  INTEGER NOT NULL,
      tasks_done    INTEGER,
      tasks_total   INTEGER,
      tasks_current TEXT,
      goal          TEXT,
      can_continue  INTEGER NOT NULL DEFAULT 0
    );
    -- Remote access (server/remote/auth.ts): named keys hashed at rest,
    -- one-time pairing codes, and the browser sessions hanging off keys.
    CREATE TABLE IF NOT EXISTS remote_keys (
      id           TEXT PRIMARY KEY,
      name         TEXT NOT NULL,
      audience     TEXT NOT NULL,
      caps         TEXT NOT NULL,
      hash         TEXT,
      salt         TEXT,
      created_at   INTEGER NOT NULL,
      last_used_at INTEGER,
      revoked_at   INTEGER,
      created_by   TEXT NOT NULL,
      -- A bot key may carry its own webhook: the hub payload, signed with the secret.
      webhook_url    TEXT,
      webhook_secret TEXT,
      events         TEXT
    );
    CREATE TABLE IF NOT EXISTS remote_pairings (
      id          TEXT PRIMARY KEY,
      code_hash   TEXT NOT NULL,
      name        TEXT NOT NULL,
      audience    TEXT NOT NULL,
      caps        TEXT NOT NULL,
      created_at  INTEGER NOT NULL,
      expires_at  INTEGER NOT NULL,
      consumed_at INTEGER,
      consumed_by TEXT
    );
    -- Push (server/remote/push.ts): one APNs registration per key, mirrored
    -- to the hub as an apns subscription, and the Live Activity tokens a
    -- phone registered per thread. Tokens are not secrets; they are dropped
    -- with the key.
    CREATE TABLE IF NOT EXISTS remote_push (
      key_id      TEXT PRIMARY KEY,
      token       TEXT NOT NULL,
      bundle_id   TEXT NOT NULL,
      environment TEXT NOT NULL,
      events      TEXT NOT NULL,
      relay       TEXT NOT NULL,
      error       TEXT,
      updated_at  INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS remote_push_activities (
      key_id      TEXT NOT NULL,
      session_id  TEXT NOT NULL,
      token       TEXT NOT NULL,
      bundle_id   TEXT NOT NULL,
      environment TEXT NOT NULL,
      updated_at  INTEGER NOT NULL,
      PRIMARY KEY (key_id, session_id)
    );
    -- Thread resources (server/threadResources.ts, contract-resources.ts):
    -- what a thread created and where. A subagent's rows carry its top-level
    -- thread's id. Rows are stamped, never deleted; one live row per
    -- resource on a host (the partial unique index), so a re-creation after
    -- removal is a new row.
    CREATE TABLE IF NOT EXISTS thread_resources (
      id                  TEXT PRIMARY KEY,
      session_id          TEXT NOT NULL,
      environment_id      TEXT NOT NULL,
      kind                TEXT NOT NULL,
      identifier          TEXT NOT NULL,
      label               TEXT NOT NULL,
      branch              TEXT,
      created_at          INTEGER NOT NULL,
      remove_requested_at INTEGER,
      removed_at          INTEGER,
      note                TEXT
    );
    CREATE INDEX IF NOT EXISTS thread_resources_session ON thread_resources(session_id);
    CREATE UNIQUE INDEX IF NOT EXISTS thread_resources_live
      ON thread_resources(environment_id, kind, identifier) WHERE removed_at IS NULL;
    CREATE TABLE IF NOT EXISTS remote_sessions (
      id           TEXT PRIMARY KEY,
      key_id       TEXT NOT NULL,
      secret_hash  TEXT NOT NULL,
      caps         TEXT NOT NULL,
      user_agent   TEXT,
      created_at   INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      expires_at   INTEGER NOT NULL,
      revoked_at   INTEGER
    );
    -- The live ledger of threads mid-turn: a row while a harness works a
    -- turn (sessions.ts append, on the running status), gone when the turn
    -- settles, refreshed with shutdown_at by a shutdown that gets to run
    -- (recordForResume). The next boot resumes each one on its transcript
    -- (resumeAfterBoot.ts). last_user_seq is the seq of the turn that was cut.
    CREATE TABLE IF NOT EXISTS resume_after_boot (
      session_id    TEXT PRIMARY KEY,
      recorded_at   INTEGER NOT NULL,
      last_user_seq INTEGER,
      shutdown_at   INTEGER
    );
    -- Threads the host owes a resume (limitResume.ts): a row from the failure
    -- that stopped the thread (a usage limit, a turn the provider cut) until
    -- the thread moves again. told: 1 = the host said it resumes it no more,
    -- 2 = he stopped it himself, 3, 4, 5 = he paused its tree while it was owed, given up, or owed nothing (his
    -- Resume gives back just that).
    CREATE TABLE IF NOT EXISTS limit_stops (
      session_id TEXT PRIMARY KEY,
      why        TEXT NOT NULL,
      stopped_at INTEGER NOT NULL,
      told       INTEGER NOT NULL DEFAULT 0
    );
    -- Every host resume of a root's tree, for the cap of three a night.
    CREATE TABLE IF NOT EXISTS limit_resumes (
      root_id TEXT NOT NULL,
      at      INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS limit_resumes_root ON limit_resumes (root_id, at);
    -- A thread the Fable fallback moved to Opus 5.6 (shared/fableReturn.ts): the Fable it goes back to, when it fell,
    -- the reset of the stop behind the fall, whether it fell again after a return, and when it went back. Gone when he
    -- picks a model himself or the thread goes.
    CREATE TABLE IF NOT EXISTS fable_falls (
      session_id  TEXT PRIMARY KEY,
      model       TEXT NOT NULL,
      fell_at     INTEGER NOT NULL,
      resets_at   INTEGER,
      again       INTEGER NOT NULL DEFAULT 0,
      returned_at INTEGER
    );
    -- What his Pause wrote on each row it paused, once (sessions.ts pauseTree): cut = 1 when the row was live (its
    -- frozen time on the row), 0 when it stood only for its tree; and the status it found. His Resume continues only a
    -- cut row, and puts any other back as it found it.
    CREATE TABLE IF NOT EXISTS pause_records (
      session_id TEXT PRIMARY KEY,
      cut        INTEGER NOT NULL,
      was        TEXT
    );
    -- The one start the scheduler owes each queued thread (sessions.ts startQueued): its kind (brief, the message
    -- its start sends, or boot, the restart nudge), its exact input as JSON (the brief's text and send options, or the
    -- boot's restart time), and its state: waiting, picked once a start took it, stopped when his Stop came first,
    -- cancelled with its row. The record goes in the write that dispatches it (older builds wrote dispatched).
    CREATE TABLE IF NOT EXISTS owed_starts (
      session_id TEXT PRIMARY KEY,
      kind       TEXT NOT NULL,
      input      TEXT NOT NULL,
      state      TEXT NOT NULL
    );
    -- Each thread's message queue, as JSON, kept across a restart: written by the queue alone
    -- (sessions.ts saveQueue), gone when the queue empties or the thread goes. Apart from owed_starts, so no write of
    -- the record drops them.
    CREATE TABLE IF NOT EXISTS saved_queues (
      session_id TEXT PRIMARY KEY,
      items      TEXT NOT NULL
    );
    -- When he last wrote to each thread (or to a thread above it): the night's count of host resumes starts there.
    CREATE TABLE IF NOT EXISTS limit_heard (
      session_id TEXT PRIMARY KEY,
      at         INTEGER NOT NULL
    );
    -- Reports parked for a thread between turns (sessions.ts pendingReports): its
    -- children's settles and its batch's wakes, kept so a restart does not lose
    -- what a held master is owed.
    CREATE TABLE IF NOT EXISTS parked_reports (
      session_id TEXT PRIMARY KEY,
      reports    TEXT NOT NULL
    );
    -- A thread's newest posted status and newest state, kept as its rows are
    -- written (flushEvents), so the stale-status watch reads two small facts
    -- and never a transcript (boardDigest.ts tellStale). whole = 1 once they
    -- are known complete: written from the log's first row, or filled from
    -- the stored rows on the reader worker (backfillStatusFacts).
    CREATE TABLE IF NOT EXISTS status_facts (
      session_id   TEXT PRIMARY KEY,
      post_line    TEXT,
      post_at      INTEGER,
      post_summary INTEGER NOT NULL DEFAULT 0,
      state        TEXT,
      state_at     INTEGER,
      whole        INTEGER NOT NULL DEFAULT 0,
      facts_seq    INTEGER NOT NULL DEFAULT 0
    );
    -- Given computers on the box (devices/binding.ts, mailbox.ts, farewell.ts;
    -- docs/agents/pc-setup.md): one binding per computer, the queue of letters
    -- to it, the newest verified letter (never swept), and the removals,
    -- which outlive the mail.
    CREATE TABLE IF NOT EXISTS device_bindings (
      env_id       TEXT PRIMARY KEY,
      key_id       TEXT NOT NULL,
      sign_public  TEXT NOT NULL,
      seal_public  TEXT NOT NULL,
      generation   INTEGER NOT NULL,
      name         TEXT NOT NULL,
      state        TEXT NOT NULL,
      created_at   INTEGER NOT NULL,
      seq          INTEGER,
      kind         TEXT,
      ack          TEXT,
      last_seen_at INTEGER,
      removal_id   TEXT,
      retired_at   INTEGER
    );
    -- An old full key swapped in place for a managed computer's device key (devices/rekey.ts).
    CREATE TABLE IF NOT EXISTS device_rekeys (
      id             TEXT PRIMARY KEY,
      env_id         TEXT NOT NULL,
      name           TEXT NOT NULL,
      old_key_id     TEXT NOT NULL,
      new_key_id     TEXT,
      narrow         INTEGER NOT NULL,
      managed_by     TEXT NOT NULL,
      managed_sector TEXT NOT NULL,
      giver_env      TEXT NOT NULL,
      giver_name     TEXT NOT NULL,
      phase          TEXT NOT NULL,
      started_at     INTEGER NOT NULL,
      expires_at     INTEGER NOT NULL,
      ended_at       INTEGER,
      identity       TEXT,
      generation     INTEGER
    );
    CREATE TABLE IF NOT EXISTS device_mail (
      env_id TEXT NOT NULL,
      seq    INTEGER NOT NULL,
      kind   TEXT NOT NULL,
      letter TEXT NOT NULL,
      at     INTEGER NOT NULL,
      PRIMARY KEY (env_id, seq)
    );
    CREATE TABLE IF NOT EXISTS device_state (
      env_id TEXT PRIMARY KEY,
      seq    INTEGER NOT NULL,
      kind   TEXT NOT NULL,
      header TEXT NOT NULL,
      letter TEXT NOT NULL,
      at     INTEGER NOT NULL
    );
    -- A sign-in one of his own computers offers the giver (devices/offers.ts): sealed to the giver, kept until he takes or declines it.
    CREATE TABLE IF NOT EXISTS device_offers (
      id     TEXT PRIMARY KEY,
      env_id TEXT NOT NULL,
      offer  TEXT NOT NULL,
      at     INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS device_removals (
      removal_id TEXT PRIMARY KEY,
      env_id     TEXT NOT NULL,
      key_id     TEXT NOT NULL,
      at         INTEGER NOT NULL,
      receipt_at INTEGER,
      revoked_at INTEGER
    );
    -- What happened in a master's batch, by time (batchTimeline.ts): a
    -- child started, landed, errored or hit a limit, a step began or ended;
    -- master_id '' is the host's own (Away on or off), in every timeline.
    CREATE TABLE IF NOT EXISTS batch_timeline (
      master_id  TEXT NOT NULL,
      at         INTEGER NOT NULL,
      kind       TEXT NOT NULL,
      session_id TEXT,
      payload    TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS batch_timeline_master ON batch_timeline(master_id, at);
    -- A master's run plan (src/shared/runPlan.ts, server/runPlan/store.ts): the document as JSON with its rev; each
    -- thread's brief apart, as the host's copy a start sends; and every change (seq), who made it and through what,
    -- with the rev it left (the host's bookkeeping leaves the rev where it was). Gone with its master.
    CREATE TABLE IF NOT EXISTS run_plans (
      master_id  TEXT PRIMARY KEY,
      rev        INTEGER NOT NULL,
      json       TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS run_plan_briefs (
      master_id TEXT NOT NULL,
      item_id   TEXT NOT NULL,
      text      TEXT NOT NULL,
      sha       TEXT NOT NULL,
      by        TEXT NOT NULL,
      at        INTEGER NOT NULL,
      PRIMARY KEY (master_id, item_id)
    );
    CREATE TABLE IF NOT EXISTS run_plan_changes (
      id        INTEGER PRIMARY KEY,
      master_id TEXT NOT NULL,
      seq       INTEGER NOT NULL,
      rev       INTEGER NOT NULL,
      at        INTEGER NOT NULL,
      by        TEXT NOT NULL,
      via       TEXT,
      op        TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS run_plan_changes_master ON run_plan_changes(master_id, seq);
    -- The lines a master's work log adds to its timeline (batchLog.ts): what it
    -- said to him, a card that waited on him, a page it made, a need raised or
    -- cleared, a run plan. A table of its own, so nothing that reads
    -- batch_timeline (batch.timeline, the master's news, the phone) sees them.
    -- ref is the line's receipt: the row it was read from, or the id it names.
    CREATE TABLE IF NOT EXISTS batch_log (
      master_id TEXT NOT NULL,
      at        INTEGER NOT NULL,
      kind      TEXT NOT NULL,
      ref       TEXT NOT NULL,
      payload   TEXT NOT NULL,
      PRIMARY KEY (master_id, kind, ref)
    );
    CREATE INDEX IF NOT EXISTS batch_log_master ON batch_log(master_id, at);
  `)
  // Migrations for databases created before these columns existed.
  for (const stmt of [
    `ALTER TABLE sessions ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE sessions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE sessions ADD COLUMN permission TEXT NOT NULL DEFAULT 'edits'`,
    `ALTER TABLE sessions ADD COLUMN project_id TEXT`,
    `ALTER TABLE sessions ADD COLUMN workspace_id TEXT`,
    `ALTER TABLE sessions ADD COLUMN thread_type TEXT`,
    `ALTER TABLE sessions ADD COLUMN plan_path TEXT`,
    `ALTER TABLE sessions ADD COLUMN fast INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE sessions ADD COLUMN ultrafast INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE sessions ADD COLUMN context_1m INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE sessions ADD COLUMN busy_since INTEGER`,
    `ALTER TABLE sessions ADD COLUMN paused_at INTEGER`,
    `ALTER TABLE sessions ADD COLUMN frozen_active_elapsed INTEGER`,
    `ALTER TABLE sessions ADD COLUMN retyped INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE sessions ADD COLUMN thread_rules TEXT`,
    `ALTER TABLE sessions ADD COLUMN context_tokens INTEGER`,
    `ALTER TABLE sessions ADD COLUMN context_window INTEGER`,
    `ALTER TABLE projects ADD COLUMN archived INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE sessions ADD COLUMN account_pin TEXT`,
    `ALTER TABLE sessions ADD COLUMN account_current TEXT`,
    `ALTER TABLE projects ADD COLUMN account_pins TEXT`,
    `ALTER TABLE workspaces ADD COLUMN account_pins TEXT`,
    `ALTER TABLE workspaces ADD COLUMN github_repo TEXT`,
    `ALTER TABLE workspaces ADD COLUMN github_repo_checked_at INTEGER`,
    `ALTER TABLE sessions ADD COLUMN cold INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE remote_keys ADD COLUMN webhook_url TEXT`,
    `ALTER TABLE remote_keys ADD COLUMN webhook_secret TEXT`,
    `ALTER TABLE remote_keys ADD COLUMN events TEXT`,
    // A setup link's pairing (devices/setupPairings.ts): its verifier and sealed bundle, then the claim made with it.
    `ALTER TABLE remote_pairings ADD COLUMN setup TEXT`,
    `ALTER TABLE remote_pairings ADD COLUMN claim TEXT`,
    // Which key made a key, directly or through a pairing it made (remote/auth.ts `revokeWithMade`): a stolen giver's
    // key ends with every key it minted.
    `ALTER TABLE remote_pairings ADD COLUMN created_by TEXT`,
    `ALTER TABLE remote_keys ADD COLUMN made_by TEXT`,
    // Moving a thread between hosts (sessionMove.ts): frozen here while it
    // crosses (moving_to), landed here provisionally (moving_from), or left
    // as a tombstone after it moved (moved_to); move_id names the attempt.
    `ALTER TABLE sessions ADD COLUMN moving_to TEXT`,
    `ALTER TABLE sessions ADD COLUMN moving_from TEXT`,
    `ALTER TABLE sessions ADD COLUMN moved_to TEXT`,
    `ALTER TABLE sessions ADD COLUMN move_id TEXT`,
    // The trailing failure's verdict (failureKind.ts), folded beside can_continue.
    `ALTER TABLE session_folds ADD COLUMN failure TEXT`,
    // The task fold itself, as of its own seq (folds.ts serializeTodo): where
    // a warm-up after a launch starts reading the log instead of seq 0.
    `ALTER TABLE session_folds ADD COLUMN todo TEXT`,
    // -1 means this pre-upgrade fold has not checked its log yet.
    `ALTER TABLE session_folds ADD COLUMN has_user_text INTEGER NOT NULL DEFAULT -1`,
    `ALTER TABLE session_folds ADD COLUMN has_completed_turn INTEGER NOT NULL DEFAULT -1`,
    `ALTER TABLE session_folds ADD COLUMN last_turn_stopped INTEGER NOT NULL DEFAULT 0`,
    // The seqs of a log's last two user rows, kept as rows land (flushEvents): -1 not known yet (a fold from before
    // these columns, or rows that changed under the store), 0 none. Reading them replaces a walk of the log from its
    // end to its last user row, which is the whole log for a subagent that was told once (1.6 s for 179,000 rows).
    `ALTER TABLE session_folds ADD COLUMN last_user_seq INTEGER NOT NULL DEFAULT -1`,
    `ALTER TABLE session_folds ADD COLUMN prev_user_seq INTEGER NOT NULL DEFAULT -1`,
    // A plan's completion and the handoff links (plans.ts): when the
    // planner called plan_complete, the build started from the plan, the
    // plan a build came from, and the thread that started this one.
    `ALTER TABLE sessions ADD COLUMN plan_completed_at INTEGER`,
    `ALTER TABLE sessions ADD COLUMN implementation_id TEXT`,
    `ALTER TABLE sessions ADD COLUMN plan_thread_id TEXT`,
    `ALTER TABLE sessions ADD COLUMN started_by TEXT`,
    // Master threads (CLAUDE.md "Master threads"): the master a root thread
    // belongs to, and the sibling a queued thread waits for before it boots.
    `ALTER TABLE sessions ADD COLUMN master_id TEXT`,
    `ALTER TABLE sessions ADD COLUMN after_id TEXT`,
    // Project preambles (projectPreamble.ts): the markdown prepended to a
    // thread's first message, and whether it applies. A workspace's row is
    // the default for its projects that have none of their own.
    `ALTER TABLE projects ADD COLUMN preamble TEXT`,
    `ALTER TABLE projects ADD COLUMN preamble_enabled INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE workspaces ADD COLUMN preamble TEXT`,
    `ALTER TABLE workspaces ADD COLUMN preamble_enabled INTEGER NOT NULL DEFAULT 1`,
    // The workspace's design system (shared/designSystem.ts): JSON, null when none is set.
    `ALTER TABLE workspaces ADD COLUMN design_system TEXT`,
    // The project's master thread, one per project: read once below into
    // sessions.is_master and ignored since (the column stays; master only adds).
    `ALTER TABLE projects ADD COLUMN master_thread_id TEXT`,
    `ALTER TABLE resume_after_boot ADD COLUMN shutdown_at INTEGER`,
    // One project across hosts (shared/projectLinks.ts): the id a row
    // shares with its copies on other hosts, and when a project's settings
    // last changed here (the follower compares it with the home's).
    `ALTER TABLE workspaces ADD COLUMN link_id TEXT`,
    `ALTER TABLE projects ADD COLUMN link_id TEXT`,
    `ALTER TABLE projects ADD COLUMN settings_updated_at INTEGER`,
    // Where a linked project's new threads start ('box' | 'mac'); null follows Thread defaults.
    `ALTER TABLE projects ADD COLUMN start_on TEXT`,
    // Why the linker could not make the project's copy on another host (remote/projectLinks.ts).
    `ALTER TABLE projects ADD COLUMN link_note TEXT`,
    // A dev server's row (kind 'port'): the listening pid, the tool call that opened it, and what the process is.
    `ALTER TABLE thread_resources ADD COLUMN pid INTEGER`,
    `ALTER TABLE thread_resources ADD COLUMN call_id TEXT`,
    `ALTER TABLE thread_resources ADD COLUMN what TEXT`,
    // Whether a port row's call is its listener's by an identity the host verified, not a guess (threadPorts.ts).
    `ALTER TABLE thread_resources ADD COLUMN call_sure INTEGER`,
    // The last row the status facts cover (status_facts, R3-O1): a write they did not see (an older app's) makes them not whole.
    `ALTER TABLE status_facts ADD COLUMN facts_seq INTEGER NOT NULL DEFAULT 0`,
    // Work's core columns (docs/agents/work.md): all defaulted, so a build from before them
    // still reads and writes the database. A Work table is never added here: each is made by
    // the module that owns it, in its own `ensure` (work/schema.ts `ensureWorkTables`).
    // 'code' | 'work': a job is a workspace of kind 'work'.
    `ALTER TABLE workspaces ADD COLUMN kind TEXT NOT NULL DEFAULT 'code'`,
    // The LifeOS sector the workspace links to (a code workspace may carry one); NULL: none.
    `ALTER TABLE workspaces ADD COLUMN sector TEXT`,
    // A Work stand-in names the home computer. NULL on the home row and on older rows.
    `ALTER TABLE workspaces ADD COLUMN home TEXT`,
    // JSON WorkspaceWorkSettings (src/shared/work/scope.ts); NULL: the defaults.
    `ALTER TABLE workspaces ADD COLUMN work_settings TEXT`,
    // 'code' | 'work', stamped once at create and kept across a move.
    `ALTER TABLE sessions ADD COLUMN scope TEXT NOT NULL DEFAULT 'code'`,
    // The routine run that started the thread (started_by is a session id and stays null).
    `ALTER TABLE sessions ADD COLUMN routine_run_id TEXT`,
    // What this host could prove about the far starter at birth. NULL for local and older rows.
    `ALTER TABLE sessions ADD COLUMN far_starter TEXT`,
    `ALTER TABLE sessions ADD COLUMN opened_repo TEXT`,
    `ALTER TABLE sessions ADD COLUMN project_press INTEGER`,
    // JSON LinkFrom: the other side of a workspace link this thread came across, stamped once (docs/agents/workspace-links.md).
    `ALTER TABLE sessions ADD COLUMN link_from TEXT`,
    // A root project thread of the one kind's repo instructions (work/oneKind.ts); NULL until read, '' when it has none.
    `ALTER TABLE session_one_kind ADD COLUMN instructions TEXT`,
    // JSON: what a Work subagent works on, with each thing's private source (work/working.ts); host-only, never on the row's meta.
    `ALTER TABLE sessions ADD COLUMN working_json TEXT`,
    // JSON: the servers a thread has used, by id (src/shared/servers/used.ts).
    `ALTER TABLE sessions ADD COLUMN servers_used TEXT`,
    // The LifeOS project this project mirrors.
    `ALTER TABLE projects ADD COLUMN lifeos_project_id TEXT`,
    // What paired the key: 'desktop' | 'phone' (`KeyClient`); NULL for a key from before, a browser's or a bot's.
    `ALTER TABLE remote_keys ADD COLUMN client TEXT`,
    // 1: the first message's preamble is owed to the thread's next real turn (his Stop dropped its first brief); on the
    // row, so a host move carries it.
    `ALTER TABLE sessions ADD COLUMN owes_first INTEGER NOT NULL DEFAULT 0`,
    // The agent app's version the thread's harness last started on (drivers/binaries.ts `launchVersion`); host-only.
    `ALTER TABLE sessions ADD COLUMN app_version TEXT`,
    // JSON LastAnswer (accountScore.ts): when the thread last got an answer, and the model and account it is cached under; host-only.
    `ALTER TABLE sessions ADD COLUMN last_answer TEXT`
  ]) {
    try {
      db.exec(stmt)
    } catch {
      // column already exists
    }
  }
  // What Work walks on every thread and every routine run (docs/box.md "Work's indexes"): a thread's children, a
  // run's thread and Work's own threads were each a scan of every session ever made. After the columns above exist.
  db.exec(`CREATE INDEX IF NOT EXISTS sessions_parent ON sessions(parent_id)`)
  db.exec(`CREATE INDEX IF NOT EXISTS sessions_routine_run ON sessions(routine_run_id) WHERE routine_run_id IS NOT NULL`)
  db.exec(`CREATE INDEX IF NOT EXISTS sessions_work_scope ON sessions(scope) WHERE scope = 'work'`)
  // A project's and a workspace's threads, the list by archived and age, and the cold mover's backlog were each a
  // scan of every session (16,000 on the box, 3 to 12 ms an ask); each index builds in under 10 ms there.
  db.exec(`CREATE INDEX IF NOT EXISTS sessions_project ON sessions(project_id)`)
  db.exec(`CREATE INDEX IF NOT EXISTS sessions_workspace ON sessions(workspace_id)`)
  db.exec(`CREATE INDEX IF NOT EXISTS sessions_list ON sessions(archived, created_at)`)
  db.exec(`CREATE INDEX IF NOT EXISTS sessions_to_cold ON sessions(updated_at) WHERE archived = 1 AND cold = 0`)
  db.exec(`CREATE INDEX IF NOT EXISTS sessions_to_hot ON sessions(id) WHERE archived = 0 AND cold = 1`)
  // Master threads (CLAUDE.md "Master threads"): the pin lives on the
  // thread, several per project. A database from the project-pin days
  // carries its one pin over the first time this column is added.
  const hadMasterFlag = db.prepare(`SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'is_master'`).get()
  if (!hadMasterFlag) {
    db.exec(`ALTER TABLE sessions ADD COLUMN is_master INTEGER NOT NULL DEFAULT 0`)
    db.exec(`UPDATE sessions SET is_master = 1 WHERE parent_id IS NULL AND id IN (SELECT master_thread_id FROM projects WHERE master_thread_id IS NOT NULL)`)
  }
  // Read marks (CLAUDE.md "Read and unread: the host's mark"): the thread's
  // `updated_at` as of the last time the person saw it, on any client. A
  // database from before the column starts with every thread read, so the
  // upgrade lights nothing; a thread made since starts unread (0).
  const hadReadAt = db.prepare(`SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'read_at'`).get()
  if (!hadReadAt) {
    db.exec(`ALTER TABLE sessions ADD COLUMN read_at INTEGER NOT NULL DEFAULT 0`)
    db.exec(`UPDATE sessions SET read_at = updated_at`)
  }
  if (!db.prepare("SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'unread_version'").get()) {
    db.exec('ALTER TABLE sessions ADD COLUMN unread_version INTEGER NOT NULL DEFAULT 0')
  }
  // A Needs you he cleared by hand (needEnds.ts `needCleared`): what he cleared, as JSON, null while nothing is.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'need_cleared'").get()) {
    db.exec('ALTER TABLE sessions ADD COLUMN need_cleared TEXT')
  }
  // A master's sister (docs/agents/sister.md): her master's id, null on every other row. One live sister a master.
  // The tie is not a field of SessionMeta: a list, a search and a push leave her out by this column.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'sister_of'").get()) {
    db.exec('ALTER TABLE sessions ADD COLUMN sister_of TEXT')
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS sessions_sister ON sessions(sister_of) WHERE sister_of IS NOT NULL AND archived = 0')
  // Every sister of a master, archived ones too (`sistersOf`): asked on each push of a master with no live sister.
  db.exec('CREATE INDEX IF NOT EXISTS sessions_sisters ON sessions(sister_of, created_at) WHERE sister_of IS NOT NULL')
  // A thread's first model and effort (playbook/ledger.ts): `session.tune` and a message's own pick overwrite `model`
  // and `reasoning`, never these. Set once by the trigger as the row is made; null on a row from before the columns.
  for (const column of ['born_model', 'born_reasoning']) {
    if (!db.prepare(`SELECT 1 FROM pragma_table_info('sessions') WHERE name = ?`).get(column)) db.exec(`ALTER TABLE sessions ADD COLUMN ${column} TEXT`)
  }
  db.exec(`CREATE TRIGGER IF NOT EXISTS sessions_born AFTER INSERT ON sessions WHEN NEW.born_model IS NULL
    BEGIN UPDATE sessions SET born_model = NEW.model, born_reasoning = NEW.reasoning WHERE id = NEW.id; END`)
  // The limit resume's columns, each checked and added by itself: an exit between two of them leaves the next boot
  // adding only what is still missing.
  const addLimitColumn = (table: string, column: string, type: string): void => {
    if (!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`).get(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
  }
  // A host resume is charged to each thread it tried (limitResume.ts); a row from before this has no thread and is
  // charged to every thread of its root, so an upgrade grants no fresh tries.
  addLimitColumn('limit_resumes', 'session_id', 'TEXT')
  // Whether the try's nudge went in (the harness took it): a give-up says "resumed" only for those. A row from before
  // the column is taken as gone in, as the host then counted it.
  addLimitColumn('limit_resumes', 'sent', 'INTEGER NOT NULL DEFAULT 1')
  // When the host last tried a stop and the try failed with no new stop (limitResume.ts): the next try's clock.
  addLimitColumn('limit_stops', 'tried_at', 'INTEGER')
  // A given computer's kind (shared/computerKind.ts), set only by the giver's devices.kind; a row from before is given.
  addLimitColumn('device_bindings', 'computer_kind', "TEXT NOT NULL DEFAULT 'given'")
  // For a managed computer: who administers it and the one Work sector it serves.
  addLimitColumn('device_bindings', 'managed_by', 'TEXT')
  addLimitColumn('device_bindings', 'managed_sector', 'TEXT')
  // The cold file holds the logs of archived threads, same schema, on the
  // same connection: an archived thread's rows leave the hot file so every
  // scan of `events` (boot folds, search, the WAL) covers only live work.
  // `sessions.cold` says which file a session's rows are in.
  db.prepare(`ATTACH DATABASE ? AS cold`).run(coldPathFor(path))
  db.exec(`
    PRAGMA cold.journal_mode = WAL;
    PRAGMA cold.synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS cold.events ${EVENTS_COLUMNS};
  `)
  ensureNotesTable(db)
  // The model-written tool summaries were removed on 2026-09-14; their
  // permanent cache rows would otherwise sit in the settings table forever.
  db.exec(`DELETE FROM settings WHERE key LIKE 'toolsum:%'`)
  repairModelIds(db)
  return db
}

/** Rows that hold a display slug for a model (`fable-5.1`, written by a
 *  renderer bug before v180) instead of the catalog id: Continue respawns
 *  the driver from the row, so it launched `--model fable-5.1[1m]` until
 *  the row was rewritten. Same normalization as resolveModel. */
function repairModelIds(db: DatabaseSync): void {
  const rows = db
    .prepare(`SELECT id, provider, model FROM sessions WHERE archived = 0`)
    .all() as unknown as { id: string; provider: ProviderId; model: string }[]
  const update = db.prepare(`UPDATE sessions SET model = ? WHERE id = ?`)
  for (const r of rows) {
    const fixed = resolveModel(r.provider, r.model)
    if (fixed.provider !== r.provider || fixed.model === r.model) continue
    update.run(fixed.model, r.id)
    console.log(`[db] session ${r.id}: model ${r.model} -> ${fixed.model}`)
  }
}

/**
 * Bump when foldTodo, foldGoal or foldContinuableError changes meaning:
 * every session_folds row falls behind at once and the boot sweep
 * recomputes them. A persisted fold is otherwise sticky.
 */
export const FOLD_VERSION = 2
/** A thread with more cold rows than this comes back in chunks: one transaction of them all held the loop 0.37 s for 30,000 rows. */
export const UNARCHIVE_CHUNK = 5_000
/** `settings` keys naming the sessions whose cold rows and index rows `tidyCold` still has to clear. */
export const COLD_TIDY_PREFIX = 'cold.tidy:'

/** The derived outputs of a session's log — what the sidebar shows — so
 *  list() never reads events. `foldedSeq` is the highest event folded in;
 *  a row behind MAX(seq) or FOLD_VERSION is stale and gets re-swept. A
 *  missing row means "never folded"; `tasks: null` means "no task list". */
/** The status fact one row carries: a `status-update` is a post (with its summary mark), a thread's own `status` (not
 *  a subagent's) its state; null for any other row. The flush keeps it (`keepStatusFacts`), and a pending row's is
 *  read before its flush (`statusFacts`). */
function statusFactOf(row: { type: string; ts: number; payload: string }): { post?: NonNullable<StatusFacts['post']>; state?: NonNullable<StatusFacts['state']> } | null {
  if (row.type !== 'status-update' && row.type !== 'status') return null
  const event = JSON.parse(row.payload) as AgentEvent
  if (event.type === 'status-update') return { post: { line: event.line, at: row.ts, ...(event.summary ? { summary: true as const } : {}) } }
  if (event.type === 'status' && !('parentCallId' in event && event.parentCallId)) return { state: { status: event.status, at: row.ts } }
  return null
}

/** Whether a session holds two status rows with one time (`settleStatusTimes`): two parameters, the session twice. */
const sharedStatusTimesSql = (table: string): string =>
  `SELECT 1 AS found FROM ${table}
     WHERE session_id = ? AND ts IN (SELECT ts FROM ${table} WHERE session_id = ? GROUP BY ts HAVING COUNT(*) > 1) AND json_extract(payload, '$.type') = 'status-update'
     GROUP BY ts HAVING COUNT(*) > 1 LIMIT 1`

/** A thread's newest posted status and newest state (`status_facts`); `whole` once nothing older is unknown. */
export interface StatusFacts {
  post: { line: string; at: number; summary?: true } | null
  state: { status: string; at: number } | null
  whole: boolean
}

export interface FoldRow {
  sessionId: string
  foldedSeq: number
  foldVersion: number
  tasks: { done: number; total: number; current: string | null } | null
  goal: NonNullable<SessionMeta['goal']> | null
  canContinue: boolean
  /** The trailing failure's verdict while its error still shows (foldFailure). */
  failure: Failure | null
  /** The task fold itself as of its own seq, opaque JSON (folds.ts
   *  serializeTodo): a warm-up revives it and reads only the rows after.
   *  Absent or null: the warm-up reads the log from the start. */
  todo?: string | null
}

interface FoldRowRaw {
  session_id: string
  folded_seq: number
  fold_version: number
  tasks_done: number | null
  tasks_total: number | null
  tasks_current: string | null
  goal: string | null
  can_continue: number
  failure: string | null
  todo: string | null
}

/** An error row the registry stamped `stopped: true` (a person's Stop). */
function isStoppedPayload(payload: string): boolean {
  try {
    return (JSON.parse(payload) as { stopped?: unknown }).stopped === true
  } catch {
    return false
  }
}

function toFold(r: FoldRowRaw): FoldRow {
  return {
    sessionId: r.session_id,
    foldedSeq: r.folded_seq,
    foldVersion: r.fold_version,
    tasks:
      r.tasks_done === null || r.tasks_total === null
        ? null
        : { done: r.tasks_done, total: r.tasks_total, current: r.tasks_current },
    goal: r.goal ? (JSON.parse(r.goal) as FoldRow['goal']) : null,
    canContinue: !!r.can_continue,
    failure: r.failure ? (JSON.parse(r.failure) as Failure) : null,
    ...(r.todo ? { todo: r.todo } : {})
  }
}

interface SessionRowRaw {
  id: string
  parent_id: string | null
  project_id: string | null
  workspace_id: string | null
  thread_type: string | null
  plan_path: string | null
  provider: string
  model: string
  reasoning: string
  agent_type: string
  title: string
  cwd: string
  status: string
  pinned: number
  archived: number
  permission: string
  fast: number
  ultrafast: number
  context_1m: number
  busy_since: number | null
  paused_at: number | null
  frozen_active_elapsed: number | null
  thread_rules: string | null
  context_tokens: number | null
  context_window: number | null
  native_id: string | null
  /** Unused since the thread pin went; the column stays (master only adds). */
  account_pin: string | null
  account_current: string | null
  plan_completed_at: number | null
  implementation_id: string | null
  plan_thread_id: string | null
  started_by: string | null
  is_master: number
  master_id: string | null
  after_id: string | null
  read_at: number | null
  unread_version: number
  need_cleared?: string | null
  scope: string | null
  routine_run_id: string | null
  opened_repo?: string | null
  project_press?: number | null
  far_starter?: SessionMeta['farStarter'] | null
  link_from?: string | null
  servers_used?: string | null
  created_at: number
  updated_at: number
}

/** The per-provider account pins a project or workspace row stores as JSON. */
/** A workspace's design system as kept; an unreadable one reads as none. */
function withDesignSystem(raw: string | null): { designSystem?: DesignSystem } {
  if (!raw) return {}
  try {
    const parsed = DesignSystemSchema.safeParse(JSON.parse(raw))
    return parsed.success ? { designSystem: parsed.data } : {}
  } catch {
    return {}
  }
}

function parseAccountPins(raw: string | null): AccountPins {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const out: AccountPins = {}
    for (const p of ACCOUNT_PROVIDERS) if (typeof parsed[p] === 'string' && parsed[p]) out[p] = parsed[p] as string
    return out
  } catch {
    return {}
  }
}

const serializeAccountPins = (pins: AccountPins): string | null => {
  const kept = Object.fromEntries(Object.entries(pins).filter(([, v]) => typeof v === 'string' && v))
  return Object.keys(kept).length === 0 ? null : JSON.stringify(kept)
}

interface ProjectRow {
  id: string
  workspace_id: string
  name: string
  mode: string
  branch: string | null
  cwd: string
  archived: number
  account_pins: string | null
  preamble: string | null
  preamble_enabled: number
  link_id: string | null
  link_note: string | null
  settings_updated_at: number | null
  start_on: string | null
  lifeos_project_id: string | null
  created_at: number
}

function projectOf(r: ProjectRow): ProjectMeta {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    name: r.name,
    mode: r.mode as ProjectMeta['mode'],
    branch: r.branch,
    cwd: r.cwd,
    archived: !!r.archived,
    accountPins: parseAccountPins(r.account_pins),
    preamble: r.preamble,
    preambleEnabled: r.preamble_enabled !== 0,
    linkId: r.link_id,
    ...(r.link_note ? { linkNote: r.link_note } : {}),
    settingsUpdatedAt: r.settings_updated_at,
    startOn: r.start_on === 'box' || r.start_on === 'mac' ? r.start_on : null,
    ...(r.lifeos_project_id ? { lifeosProjectId: r.lifeos_project_id } : {}),
    createdAt: r.created_at
  }
}

function toMeta(r: SessionRowRaw): SessionMeta {
  return {
    id: r.id,
    parentId: r.parent_id,
    projectId: r.project_id,
    workspaceId: r.workspace_id,
    threadType: r.thread_type as SessionMeta['threadType'],
    planPath: r.plan_path,
    provider: r.provider as SessionMeta['provider'],
    model: r.model,
    reasoning: r.reasoning as SessionMeta['reasoning'],
    agentType: r.agent_type as SessionMeta['agentType'],
    title: r.title,
    cwd: r.cwd,
    status: r.status as SessionStatus,
    pinned: !!r.pinned,
    archived: !!r.archived,
    fast: !!r.fast,
    ultrafast: !!r.ultrafast,
    context1m: !!r.context_1m,
    busySince: r.busy_since,
    pausedAt: r.paused_at,
    frozenActiveElapsed: r.frozen_active_elapsed,
    threadRules: parseThreadRules(r.thread_rules),
    context: r.context_tokens == null ? null : { tokens: r.context_tokens, window: r.context_window },
    permission: r.permission as SessionMeta['permission'],
    nativeId: r.native_id,
    account: r.account_current,
    planCompletedAt: r.plan_completed_at ?? null,
    implementationId: r.implementation_id ?? null,
    planThreadId: r.plan_thread_id ?? null,
    startedBy: r.started_by ?? null,
    isMaster: !!r.is_master,
    masterId: r.master_id ?? null,
    after: r.after_id ?? null,
    readAt: r.read_at ?? 0,
    unreadVersion: r.unread_version,
    ...(r.need_cleared ? { clearedNeed: JSON.parse(r.need_cleared) as ClearedNeed } : {}),
    // Work's two fields ride only a row that has them, so a code thread's meta is what it was.
    ...(r.scope === 'work' ? { scope: 'work' as const } : {}),
    ...(r.routine_run_id ? { routineRunId: r.routine_run_id } : {}),
    ...(r.project_press ? { projectPress: true as const } : {}),
    ...(r.opened_repo ? { openedRepo: JSON.parse(r.opened_repo) } : {}),
    ...(r.far_starter ? { farStarter: r.far_starter } : {}),
    ...(r.link_from ? { linkFrom: parseLinkFrom(r.link_from) } : {}),
    ...(r.servers_used ? { servers: parseUsed(r.servers_used) } : {}),
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }
}

/** A row the app shows: not a tombstone of a thread that moved to another
 *  host, nor a thread still landing here from one (sessionMove.ts). */
export const VISIBLE = `moved_to IS NULL AND moving_from IS NULL`
/** `settings`, by thread id: the thread left this host, and a move back replaced the row that said so. Gone once it landed. */
export const LEFT_HERE = 'moved.left:'

const SEARCH_CAP = 200
/** A cached StatementSync keeps its last bound string alive until the
 *  next bind (measured on Node 22 / SQLite 3.51: a 64 MB bind held 66 MB
 *  of RSS on the cached statement and was freed on rebind; a throwaway
 *  statement freed it at once). Binds this long or longer run on a
 *  statement of their own. The workspace snapshot (setSetting, up to 2 MB)
 *  was pinned for good; payloads over the line are rare (none in 50k
 *  recent rows) but a transcript can carry one. */
export const LARGE_BINDING = 64 * 1024

/** How long a streamed piece waits for others before the batch lands, and the batch that lands at once. A piece is
 *  pushed to every client the moment it is appended; only its write waits. Every read flushes first, so none sees
 *  the gap; a crash inside the wait loses pieces the whole block's row would have replaced. At 40–80 concurrent
 *  streaming threads, 40 ms committed every ~16 rows across distinct session leaf pages (~140 MB/min WAL on macOS);
 *  500 ms / 512 rows coalesces multiple deltas per thread per commit. */
export const PIECE_FLUSH_MS = 500
export const PIECE_FLUSH_ROWS = 512

/** A streamed piece of an assistant or thinking block: the block's whole row (`delta: false`) replaces it. */
export const isPiece = (event: AgentEvent): boolean =>
  (event.type === 'assistant-text' || event.type === 'thinking') && event.delta

/** How many events a tail walks back over at most, whatever the budget. */
const TAIL_SCAN = 6000
/** The first stretch of a tail's walk back, in events per block of its budget: most tails end inside it, and one
 *  that does not reads the rest of TAIL_SCAN in a second stretch. */
const TAIL_SCAN_PER_BLOCK = 4
/** Payload bytes per page; a single large row always remains whole. */
export const EVENT_PAGE_BYTES = 4 * 1024 * 1024

type TailScanRow = { seq: number; type: string; callId: string | null; msgId: string | null; blockIndex: number | null }

/** A tail's walk back over stretches of the scan (newest first): `take` answers the first seq of the newest
 *  `budget` blocks, so the tail begins on a boundary, or undefined while the walk has not found it yet. */
export class TailWalk {
  scanned = 0
  private readonly seen = new Set<string>()
  private rows = 0
  // The lowest seq of the newest `budget` blocks so far: the cut lands on
  // it, so a turn's trailing bookkeeping rows stay with their turn.
  private boundary: number | null = null

  constructor(private readonly budget: number) {}

  take(scan: readonly TailScanRow[]): number | undefined {
    for (const r of scan) {
      this.scanned++
      const key =
        r.callId != null
          ? `c:${r.callId}`
          : r.msgId != null
            ? `m:${r.msgId}:${r.blockIndex ?? ''}`
            : r.type === 'user-text' || r.type === 'assistant-text' || r.type === 'thinking'
              ? `s:${r.seq}`
              : null
      if (!key) continue
      if (!this.seen.has(key)) {
        this.seen.add(key)
        this.rows++
        if (this.rows > this.budget) return this.boundary ?? r.seq
      }
      this.boundary = r.seq
    }
    return undefined
  }
}

/** First seq of a `budget`-row tail over `scan` (newest first). Null when
 *  the scan holds fewer rows than the budget (send the range whole); the
 *  oldest scanned seq when the scan cap hit first. */
export function tailStart(scan: TailScanRow[], budget: number): number | null {
  const start = new TailWalk(budget).take(scan)
  if (start !== undefined) return start
  return scan.length === TAIL_SCAN ? scan[scan.length - 1].seq : null
}

/** One row of resume_after_boot: a thread cut mid-turn by a shutdown. */
/** A sessions-table write as the registry's index hears it
 *  (Store.observeSessionRows): the row as it now stands, null once deleted;
 *  or a context reading, the one column that changes per API message. */
export type SessionRowChange =
  | { id: string; row: SessionMeta | null }
  | { id: string; context: { tokens: number; window: number | null } | null }

/** limit_stops.told for a stop his pause halted, by what the pause found (3 is the code from before it was told apart). */
const PAUSE_CODE = { owed: 3, told: 4, off: 5 } as const
const PAUSED_OF: Record<number, 'owed' | 'told' | 'off' | undefined> = { 3: 'owed', 4: 'told', 5: 'off' }

/** One row of limit_stops: a thread the host owes a resume (limitResume.ts). */
export interface LimitStopRow {
  sessionId: string
  /** shared/limitResume.ts `StopWhy`: a spent window, a cut turn, or an account Codex could not set up. */
  why: 'limit' | 'cut' | 'setup'
  stoppedAt: number
  /** The host gave up on it and said so; the row stays so the thread's meta keeps saying it. */
  told: boolean
  /** He stopped or paused it, or took it over: the host resumes it no more, and what is parked for it waits for him. */
  halted?: boolean
  /** When the host last tried it and the try failed with no new stop: the next try's clock runs from here; the
   *  24-hour limit still from `stoppedAt`. */
  triedAt?: number
  /** Halted by a pause of its tree, and what the pause found: given up (`told`), owed a resume, or owed nothing (`off`).
   *  His Resume of the tree puts that back (limitResume.ts `unpaused`). */
  paused?: 'owed' | 'told' | 'off'
}

export interface ResumeAfterBootRow {
  sessionId: string
  recordedAt: number
  /** The seq of the user turn that was in flight, null when the log has none. */
  lastUserSeq: number | null
  /** When a shutdown handler refreshed the row; null for a row the turn itself wrote. */
  shutdownAt: number | null
}

type PageRaw = { seq: number; ts: number; payload: string }

/** Settings keyed `<prefix>:<workspace id>` (sessions.ts): a workspace fold carries them to the kept row. */
const WORKSPACE_SETTING_PREFIXES = ['orchestration-rules', 'thread-defaults', 'turn-pass', 'build'] as const

/** A row's `link_from`, or none when it does not read as one. */
function parseLinkFrom(json: string): LinkFrom | undefined {
  try {
    const v = JSON.parse(json) as Partial<LinkFrom>
    if (typeof v.host !== 'string' || typeof v.workspaceId !== 'string' || (v.by !== 'thread' && v.by !== 'owner')) return undefined
    const mark: LinkFrom = { host: v.host, workspaceId: v.workspaceId, by: v.by }
    if (v.by === 'thread' && typeof v.projectSector === 'string') mark.projectSector = v.projectSector
    if (v.by === 'thread' && v.projectPress === true) mark.projectPress = true
    return mark
  } catch {
    return undefined
  }
}

export class Store {
  /** Session search runs on the reader worker while it is up (dbWorkers.ts). */
  private reader: EventReader | undefined
  /** The FTS5 turn index over both event files (turnIndex.ts). */
  readonly turnIndex: TurnIndex
  /** Set by the first backfillTurnIndex(): from then on a session whose rows
   *  changed under the store is re-indexed in the background. */
  private indexing = false
  constructor(private db: DatabaseSync, options: { reader?: EventReader } = {}) {
    this.reader = options.reader
    const rows = db.prepare(`SELECT id FROM sessions WHERE cold = 1`).all() as unknown as { id: string }[]
    for (const r of rows) this.coldIds.add(r.id)
    this.turnIndex = new TurnIndex(db)
    const sisters = db.prepare(`SELECT id, sister_of FROM sessions WHERE sister_of IS NOT NULL`).all() as unknown as { id: string; sister_of: string }[]
    for (const r of sisters) this.sisters.set(r.id, r.sister_of)
  }

  /** Every sister's master, by her id, archived ones too (docs/agents/sister.md): kept with each write, so asking is a map read. */
  private readonly sisters = new Map<string, string>()

  /** The master this session is the sister of, or null: it is an ordinary thread. */
  sisterOf(sessionId: string): string | null {
    return this.sisters.get(sessionId) ?? null
  }

  /** A master's live (unarchived) sister, or null. */
  sisterFor(masterId: string): string | null {
    const row = this.stmt(`SELECT id FROM sessions WHERE sister_of = ? AND archived = 0 AND ${VISIBLE}`).get(masterId) as { id: string } | undefined
    return row?.id ?? null
  }

  /** Every sister a master has had, archived ones too, newest first. */
  sistersOf(masterId: string): string[] {
    return (this.stmt(`SELECT id FROM sessions WHERE sister_of = ? ORDER BY created_at DESC`).all(masterId) as unknown as { id: string }[]).map((r) => r.id)
  }

  /** Whether any row with this id is in the table, a moved or moving one too (VISIBLE hides those). */
  rowExists(id: string): boolean {
    return !!this.stmt(`SELECT 1 AS x FROM sessions WHERE id = ?`).get(id)
  }

  /** Ties a fresh row to its master. Written once, right after the row's insert and before anything hears of it. */
  setSisterOf(sessionId: string, masterId: string): void {
    this.stmt(`UPDATE sessions SET sister_of = ? WHERE id = ?`).run(masterId, sessionId)
    this.sisters.set(sessionId, masterId)
  }

  /** Index every session the turn index does not hold yet, newest first,
   *  in the background (turnIndex.ts): the whole database on the first
   *  boot after the upgrade, else what a move or an import left. Safe to
   *  call again; a call during a run makes it look again at the end. */
  backfillTurnIndex(opts: BackfillOptions = {}): Promise<void> {
    this.indexing = true
    return this.turnIndex.kick((id) => (this.coldIds.has(id) ? 'cold.events' : 'events'), {
      ...opts,
      flush: () => this.flushEvents()
    })
  }

  /** Statements are prepared once per SQL string: preparing dominated a
   *  boot profile where getSession() ran once per session per list(). */
  private stmts = new Map<string, StatementSync>()

  /** Sessions whose rows live in the cold file (`sessions.cold = 1`). */
  private coldIds = new Set<string>()
  /** The session a batched hot→cold move is half-way through: its rows are
   *  split across the two files until the move lands, so a reader asking
   *  for it finishes the move first. */
  private moving: string | null = null

  isCold(sessionId: string): boolean {
    return this.coldIds.has(sessionId)
  }

  /** The table a session's rows are in. Settles a half-moved session so
   *  the answer is one table, never two. */
  private eventsTable(sessionId: string): 'events' | 'cold.events' {
    if (this.moving === sessionId) this.moveToCold(sessionId)
    return this.coldIds.has(sessionId) ? 'cold.events' : 'events'
  }

  /** Bumped by a sessions-table write the store cannot describe as a row
   *  (a move's raw SQL through forgetSessions); the registry's index cache
   *  keys on it and reads the table again. Every other write reaches the
   *  index as the row it left (observeSessionRows), with no reread. */
  sessionsVersion = 0
  private rowObservers = new Set<(change: SessionRowChange) => void>()

  /** Follow every sessions-table write the store can describe: the row as
   *  it now stands (null once deleted), or a new context reading. */
  observeSessionRows(observer: (change: SessionRowChange) => void): () => void {
    this.rowObservers.add(observer)
    return () => this.rowObservers.delete(observer)
  }

  private rowChanged(change: SessionRowChange): void {
    for (const observer of this.rowObservers) observer(change)
  }

  /** The row as stored now, told to the observers. */
  private rowWritten(id: string): SessionMeta | null {
    const row = this.getSession(id)
    if (row) this.rowChanged({ id, row })
    return row
  }
  /** Next seq per session, seeded from MAX(seq) on first use. The log is
   *  append-only through this class, so the counter is the truth; a delete
   *  drops it and a PRIMARY KEY conflict re-seeds it. */
  private nextSeq = new Map<string, number>()
  /** Rows appended this tick, landed in one transaction by flushEvents().
   *  A streamed turn appends hundreds of deltas a second, and each used to
   *  be its own SELECT MAX + autocommit INSERT on the main thread; every
   *  reader and deleter of the table flushes first, so nothing observes
   *  the gap. */
  private pendingEvents: {
    sessionId: string
    seq: number
    ts: number
    payload: string
    /** The row's turn text for the FTS index, null when it is not a turn. */
    text: string | null
    type: AgentEvent['type']
    table: 'events' | 'cold.events'
  }[] = []
  private pendingSerializeMs = 0
  private flushScheduled = false
  /** Set while only streamed pieces wait: they land together when it fires (PIECE_FLUSH_MS). */
  private pieceTimer: ReturnType<typeof setTimeout> | undefined
  private stmt(sql: string): StatementSync {
    let st = this.stmts.get(sql)
    if (!st) {
      st = this.db.prepare(sql)
      this.stmts.set(sql, st)
    }
    return st
  }

  /** The cached statement, unless a param is a string or blob of
   *  LARGE_BINDING or more: that gets a throwaway so the cache never pins it. */
  private stmtFor(sql: string, params: unknown[]): StatementSync {
    for (const p of params) {
      if (typeof p === 'string' ? p.length >= LARGE_BINDING : p instanceof Uint8Array && p.byteLength >= LARGE_BINDING) {
        return this.db.prepare(sql)
      }
    }
    return this.stmt(sql)
  }

  /** One snapshot per window slot. The first window keeps the pre-M12 key
   *  so an upgrade restores what it had; every other slot gets its own. */
  private snapshotKey(window?: string): string {
    const base = 'renderer.workspaceSnapshot.v1'
    return window && window !== 'main' ? `${base}:${window}` : base
  }

  /** Each slot's saved text that has passed the shape check, and what it says. */
  private readonly layouts = new Map<string, { text: string; value: WorkspaceSnapshot }>()

  getWorkspaceSnapshot(window?: string): WorkspaceSnapshot | null {
    return this.workspaceLayout(window)?.value ?? null
  }

  /** A slot's layout as its text too, for the launch file, which takes the text as it is. A text is checked once: at its
   *  save, or at its first read after a start. A broken one throws. */
  workspaceLayout(window?: string): { text: string; value: WorkspaceSnapshot } | null {
    const key = this.snapshotKey(window)
    const text = this.getSetting(key)
    if (text === null) return null
    const kept = this.layouts.get(key)
    if (kept?.text === text) return kept
    const layout = { text, value: WorkspaceSnapshotSchema.parse(JSON.parse(text)) }
    this.layouts.set(key, layout)
    return layout
  }

  setWorkspaceSnapshot(snapshot: unknown, window?: string): void {
    const valid = WorkspaceSnapshotSchema.parse(snapshot)
    const json = JSON.stringify(valid)
    if (Buffer.byteLength(json, 'utf8') > WORKSPACE_SNAPSHOT_MAX_BYTES) throw new Error('workspace snapshot is too large')
    this.setSetting(this.snapshotKey(window), json)
    this.layouts.set(this.snapshotKey(window), { text: json, value: valid })
  }

  dropWorkspaceSnapshot(window: string): void {
    this.setSetting(this.snapshotKey(window), null)
    this.layouts.delete(this.snapshotKey(window))
  }

  setSessionWorkspace(id: string, workspaceId: string): void {
    this.stmt('UPDATE sessions SET workspace_id = ? WHERE id = ?').run(workspaceId, id)
    this.rowWritten(id)
  }

  /** A mark told more than it knew at the thread's birth: the job that could not be confirmed then (sessions.ts `giveLateJob`). */
  setLinkFrom(id: string, linkFrom: LinkFrom): SessionMeta | null {
    this.stmt('UPDATE sessions SET link_from = ? WHERE id = ?').run(JSON.stringify(linkFrom), id)
    return this.rowWritten(id)
  }

  /** The servers a thread has used (servers/used.ts). Not an edit: updated_at stays put. */
  setSessionServers(id: string, servers: readonly ServerUse[]): void {
    this.stmt('UPDATE sessions SET servers_used = ? WHERE id = ?').run(JSON.stringify(servers), id)
    this.rowWritten(id)
  }

  insertSession(meta: SessionMeta): void {
    this.turnIndex.markReady(meta.id)
    this
      .stmt(
        `INSERT INTO sessions (id, parent_id, project_id, workspace_id, thread_type, plan_path, provider, model, reasoning, agent_type, title, cwd, status, archived, pinned, permission, fast, ultrafast, context_1m, busy_since, paused_at, frozen_active_elapsed, thread_rules, native_id, account_current, plan_completed_at, implementation_id, plan_thread_id, started_by, is_master, master_id, after_id, scope, routine_run_id, far_starter, link_from, project_press, opened_repo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        meta.id,
        meta.parentId,
        meta.projectId,
        meta.workspaceId,
        meta.threadType,
        meta.planPath,
        meta.provider,
        meta.model,
        meta.reasoning,
        meta.agentType,
        meta.title,
        meta.cwd,
        meta.status,
        meta.archived ? 1 : 0,
        meta.pinned ? 1 : 0,
        meta.permission,
        meta.fast ? 1 : 0,
        meta.ultrafast ? 1 : 0,
        meta.context1m ? 1 : 0,
        meta.busySince,
        meta.pausedAt,
        meta.frozenActiveElapsed,
        meta.threadRules ? JSON.stringify(meta.threadRules) : null,
        meta.nativeId,
        meta.account ?? null,
        meta.planCompletedAt ?? null,
        meta.implementationId ?? null,
        meta.planThreadId ?? null,
        meta.startedBy ?? null,
        meta.isMaster ? 1 : 0,
        meta.masterId ?? null,
        meta.after ?? null,
        meta.scope === 'work' ? 'work' : 'code',
        meta.routineRunId ?? null,
        meta.farStarter ?? null,
        meta.linkFrom ? JSON.stringify(meta.linkFrom) : null,
        meta.projectPress ? 1 : null,
        meta.openedRepo ? JSON.stringify(meta.openedRepo) : null,
        meta.createdAt,
        meta.updatedAt
      )
    this.rowWritten(meta.id)
  }

  updateSession(
    id: string,
    patch: Partial<
      Pick<
        SessionMeta,
        | 'status'
        | 'title'
        | 'nativeId'
        | 'archived'
        | 'pinned'
        | 'provider'
        | 'model'
        | 'reasoning'
        | 'permission'
        | 'fast'
        | 'ultrafast'
        | 'context1m'
        | 'busySince'
        | 'pausedAt'
        | 'frozenActiveElapsed'
        | 'threadType'
        | 'planPath'
        | 'agentType'
        | 'threadRules'
        | 'account'
        | 'planCompletedAt'
        | 'implementationId'
        | 'planThreadId'
        | 'startedBy'
        | 'isMaster'
        | 'masterId'
        | 'after'
      >
    >,
    // `keepTime`: the row keeps its own time. A thread taken into a batch for work it did before (batch.ts
    // `joinEarlier`) did nothing now: its unread mark, its place by last activity and its age stay as they were.
    opts?: { keepTime?: boolean }
  ): SessionMeta | null {
    const cur = this.getSession(id)
    if (!cur) return null
    // A key present but undefined must not clear the stored value — the
    // tune route sends { fast, context1m } with only one of them set, and
    // `undefined ? 1 : 0` below would zero the other.
    const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
    const next = { ...cur, ...defined, updatedAt: opts?.keepTime ? cur.updatedAt : Date.now() }
    this
      .stmt(
        `UPDATE sessions SET status = ?, title = ?, native_id = ?, archived = ?, pinned = ?, provider = ?, model = ?, reasoning = ?, permission = ?, fast = ?, ultrafast = ?, context_1m = ?, busy_since = ?, paused_at = ?, frozen_active_elapsed = ?, thread_type = ?, plan_path = ?, agent_type = ?, thread_rules = ?, account_current = ?, plan_completed_at = ?, implementation_id = ?, plan_thread_id = ?, started_by = ?, is_master = ?, master_id = ?, after_id = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        next.status,
        next.title,
        next.nativeId,
        next.archived ? 1 : 0,
        next.pinned ? 1 : 0,
        next.provider,
        next.model,
        next.reasoning,
        next.permission,
        next.fast ? 1 : 0,
        next.ultrafast ? 1 : 0,
        next.context1m ? 1 : 0,
        next.busySince,
        next.pausedAt,
        next.frozenActiveElapsed,
        next.threadType,
        next.planPath,
        next.agentType,
        next.threadRules ? JSON.stringify(next.threadRules) : null,
        next.account ?? null,
        next.planCompletedAt ?? null,
        next.implementationId ?? null,
        next.planThreadId ?? null,
        next.startedBy ?? null,
        next.isMaster ? 1 : 0,
        next.masterId ?? null,
        next.after ?? null,
        next.updatedAt,
        id
      )
    // A revived thread reads from the hot file again, so its rows come back
    // first: every path that unarchives (the archive toggle, a message into
    // an archived thread) goes through here.
    if (cur.archived && !next.archived) {
      this.setSetting('archive:owner:' + id, null)
      this.moveToHot(id, { tidyLater: this.coldRowCount(id) > UNARCHIVE_CHUNK })
    }
    // A need he cleared was the need of the status he saw: once the status moves, the next one shows.
    if (cur.clearedNeed && next.status !== cur.status) {
      const kept = clearedAfterMove(cur.clearedNeed)
      this.stmt(`UPDATE sessions SET need_cleared = ? WHERE id = ?`).run(kept ? JSON.stringify(kept) : null, id)
      if (kept) next.clearedNeed = kept
      else delete next.clearedNeed
    }
    this.rowChanged({ id, row: next })
    return next
  }

  /** He cleared a Needs you on this thread, or took a clear back (`undo`). The thread's own need is kept only
   *  while `press.own` is the status the thread has now, so a press that lost a race stores nothing. Not an
   *  edit: updated_at stays put, as with the read mark. Null when nothing moved. */
  clearSessionNeed(id: string, press: NeedClear, undo = false): SessionMeta | null {
    const cur = this.getSession(id)
    if (!cur) return null
    const next = clearNeedRecord(cur.clearedNeed, cur.status, press, Date.now(), undo)
    if (next === undefined) return null
    this.stmt(`UPDATE sessions SET need_cleared = ? WHERE id = ?`).run(next ? JSON.stringify(next) : null, id)
    return this.rowWritten(id)
  }

  /** A new question or approval card was raised on this thread. A second card under an open first one leaves
   *  the status at `waiting`, so the status move above never sees it: the cleared own need lapses here too,
   *  and the card shows as a need. Cleared sends stay. Null when there was no own clear to drop. */
  needCardRaised(id: string): SessionMeta | null {
    const cur = this.getSession(id)
    if (!cur?.clearedNeed?.own) return null
    const kept = clearedAfterMove(cur.clearedNeed)
    this.stmt(`UPDATE sessions SET need_cleared = ? WHERE id = ?`).run(kept ? JSON.stringify(kept) : null, id)
    return this.rowWritten(id)
  }

  /** The person saw the thread up to `at` (its updatedAt as a client saw
   *  it; absent = as it stands). Never moves back and never past the row's
   *  updatedAt; not an edit, so updated_at stays put (the mark would
   *  otherwise unread the thread it marks). Null when nothing moved. */
  markSessionRead(id: string, at?: number, unreadVersion?: number): SessionMeta | null {
    const cur = this.getSession(id)
    if (!cur || (unreadVersion !== undefined && unreadVersion !== cur.unreadVersion)) return null
    const next = Math.min(at ?? cur.updatedAt, cur.updatedAt)
    if (next <= (cur.readAt ?? 0)) return null
    this.stmt(`UPDATE sessions SET read_at = ? WHERE id = ?`).run(next, id)
    return this.rowWritten(id)
  }

  /** Keep the first checkout readable by older hosts. Old rows and moves
   * carry only opened_repo. Import that branch on the next open. */
  private withRepos = (row: SessionRowRaw): SessionMeta => {
    const meta = toMeta(row)
    if (meta.openedRepo) {
      const repos = this.stmt(`SELECT link_id AS linkId, sector, workspace_id AS workspaceId,
        project_id AS projectId, base, target, cwd, mode, branch FROM session_repos
        WHERE session_id = ? ORDER BY rowid`).all(meta.id) as unknown as SessionRepo[]
      if (repos.length) meta.openedRepos = repos
    }
    return meta
  }

  /** Stamp a thread the one kind (work/oneKind.ts), at its birth or by the backfill; a second stamp changes nothing.
   *  `workspaceId` is its job on this host. `instructions` is its repo's instruction files as the remote held them:
   *  null while they were never read, '' once read and found none. */
  markOneKind(sessionId: string, workspaceId: string, instructions: string | null = null): void {
    this.stmt('INSERT OR IGNORE INTO session_one_kind (session_id, workspace_id, instructions, created_at) VALUES (?, ?, ?, ?)')
      .run(sessionId, workspaceId, instructions, Date.now())
  }

  /** The repo instructions kept with a thread's stamp, or null (none read, or none there). */
  oneKindInstructions(sessionId: string): string | null {
    return (this.stmt('SELECT instructions FROM session_one_kind WHERE session_id = ?').get(sessionId) as { instructions: string | null } | undefined)?.instructions || null
  }

  /** Whether a stamped thread's repo instructions were never read: the backfill stamps without them. */
  oneKindTextDue(sessionId: string): boolean {
    return !!this.stmt('SELECT 1 FROM session_one_kind WHERE session_id = ? AND instructions IS NULL').get(sessionId)
  }

  /** Keep the repo instructions read for a stamped thread, once: a text already kept stands. */
  setOneKindInstructions(sessionId: string, instructions: string): void {
    this.stmt('UPDATE session_one_kind SET instructions = ? WHERE session_id = ? AND instructions IS NULL').run(instructions, sessionId)
  }

  /** The job a thread carries the stamp of, or null: no stamp. */
  oneKindJobOf(sessionId: string): string | null {
    return (this.stmt('SELECT workspace_id FROM session_one_kind WHERE session_id = ?').get(sessionId) as { workspace_id: string } | undefined)?.workspace_id ?? null
  }

  /** Whether the thread carries the stamp. */
  isOneKind(sessionId: string): boolean {
    return !!this.stmt('SELECT 1 FROM session_one_kind WHERE session_id = ?').get(sessionId)
  }

  /** Record the job each plain repo thread carries (sessions.ts `recordPlainJob`), at a birth or by the backfill, in one
   *  transaction. A thread recorded already takes the new job: the caller writes only where the old one no longer stands. */
  markJobs(rows: readonly { sessionId: string; workspaceId: string }[]): void {
    if (!rows.length) return
    const now = Date.now()
    const put = this.stmt(`INSERT INTO session_job (session_id, workspace_id, created_at) VALUES (?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET workspace_id = excluded.workspace_id, created_at = excluded.created_at`)
    this.db.exec('BEGIN')
    try {
      for (const row of rows) put.run(row.sessionId, row.workspaceId, now)
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  /** The job a plain repo thread was recorded as carrying, or null. */
  jobOfSession(sessionId: string): string | null {
    return (this.stmt('SELECT workspace_id FROM session_job WHERE session_id = ?').get(sessionId) as { workspace_id: string } | undefined)?.workspace_id ?? null
  }

  /** The plain threads of these code workspaces that are here (`VISIBLE`: not moved away), each with its repo, the job
   *  recorded for it, the thread that made it (its parent, else its starter) and whether it is his own from a job
   *  (`by: 'owner'`): the plain backfill's read. Never a Work thread, a thread a job's thread
   *  marked (its mark names its job), a reviewer or a master's sister. */
  plainThreads(codeWorkspaceIds: readonly string[]): { id: string; workspaceId: string; job: string | null; parentId: string | null; owner: boolean }[] {
    if (!codeWorkspaceIds.length) return []
    const marks = codeWorkspaceIds.map(() => '?').join(', ')
    const rows = this.db.prepare(`SELECT s.id, COALESCE(p.workspace_id, s.workspace_id) AS workspaceId, j.workspace_id AS job,
      COALESCE(s.parent_id, s.started_by) AS parentId, s.link_from IS NOT NULL AS owner
      FROM sessions s LEFT JOIN projects p ON p.id = s.project_id LEFT JOIN session_job j ON j.session_id = s.id
      WHERE s.moved_to IS NULL AND s.moving_from IS NULL AND s.scope <> 'work' AND s.agent_type <> 'reviewer' AND s.sister_of IS NULL
      AND (s.link_from IS NULL OR json_extract(s.link_from, '$.by') <> 'thread')
      AND COALESCE(p.workspace_id, s.workspace_id) IN (${marks})`).all(...codeWorkspaceIds) as unknown as { id: string; workspaceId: string; job: string | null; parentId: string | null; owner: number }[]
    return rows.map((r) => ({ ...r, owner: !!r.owner }))
  }

  /** The fenced threads with no stamp: Work threads and code threads a job's thread marked. The backfill's read. */
  unstampedFenced(): string[] {
    return (this.stmt(`SELECT id FROM sessions WHERE (scope = 'work' OR (link_from IS NOT NULL AND json_extract(link_from, '$.by') = 'thread'))
      AND id NOT IN (SELECT session_id FROM session_one_kind)`).all() as { id: string }[]).map((r) => r.id)
  }

  openJobRepo(id: string, checkout: OpenedRepo | SessionRepo): SessionMeta {
    const { mode, branch, ...repo } = 'mode' in checkout ? checkout :
      { ...checkout, mode: 'write' as const, branch: `tc/link-${id}` }
    const insert = this.stmt(`INSERT INTO session_repos
      (session_id, link_id, sector, workspace_id, project_id, base, target, cwd, mode, branch)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    const add = (r: OpenedRepo, m: string, b: string | null) =>
      insert.run(id, r.linkId, r.sector, r.workspaceId, r.projectId, r.base, r.target, r.cwd, m, b)
    this.db.exec('SAVEPOINT open_repo')
    let rows: { id: string }[]
    try {
      const session = this.getSession(id)
      if (!session || session.agentType === 'reviewer') throw new Error('Cannot open a repo here.')
      const first = session.openedRepo
      if (first && !session.openedRepos) add(first, 'write', `tc/link-${id}`)
      const previous = session.openedRepos?.find(r => r.linkId === repo.linkId)
      if (previous) {
        if (previous.mode !== 'read' || mode !== 'write' || previous.workspaceId !== repo.workspaceId ||
            previous.sector !== repo.sector || previous.projectId !== repo.projectId || previous.base !== repo.base ||
            previous.target !== repo.target) throw new Error('The checkout changed.')
        this.stmt("UPDATE session_repos SET mode = 'write', cwd = ?, branch = ? WHERE session_id = ? AND link_id = ?")
          .run(repo.cwd, branch, id, repo.linkId)
      } else add(repo, mode, branch)
      if (!first || first.linkId === repo.linkId)
        this.stmt('UPDATE sessions SET opened_repo = ? WHERE id = ?').run(JSON.stringify(repo), id)
      rows = this.markProjectPress(id, true)
      this.db.exec('RELEASE open_repo')
    } catch (error) {
      this.db.exec('ROLLBACK TO open_repo; RELEASE open_repo')
      throw error
    }
    return this.notifyPress(id, rows)
  }

  requireProjectPress(id: string): SessionMeta {
    return this.notifyPress(id, this.markProjectPress(id, false))
  }

  /** A move that froze the row first wins. Far starters belong to another computer. */
  private markProjectPress(id: string, opening: boolean) {
    const rows = this.stmt(`WITH RECURSIVE tree(id) AS (
        SELECT id FROM sessions WHERE id = ?
          AND moving_to IS NULL AND moving_from IS NULL AND moved_to IS NULL
        UNION
        SELECT s.id FROM sessions s JOIN tree t ON s.parent_id = t.id OR
          (s.far_starter IS NULL AND s.started_by = t.id) OR s.plan_thread_id = t.id
      ) UPDATE sessions SET
        project_press = CASE WHEN id = ? AND ? THEN project_press ELSE 1 END,
        updated_at = ?
      WHERE id IN (SELECT id FROM tree) RETURNING id`)
      .all(id, id, Number(opening), Date.now()) as { id: string }[]
    if (!rows.length) throw new Error(opening ? 'This thread moved.' : 'Cannot require approval on this thread here. The message was refused.')
    return rows
  }

  private notifyPress(id: string, rows: { id: string }[]) {
    const opened = this.rowWritten(id)!
    for (const row of rows) if (row.id !== id) this.rowWritten(row.id)
    return opened
  }

  /** The person asked to see the thread again: unread until next seen. */
  markSessionUnread(id: string, explicit = false): SessionMeta | null {
    const cur = this.getSession(id)
    if (!cur || (!explicit && (cur.readAt ?? 0) === 0)) return null
    // A queued read can predate even a second Mark unread at read_at = 0.
    this.stmt(`UPDATE sessions SET read_at = 0, unread_version = unread_version + ? WHERE id = ?`).run(explicit ? 1 : 0, id)
    return this.rowWritten(id)
  }

  /** A Work subagent's record as stored (work/working.ts reads it); null when it keeps none. Host-only: no meta carries it. */
  sessionWorking(id: string): string | null {
    const row = this.stmt(`SELECT working_json FROM sessions WHERE id = ?`).get(id) as { working_json: string | null } | undefined
    return row?.working_json ?? null
  }

  /** The agent app's provider and the version the thread's harness last started on; null when the row is gone. Host-only: no meta carries it. */
  sessionAppVersion(id: string): { provider: string; version: string | null } | null {
    const row = this.stmt(`SELECT provider, app_version FROM sessions WHERE id = ?`).get(id) as { provider: string; app_version: string | null } | undefined
    return row ? { provider: row.provider, version: row.app_version } : null
  }

  /** Stamps the version a launch booted. Not an edit: updated_at and the meta stay put. */
  setSessionAppVersion(id: string, version: string): void {
    this.stmt(`UPDATE sessions SET app_version = ? WHERE id = ?`).run(version, id)
  }

  /** Keeps a Work subagent's record (null clears it). Not an edit: updated_at stays put, and the row's meta is unchanged, so the index has nothing to hear; the keeper publishes the row's projection itself. */
  setSessionWorking(id: string, json: string | null): void {
    this.stmt(`UPDATE sessions SET working_json = ? WHERE id = ?`).run(json, id)
  }

  /** The account a thread spends from now, as the gateway reports it. Not
   *  an edit: updated_at stays put so the list keeps its order. */
  setSessionAccount(id: string, account: string | null): SessionMeta | null {
    this.stmt(`UPDATE sessions SET account_current = ? WHERE id = ?`).run(account, id)
    return this.rowWritten(id)
  }

  /** The last context reading off the harness stream, kept so a relaunch
   *  shows the real level instead of whatever the log's last compaction
   *  left. Its own statement: a reading is not an edit, so updated_at
   *  stays put and the list keeps its order. `answer` is the answer that
   *  gave the reading, for the account pick (accountScore.ts `holdsCache`). */
  setSessionContext(id: string, context: { tokens: number; window: number | null } | null, answer: LastAnswer | null = null): void {
    this.stmt(`UPDATE sessions SET context_tokens = ?, context_window = ?, last_answer = ? WHERE id = ?`).run(
      context?.tokens ?? null,
      context?.window ?? null,
      answer && JSON.stringify(answer),
      id
    )
    this.rowChanged({ id, context })
  }

  lastAnswer(id: string): LastAnswer | null {
    const row = this.stmt(`SELECT last_answer AS answer FROM sessions WHERE id = ?`).get(id) as { answer: string | null } | undefined
    return row?.answer ? (JSON.parse(row.answer) as LastAnswer) : null
  }

  // ── thread notes (threadNotes.ts): the mirror of notes.md ──────────

  getSessionNotes(sessionId: string): { text: string; updatedAt: number } | null {
    const row = this.stmt(`SELECT text, updated_at AS updatedAt FROM session_notes WHERE session_id = ?`).get(
      sessionId
    ) as unknown as { text: string; updatedAt: number } | undefined
    return row ?? null
  }

  setSessionNotes(sessionId: string, text: string, updatedAt: number): void {
    this.stmt(
      `INSERT INTO session_notes (session_id, text, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at`
    ).run(sessionId, text, updatedAt)
  }

  /** One fact of a master's batch (batchTimeline.ts); `masterId` '' for the host's own. `seq`: the row of the thread's
   *  own log the fact was said in, which is its receipt: a fact of that thread and row already kept is not kept twice,
   *  in the one statement that writes it (a line told again after its answer was lost, or after a failed write). */
  addBatchFact(masterId: string, at: number, kind: string, sessionId: string | null, payload: string, seq?: number): void {
    if (seq === undefined || sessionId === null) {
      this.stmt(`INSERT INTO batch_timeline (master_id, at, kind, session_id, payload) VALUES (?, ?, ?, ?, ?)`).run(masterId, at, kind, sessionId, payload)
      return
    }
    this.stmt(
      `INSERT INTO batch_timeline (master_id, at, kind, session_id, payload) SELECT ?, ?, ?, ?, ?
         WHERE NOT EXISTS (SELECT 1 FROM batch_timeline WHERE master_id = ? AND session_id = ? AND json_extract(payload, '$.seq') = ?)`
    ).run(masterId, at, kind, sessionId, payload, masterId, sessionId, seq)
  }

  /** One line of a master's work log that its timeline does not hold (batchLog.ts). `ref` is its receipt (the row it
   *  was read from, or the id of what it names): a line already kept is not kept twice. True when it was written. */
  addLogFact(masterId: string, at: number, kind: string, ref: string, payload: string): boolean {
    return this.stmt(`INSERT OR IGNORE INTO batch_log (master_id, at, kind, ref, payload) VALUES (?, ?, ?, ?, ?)`).run(masterId, at, kind, ref, payload).changes > 0
  }

  /** A master's log lines older than `before` and not before `since`, newest first, `limit` at most. */
  logFacts(masterId: string, before: number, since: number, limit: number): { at: number; payload: string }[] {
    return this.stmt(`SELECT at, payload FROM batch_log WHERE master_id = ? AND at < ? AND at >= ? ORDER BY at DESC, rowid DESC LIMIT ?`).all(masterId, before, since, limit) as unknown as { at: number; payload: string }[]
  }

  /** The newest `said` line of a master's log (the closing words of a turn), or the first one after `after`. */
  logSaid(masterId: string, after?: number): LogEntry | null {
    const row = this
      .stmt(`SELECT payload FROM batch_log WHERE master_id = ? AND at > ? AND kind = 'said' ORDER BY at ${after === undefined ? 'DESC' : 'ASC'} LIMIT 1`)
      .get(masterId, after ?? 0) as { payload: string } | undefined
    return row ? (JSON.parse(row.payload) as LogEntry) : null
  }

  /** A line that should never have been kept (a card the host answered itself, which never waited on him). */
  dropLogFact(masterId: string, kind: string, ref: string): void {
    this.stmt(`DELETE FROM batch_log WHERE master_id = ? AND kind = ? AND ref = ?`).run(masterId, kind, ref)
  }

  /** The card of an `asked` line was answered at `at`: the line says so from now on. */
  closeLogAsk(masterId: string, requestId: string, at: number): void {
    this.stmt(`UPDATE batch_log SET payload = json_set(payload, '$.closed', ?) WHERE master_id = ? AND kind = 'asked' AND ref = ? AND json_extract(payload, '$.closed') IS NULL`).run(at, masterId, requestId)
  }

  /** What one thread of the master's batch said (its status lines and decisions), newest first: what a start again
   *  carries (startAgain.ts). A far thread goes by `<env>:<id>`. */
  threadSaid(masterId: string, sessionId: string, limit: number): { text: string }[] {
    const rows = this.stmt(
      `SELECT payload FROM batch_timeline WHERE master_id = ? AND session_id = ? AND kind IN ('thread-status', 'decision') ORDER BY at DESC, rowid DESC LIMIT ?`
    ).all(masterId, sessionId, limit) as unknown as { payload: string }[]
    return rows.flatMap((r) => {
      try {
        const text = (JSON.parse(r.payload) as { text?: unknown }).text
        return typeof text === 'string' && text.trim() ? [{ text }] : []
      } catch {
        return []
      }
    })
  }

  /** Whether the master's timeline already holds a fact of this kind for the child. */
  hasBatchFact(masterId: string, kind: string, sessionId: string): boolean {
    return !!this.stmt(`SELECT 1 FROM batch_timeline WHERE master_id = ? AND kind = ? AND session_id = ? LIMIT 1`).get(masterId, kind, sessionId)
  }

  /** Up to `limit` facts of the master, and the host's Away flips recorded under `awayNames` (two at most: a workspace's
   *  key, a kind's name from before workspaces had switches), newest first, older than `before` and not before `since`. */
  batchFacts(masterId: string, before: number, since: number, limit: number, awayNames: readonly string[]): { at: number; payload: string }[] {
    // Two reads, each off the index in its own order. As one read with an OR, SQLite took every fact in the span and
    // sorted them for each page, so reading a timeline back (a run record, each minute) grew with its length squared.
    type Fact = { id: number; at: number; payload: string }
    const own = this.stmt(
      `SELECT rowid AS id, at, payload FROM batch_timeline WHERE master_id = ? AND at < ? AND at >= ? ORDER BY at DESC, rowid DESC LIMIT ?`
    ).all(masterId, before, since, limit) as unknown as Fact[]
    const away = this.stmt(
      `SELECT rowid AS id, at, payload FROM batch_timeline
         WHERE master_id = '' AND json_extract(payload, '$.text') IN (?, ?) AND at < ? AND at >= ?
         ORDER BY at DESC, rowid DESC LIMIT ?`
    ).all(awayNames[0] ?? '', awayNames[1] ?? awayNames[0] ?? '', before, since, limit) as unknown as Fact[]
    if (away.length) own.push(...away)
    return (away.length ? own.sort((a, b) => b.at - a.at || b.id - a.id).slice(0, limit) : own).map(({ at, payload }) => ({ at, payload }))
  }

  /** A master's facts recorded after the one numbered `afterId`, in the order they were recorded (not their own
   *  times: a fact another host tells late is recorded late), `limit` at most. What a master has yet to read. */
  batchFactsAfter(masterId: string, afterId: number, limit: number): { id: number; at: number; payload: string }[] {
    return this.stmt(`SELECT rowid AS id, at, payload FROM batch_timeline WHERE master_id = ? AND rowid > ? ORDER BY rowid ASC LIMIT ?`).all(
      masterId,
      afterId,
      limit
    ) as unknown as { id: number; at: number; payload: string }[]
  }

  /** The number of the newest fact recorded for this master; 0 with none. Its own, never another master's: a number
   *  freed by another batch's deletion may be given again, and a fact of this master's is only ever numbered past its own. */
  lastBatchFactId(masterId: string): number {
    return (this.stmt(`SELECT MAX(rowid) AS id FROM batch_timeline WHERE master_id = ?`).get(masterId) as { id: number | null } | undefined)?.id ?? 0
  }

  /** The host's newest Away flips recorded under these names (master ''), newest first. */
  awayFlips(awayNames: readonly string[], limit: number): { at: number; payload: string }[] {
    return this.stmt(
      `SELECT at, payload FROM batch_timeline WHERE master_id = '' AND json_extract(payload, '$.text') IN (?, ?) ORDER BY at DESC, rowid DESC LIMIT ?`
    ).all(awayNames[0] ?? '', awayNames[1] ?? awayNames[0] ?? '', limit) as unknown as { at: number; payload: string }[]
  }

  deleteSessionNotes(sessionId: string): void {
    this.stmt(`DELETE FROM session_notes WHERE session_id = ?`).run(sessionId)
  }

  /** Notes whose text contains the needle (case-insensitive), newest first:
   *  what session search folds in beside the transcript hits. */
  async searchNotes(options: { query: string; workspaceId?: string; limit?: number; scope?: 'work'; sessionIds?: readonly string[] }): Promise<{
    sessionId: string
    updatedAt: number
    snippet: string
  }[]> {
    const needle = options.query.trim().toLowerCase()
    if (!needle) return []
    const sql = `SELECT n.session_id AS sessionId, n.updated_at AS updatedAt,
                        substr(n.text, max(1, instr(lower(n.text), ?) - 60), 180) AS snippet
                 FROM session_notes n JOIN sessions s ON s.id = n.session_id
                 WHERE instr(lower(n.text), ?) > 0 AND s.sister_of IS NULL
                   ${options.workspaceId ? 'AND s.workspace_id = ?' : ''}
                   ${options.scope === 'work' ? WORK_ROWS_SQL : ''}
                   ${options.sessionIds ? THREADS_SQL('n.session_id') : ''}
                 ORDER BY n.updated_at DESC
                 LIMIT ?`
    const params = [needle, needle, ...(options.workspaceId ? [options.workspaceId] : []), ...(options.sessionIds ? [JSON.stringify(options.sessionIds)] : []), options.limit ?? SEARCH_CAP]
    return this.searchRows(sql, params)
  }

  /** Thread type changed mid-conversation; the next send re-instructs.
   *  Server-only state — never part of SessionMeta. */
  getRetyped(id: string): boolean {
    const r = this.stmt(`SELECT retyped FROM sessions WHERE id = ?`).get(id) as
      { retyped: number } | undefined
    return !!r?.retyped
  }

  /** Not part of SessionMeta: the index never sees it. */
  setRetyped(id: string, on: boolean): void {
    this.stmt(`UPDATE sessions SET retyped = ? WHERE id = ?`).run(on ? 1 : 0, id)
  }

  /** Delete a session and all of its descendants (log included). */
  deleteSessionTree(id: string): string[] {
    this.flushEvents()
    const ids: string[] = []
    const collect = (cur: string): void => {
      ids.push(cur)
      const kids = this
        .stmt(`SELECT id FROM sessions WHERE parent_id = ?`)
        .all(cur) as unknown as { id: string }[]
      for (const k of kids) collect(k.id)
    }
    collect(id)
    const del = this.stmt(`DELETE FROM sessions WHERE id = ?`)
    const delEvents = this.stmt(`DELETE FROM events WHERE session_id = ?`)
    const delCold = this.stmt(`DELETE FROM cold.events WHERE session_id = ?`)
    const delFold = this.stmt(`DELETE FROM session_folds WHERE session_id = ?`)
    const delNotes = this.stmt(`DELETE FROM session_notes WHERE session_id = ?`)
    const delTimeline = this.stmt(`DELETE FROM batch_timeline WHERE master_id = ?`)
    const delLog = this.stmt(`DELETE FROM batch_log WHERE master_id = ?`)
    const delParked = this.stmt(`DELETE FROM parked_reports WHERE session_id = ?`)
    const delFacts = this.stmt(`DELETE FROM status_facts WHERE session_id = ?`)
    const delStop = this.stmt(`DELETE FROM limit_stops WHERE session_id = ?`)
    const delHeard = this.stmt(`DELETE FROM limit_heard WHERE session_id = ?`)
    const delPause = this.stmt(`DELETE FROM pause_records WHERE session_id = ?`)
    const delFall = this.stmt(`DELETE FROM fable_falls WHERE session_id = ?`)
    const delOwed = this.stmt(`DELETE FROM owed_starts WHERE session_id = ?`)
    const delSaved = this.stmt(`DELETE FROM saved_queues WHERE session_id = ?`)
    const delLeft = this.stmt(`DELETE FROM settings WHERE key = ?`)
    for (const sid of ids) {
      delPause.run(sid)
      delFall.run(sid)
      delOwed.run(sid)
      delSaved.run(sid)
      delLeft.run(LEFT_HERE + sid)
      delEvents.run(sid)
      delCold.run(sid)
      delFold.run(sid)
      delNotes.run(sid)
      delTimeline.run(sid)
      delLog.run(sid)
      delParked.run(sid)
      delFacts.run(sid)
      delStop.run(sid)
      delHeard.run(sid)
      del.run(sid)
      this.nextSeq.delete(sid)
      this.coldIds.delete(sid)
      if (this.moving === sid) this.moving = null
    }
    this.turnIndex.forget(ids)
    for (const sid of ids) this.sisters.delete(sid)
    for (const sid of ids) this.rowChanged({ id: sid, row: null })
    return ids
  }

  // ── hot / cold ─────────────────────────────────────────────────────

  /** Archived sessions whose rows are still (partly) in the hot file, and
   *  unarchived ones left in cold: what the background mover has to do.
   *  Resumable by construction — a move that quit half-way shows up here
   *  again, and copying is idempotent (INSERT OR REPLACE on the key). */
  coldBacklog(): { toCold: string[]; toHot: string[] } {
    const ids = (sql: string): string[] =>
      (this.stmt(sql).all() as unknown as { id: string }[]).map((r) => r.id)
    return {
      // Each by its own small index (the sessions that wait, never every archived one).
      toCold: ids(`SELECT id FROM sessions INDEXED BY sessions_to_cold WHERE archived = 1 AND cold = 0 ORDER BY updated_at`),
      toHot: ids(`SELECT id FROM sessions INDEXED BY sessions_to_hot WHERE archived = 0 AND cold = 1`)
    }
  }

  /** Move up to `limit` of a session's hot rows (lowest seq first) to cold;
   *  with no limit, all of them. Returns how many moved and whether the
   *  session is now wholly cold. Between partial batches the session is
   *  `moving`, so readers settle it before reading.
   *
   *  Two transactions, one per file: the cold file has the rows for good
   *  before the hot file lets them go. SQLite commits a transaction over two
   *  WAL files one file at a time, the hot one first, so a process that died
   *  inside one COMMIT lost the step from both. A death between these two
   *  leaves the step in both files, the session still hot, and the next move
   *  writes over it. */
  moveToCold(sessionId: string, limit = 0): { moved: number; done: boolean } {
    this.flushEvents()
    // Archived again before its tidy ended: what the tidy would have cleared is this move's to write over, and the
    // turn index starts the session afresh (its rows sat in both files' indexes).
    if (this.getSetting(COLD_TIDY_PREFIX + sessionId) !== null) {
      this.stmt(`DELETE FROM settings WHERE key = ?`).run(COLD_TIDY_PREFIX + sessionId)
      this.turnIndex.forget([sessionId])
    }
    let upTo = Number.MAX_SAFE_INTEGER
    if (limit > 0) {
      const edge = this
        .stmt(`SELECT seq FROM events WHERE session_id = ? ORDER BY seq LIMIT 1 OFFSET ?`)
        .get(sessionId, limit) as { seq: number } | undefined
      if (edge) upTo = edge.seq - 1
    }
    const done = upTo === Number.MAX_SAFE_INTEGER
    const { lo } = this.stmt(`SELECT MIN(seq) AS lo FROM events WHERE session_id = ?`).get(sessionId) as { lo: number | null }
    let moved = 0
    if (lo !== null)
      this.transact(() => {
        moved = Number(
          this
            .stmt(
              `INSERT OR REPLACE INTO cold.events (session_id, seq, ts, payload)
               SELECT session_id, seq, ts, payload FROM events WHERE session_id = ? AND seq <= ?`
            )
            .run(sessionId, upTo).changes
        )
        this.turnIndex.addRange(sessionId, 'cold.events', lo, upTo)
      })
    this.transact(() => {
      if (lo !== null) {
        this.stmt(`DELETE FROM events WHERE session_id = ? AND seq <= ?`).run(sessionId, upTo)
        this.turnIndex.dropRange(sessionId, 'events', lo, upTo)
      }
      if (done) this.stmt(`UPDATE sessions SET cold = 1 WHERE id = ?`).run(sessionId)
    })
    if (done) {
      this.coldIds.add(sessionId)
      if (this.moving === sessionId) this.moving = null
    } else this.moving = sessionId
    return { moved, done }
  }

  private transact(write: () => void): void {
    this.db.exec('BEGIN')
    try {
      write()
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** How many of a session's rows sit in the cold file. */
  coldRowCount(sessionId: string): number {
    this.flushEvents()
    return (this.stmt(`SELECT COUNT(*) AS n FROM cold.events WHERE session_id = ?`).get(sessionId) as { n: number }).n
  }

  /**
   * Ahead of an unarchive of a long thread: copy up to `limit` of its cold
   * rows past `afterSeq` into the hot file, in one transaction, and change
   * nothing else. The thread stays archived and cold, so every reader and
   * every append still goes to the cold file, which stays whole; the copies
   * are what `moveToHot` then finds in place, so its one transaction writes
   * no payload again. A row is never changed once written, so a copy is the
   * row. Returns the highest seq this chunk reached, and `done` once no cold
   * row is past it.
   */
  warmToHot(sessionId: string, afterSeq: number, limit: number): { copied: number; lastSeq: number; done: boolean } {
    this.flushEvents()
    const edge = this
      .stmt(`SELECT seq FROM cold.events WHERE session_id = ? AND seq > ? ORDER BY seq LIMIT 1 OFFSET ?`)
      .get(sessionId, afterSeq, limit - 1) as { seq: number } | undefined
    const upTo = edge?.seq ?? Number.MAX_SAFE_INTEGER
    const copied = this
      .stmt(
        `INSERT OR IGNORE INTO events (session_id, seq, ts, payload)
         SELECT session_id, seq, ts, payload FROM cold.events WHERE session_id = ? AND seq > ? AND seq <= ?`
      )
      .run(sessionId, afterSeq, upTo).changes
    return { copied: Number(copied), lastSeq: edge?.seq ?? afterSeq, done: !edge }
  }

  /**
   * Bring a session back to the hot file, in one transaction: the hot file,
   * which gets the rows, commits before the cold one, which lets them go
   * (see `moveToCold`; `tidyCold` the same). Idempotent; a
   * session split across the files (a move that quit half-way) comes back
   * whole, and a row `warmToHot` already copied is found in place, not
   * written again.
   *
   * `tidyLater` (a long thread): the transaction only makes the hot file
   * whole and flips the session; its cold rows and the turn index's rows
   * for them are left where they are, under a marker in `settings`, and
   * `tidyCold` clears them in chunks behind it (cold.ts). The thread is hot
   * and whole from the flip on; until the tidy ends a search of live
   * threads may miss its older turns, and nothing else reads what is left.
   */
  moveToHot(sessionId: string, opts: { tidyLater?: boolean } = {}): number {
    this.flushEvents()
    this.db.exec('BEGIN')
    try {
      const moved = this
        .stmt(
          `INSERT OR IGNORE INTO events (session_id, seq, ts, payload)
           SELECT session_id, seq, ts, payload FROM cold.events WHERE session_id = ?`
        )
        .run(sessionId).changes
      this.stmt(`UPDATE sessions SET cold = 0 WHERE id = ?`).run(sessionId)
      if (opts.tidyLater) {
        this.stmt(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, '1')`).run(COLD_TIDY_PREFIX + sessionId)
      } else {
        this.stmt(`DELETE FROM cold.events WHERE session_id = ?`).run(sessionId)
        this.stmt(`DELETE FROM settings WHERE key = ?`).run(COLD_TIDY_PREFIX + sessionId)
        this.turnIndex.moveRows(sessionId, 'cold.events', 'events', 0, Number.MAX_SAFE_INTEGER)
      }
      this.db.exec('COMMIT')
      this.coldIds.delete(sessionId)
      if (this.moving === sessionId) this.moving = null
      return Number(moved)
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** The sessions `moveToHot` left to tidy: hot and whole, their cold rows and index rows still to clear. */
  tidyBacklog(): string[] {
    return [...this.settingsWithPrefix(COLD_TIDY_PREFIX).keys()].map((key) => key.slice(COLD_TIDY_PREFIX.length)).filter(Boolean)
  }

  /**
   * One chunk of a tidy: up to `limit` of the session's lowest cold rows go,
   * and the turn index's rows for those seqs move to the hot file's index,
   * in one transaction. A session that is gone, archived again or moving
   * has nothing to tidy: `moveToCold` took the marker and the index back.
   */
  tidyCold(sessionId: string, limit: number): { cleared: number; done: boolean } {
    this.flushEvents()
    const row = this.stmt(`SELECT archived, cold FROM sessions WHERE id = ?`).get(sessionId) as { archived: number; cold: number } | undefined
    const marker = COLD_TIDY_PREFIX + sessionId
    if (!row || row.archived || row.cold || this.moving === sessionId) {
      this.stmt(`DELETE FROM settings WHERE key = ?`).run(marker)
      return { cleared: 0, done: true }
    }
    const span = this
      .stmt(`SELECT MIN(seq) AS lo, MAX(seq) AS hi, COUNT(*) AS n FROM (SELECT seq FROM cold.events WHERE session_id = ? ORDER BY seq LIMIT ?)`)
      .get(sessionId, limit) as { lo: number | null; hi: number | null; n: number }
    this.db.exec('BEGIN')
    try {
      if (span.lo !== null && span.hi !== null) {
        this.stmt(`DELETE FROM cold.events WHERE session_id = ? AND seq <= ?`).run(sessionId, span.hi)
        this.turnIndex.moveRows(sessionId, 'cold.events', 'events', span.lo, span.hi)
      }
      const done = span.n < limit
      if (done) this.stmt(`DELETE FROM settings WHERE key = ?`).run(marker)
      this.db.exec('COMMIT')
      return { cleared: span.n, done }
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** How many rows a session has in each file (tests, the mover's log). */
  eventCounts(sessionId: string): { hot: number; cold: number } {
    this.flushEvents()
    const count = (table: string): number =>
      (this.stmt(`SELECT COUNT(*) AS n FROM ${table} WHERE session_id = ?`).get(sessionId) as { n: number }).n
    return { hot: count('events'), cold: count('cold.events') }
  }

  /** Rows of these sessions changed under the store (a move landed or left):
   *  forget the seq counters and tier flags it cached, and reread the tier. */
  forgetSessions(ids: readonly string[]): void {
    this.flushEvents()
    const tier = this.stmt(`SELECT cold FROM sessions WHERE id = ?`)
    for (const id of ids) {
      this.nextSeq.delete(id)
      this.stmt(`UPDATE session_folds SET has_user_text = -1, has_completed_turn = -1, last_turn_stopped = 0, last_user_seq = -1, prev_user_seq = -1 WHERE session_id = ?`).run(id)
      if (this.moving === id) this.moving = null
      const r = tier.get(id) as { cold: number } | undefined
      if (r?.cold) this.coldIds.add(id)
      else this.coldIds.delete(id)
    }
    this.sessionsVersion += 1
    // The index held the old rows: drop them and read the table again.
    this.turnIndex.forget(ids)
    if (this.indexing) void this.backfillTurnIndex().catch((error) => console.error('[search] re-index failed:', error))
  }

  /** Lifts a move's freeze from these threads. */
  thawMove(ids: readonly string[]): void {
    for (const id of ids) this.stmt(`UPDATE sessions SET moving_to = NULL, move_id = NULL WHERE id = ? AND moved_to IS NULL AND moving_from IS NULL`).run(id)
  }

  /** The host a thread is crossing to while a move freezes it (sessionMove.ts), else null. */
  movingTo(id: string): string | null {
    const r = this.stmt(`SELECT moving_to FROM sessions WHERE id = ?`).get(id) as { moving_to: string | null } | undefined
    return r?.moving_to ?? null
  }

  /** Whether a thread `getSession` does not show still has what it kept here: it moved to another computer, is landing
   *  from one, or was moved back by a move that did not finish (sessionMove.ts `LEFT_HERE`). */
  leftHere(id: string): boolean {
    return !!this.stmt(
      `SELECT 1 FROM sessions WHERE id = ? AND NOT (${VISIBLE}) UNION ALL SELECT 1 FROM settings WHERE key = ? LIMIT 1`
    ).get(id, LEFT_HERE + id)
  }

  getSession(id: string): SessionMeta | null {
    const r = this.stmt(`SELECT * FROM sessions WHERE id = ? AND ${VISIBLE}`).get(id) as
      SessionRowRaw | undefined
    return r ? this.withRepos(r) : null
  }

  /** Visible, unarchived root threads created before `before` with no row
   *  in either event file: the boot's empty-thread sweep reads these. */
  emptyRootThreads(before: number): SessionMeta[] {
    this.flushEvents()
    const rows = this
      .stmt(
        `SELECT * FROM sessions s WHERE s.parent_id IS NULL AND s.archived = 0 AND s.created_at < ? AND ${VISIBLE}
           AND NOT EXISTS (SELECT 1 FROM events e WHERE e.session_id = s.id)
           AND NOT EXISTS (SELECT 1 FROM cold.events c WHERE c.session_id = s.id)`
      )
      .all(before) as unknown as SessionRowRaw[]
    return rows.map(this.withRepos)
  }

  childrenOf(parentId: string): SessionMeta[] {
    const rows = this
      .stmt(`SELECT * FROM sessions WHERE parent_id = ? AND ${VISIBLE} ORDER BY created_at DESC`)
      .all(parentId) as unknown as SessionRowRaw[]
    return rows.map(this.withRepos)
  }

  /** A session's newest `user-text` rows, newest first, at most `limit` (the Outbox's reader of his words, outbox/ask.ts). */
  recentUserTexts(sessionId: string, limit: number): EventRow[] {
    this.flushEvents()
    const rows = this
      .stmt(`SELECT seq, ts, payload FROM ${this.eventsTable(sessionId)} WHERE session_id = ? AND json_extract(payload, '$.type') = 'user-text' ORDER BY seq DESC LIMIT ?`)
      .all(sessionId, limit) as unknown as { seq: number; ts: number; payload: string }[]
    return rows.map((r) => ({ sessionId, seq: Number(r.seq), ts: Number(r.ts), event: JSON.parse(r.payload) as AgentEvent }))
  }

  /** What a session's newest `background-tasks` row lists, by label: what a watching thread was waiting on when the
   *  host went down (sessions.ts resetStaleStatuses). Empty when it lists nothing or there is no such row. */
  lastBackgroundLabels(sessionId: string): string[] {
    this.flushEvents()
    const row = this
      .stmt(`SELECT payload FROM ${this.eventsTable(sessionId)} WHERE session_id = ? AND json_extract(payload, '$.type') = 'background-tasks' ORDER BY seq DESC LIMIT 1`)
      .get(sessionId) as { payload: string } | undefined
    if (!row) return []
    const event = JSON.parse(row.payload) as AgentEvent
    if (event.type !== 'background-tasks') return []
    return (event.items?.length ? event.items.map((t) => t.label) : event.tasks).map((l) => l.trim()).filter(Boolean)
  }

  /** A task as the newest `background-tasks` row of a session that lists it says it (a long-ended task's command,
   *  for its log: runWiring.ts `pastTask`), with when it ended (its settle row's time; the listing's own when no
   *  settle was written); null when none names it. The rows are matched on the task's id in the query, so no count
   *  of newer listings hides an old one. */
  backgroundTaskItem(sessionId: string, taskId: string): EndedTask | null {
    this.flushEvents()
    const table = this.eventsTable(sessionId)
    const listed = this
      .stmt(`SELECT ts, payload FROM ${table} WHERE session_id = ? AND json_extract(payload, '$.type') = 'background-tasks' AND instr(payload, ?) > 0 ORDER BY seq DESC LIMIT 8`)
      .all(sessionId, `"id":${JSON.stringify(taskId)}`) as unknown as { ts: number; payload: string }[]
    for (const r of listed) {
      const event = JSON.parse(r.payload) as AgentEvent
      const item = event.type === 'background-tasks' ? event.items?.find((t) => t.id === taskId) : undefined
      if (!item) continue
      const settled = this
        .stmt(`SELECT ts, payload FROM ${table} WHERE session_id = ? AND json_extract(payload, '$.type') = 'background-task' AND json_extract(payload, '$.taskId') = ? ORDER BY seq DESC LIMIT 1`)
        .get(sessionId, taskId) as { ts: number; payload: string } | undefined
      const status = settled ? (JSON.parse(settled.payload) as { status?: string }).status : undefined
      const { life: _life, foreground: _foreground, ...rest } = item
      return { ...rest, endedAt: Number(settled?.ts ?? r.ts), outcome: status === 'failed' ? 'failed' : status === 'stopped' ? 'stopped' : 'finished' }
    }
    return null
  }

  /**
   * The seqs of a log's last two user rows (0: none), from the fold row where the flush keeps them; read from the
   * log once where they are not known, and kept. `need` says how much the caller reads: the last alone, or both.
   */
  private userSeqs(sessionId: string, need: 'last' | 'both'): { last: number; prev: number } {
    const kept = this.stmt(`SELECT last_user_seq AS last, prev_user_seq AS prev FROM session_folds WHERE session_id = ?`).get(sessionId) as
      { last: number; prev: number } | undefined
    if (kept && kept.last >= 0 && (need === 'last' || kept.last === 0 || kept.prev >= 0)) return { last: kept.last, prev: Math.max(kept.prev, 0) }
    const rows = this
      .stmt(`SELECT seq FROM ${this.eventsTable(sessionId)} WHERE session_id = ? AND json_extract(payload, '$.type') = 'user-text' ORDER BY seq DESC LIMIT 2`)
      .all(sessionId) as unknown as { seq: number }[]
    const found = { last: Number(rows[0]?.seq ?? 0), prev: Number(rows[1]?.seq ?? 0) }
    // Kept on the fold row, made here as the flush makes one (folded to nothing yet) where the session has none.
    this.stmt(`INSERT INTO session_folds (session_id, folded_seq, fold_version, last_user_seq, prev_user_seq) VALUES (?, 0, 0, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET last_user_seq = excluded.last_user_seq, prev_user_seq = excluded.prev_user_seq`).run(sessionId, found.last, found.prev)
    return found
  }

  /** The seq of the last user turn in a session's log, null when it has none. */
  lastUserTurnSeq(sessionId: string): number | null {
    this.flushEvents()
    return this.userSeqs(sessionId, 'last').last || null
  }

  /** Remember sessions to resume at the next boot; a session already
   *  recorded keeps one row, with the newer values. */
  recordResumeAfterBoot(rows: ResumeAfterBootRow[]): void {
    if (rows.length === 0) return
    const insert = this.stmt(
      `INSERT OR REPLACE INTO resume_after_boot (session_id, recorded_at, last_user_seq, shutdown_at) VALUES (?, ?, ?, ?)`
    )
    this.db.exec('BEGIN')
    try {
      for (const row of rows) insert.run(row.sessionId, row.recordedAt, row.lastUserSeq, row.shutdownAt)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** Every recorded session, oldest record first. */
  listResumeAfterBoot(): ResumeAfterBootRow[] {
    const rows = this
      .stmt(`SELECT session_id, recorded_at, last_user_seq, shutdown_at FROM resume_after_boot ORDER BY recorded_at, rowid`)
      .all() as unknown as { session_id: string; recorded_at: number; last_user_seq: number | null; shutdown_at: number | null }[]
    return rows.map((r) => ({ sessionId: r.session_id, recordedAt: r.recorded_at, lastUserSeq: r.last_user_seq, shutdownAt: r.shutdown_at }))
  }

  clearResumeAfterBoot(sessionIds: string[]): void {
    const del = this.stmt(`DELETE FROM resume_after_boot WHERE session_id = ?`)
    for (const id of sessionIds) del.run(id)
  }

  /** A thread stopped on a usage limit or a cut turn (limitResume.ts); a newer stop of the same thread replaces the row. */
  putLimitStop(row: LimitStopRow): void {
    this.stmt(`INSERT OR REPLACE INTO limit_stops (session_id, why, stopped_at, told, tried_at) VALUES (?, ?, ?, ?, ?)`).run(
      row.sessionId,
      row.why,
      row.stoppedAt,
      row.halted ? (row.paused ? PAUSE_CODE[row.paused] : 2) : row.told ? 1 : 0,
      row.triedAt ?? null
    )
  }

  listLimitStops(): LimitStopRow[] {
    const rows = this.stmt(`SELECT session_id, why, stopped_at, told, tried_at FROM limit_stops ORDER BY stopped_at, rowid`).all() as unknown as {
      session_id: string
      why: string
      stopped_at: number
      told: number
      tried_at: number | null
    }[]
    return rows.map((r) => ({ sessionId: r.session_id, why: r.why === 'limit' || r.why === 'setup' ? r.why : 'cut', stoppedAt: r.stopped_at, told: r.told === 1, ...(r.told >= 2 ? { halted: true } : {}), ...(PAUSED_OF[r.told] ? { paused: PAUSED_OF[r.told] } : {}), ...(r.tried_at !== null ? { triedAt: r.tried_at } : {}) }))
  }

  dropLimitStop(sessionId: string): void {
    this.stmt(`DELETE FROM limit_stops WHERE session_id = ?`).run(sessionId)
  }

  /** What is parked for a thread, whole; an empty list takes the row away. */
  putParkedReports(sessionId: string, reports: readonly unknown[]): void {
    if (reports.length === 0) this.stmt(`DELETE FROM parked_reports WHERE session_id = ?`).run(sessionId)
    else this.stmt(`INSERT OR REPLACE INTO parked_reports (session_id, reports) VALUES (?, ?)`).run(sessionId, JSON.stringify(reports))
  }

  /** Every thread's parked reports, for the threads that still exist. */
  listParkedReports(): { sessionId: string; reports: unknown[] }[] {
    // A deleted thread's reports go with it.
    this.stmt(`DELETE FROM parked_reports WHERE session_id NOT IN (SELECT id FROM sessions)`).run()
    const rows = this.stmt(`SELECT session_id, reports FROM parked_reports`).all() as unknown as { session_id: string; reports: string }[]
    return rows.flatMap((r) => {
      try {
        const reports = JSON.parse(r.reports) as unknown
        return Array.isArray(reports) && reports.length ? [{ sessionId: r.session_id, reports }] : []
      } catch {
        return []
      }
    })
  }

  /** One host resume of a root's tree, counted against the night's cap. Rows older than `keepSince` go on the way:
   *  a count is a read on hot paths, so the sweep is here and not there. */
  addLimitResume(rootId: string, at: number, keepSince = -Infinity, sessionIds: readonly string[] = []): void {
    this.stmt(`DELETE FROM limit_resumes WHERE at < ?`).run(keepSince)
    // One row per thread it tried; none named is the whole root's, as a row from before the column.
    // A try's row says it went in once the harness took its nudge (`markLimitResumesSent`); a root-wide row is taken as gone in.
    const put = this.stmt(`INSERT INTO limit_resumes (root_id, at, session_id, sent) VALUES (?, ?, ?, ?)`)
    for (const id of sessionIds.length ? sessionIds : [null]) put.run(rootId, at, id, id === null ? 1 : 0)
  }

  /** A host resume's try charged to these threads and its time kept on each one's stop, in one transaction
   *  (limitResume.ts `charge`): a restart finds the try and the clock it set together, or neither. */
  chargeLimitResume(rootId: string, at: number, keepSince: number, stops: readonly LimitStopRow[]): void {
    this.db.exec('BEGIN')
    try {
      this.addLimitResume(rootId, at, keepSince, stops.map((r) => r.sessionId))
      for (const row of stops) this.putLimitStop(row)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** The host resumes a root's tree has had since `since`: with `sessionId`, those that tried that thread (and the
   *  root-wide rows from before tries were per thread). */
  countLimitResumes(rootId: string, since: number, sessionId?: string): number {
    if (sessionId === undefined) return (this.stmt(`SELECT COUNT(DISTINCT at) AS n FROM limit_resumes WHERE root_id = ? AND at >= ?`).get(rootId, since) as { n: number }).n
    return (
      this.stmt(`SELECT COUNT(*) AS n FROM limit_resumes WHERE root_id = ? AND at >= ? AND (session_id = ? OR session_id IS NULL)`).get(rootId, since, sessionId) as { n: number }
    ).n
  }

  /** Takes back a thread's newest try: a fall after a return to Fable (shared/fableReturn.ts) is no resume of the night. */
  forgiveLimitResume(rootId: string, sessionId: string): void {
    this.stmt(`DELETE FROM limit_resumes WHERE rowid = (SELECT MAX(rowid) FROM limit_resumes WHERE root_id = ? AND session_id = ?)`).run(rootId, sessionId)
  }

  /** These threads' newest tries went in: their harness took the nudge. */
  markLimitResumesSent(rootId: string, sessionIds: readonly string[]): void {
    const st = this.stmt(`UPDATE limit_resumes SET sent = 1 WHERE rowid = (SELECT MAX(rowid) FROM limit_resumes WHERE root_id = ? AND session_id = ?)`)
    for (const id of sessionIds) st.run(rootId, id)
  }

  /** Of a thread's tries since `since`, those whose nudge went in (root-wide rows from before included). */
  countLimitResumesSent(rootId: string, since: number, sessionId: string): number {
    return (
      this.stmt(`SELECT COUNT(*) AS n FROM limit_resumes WHERE root_id = ? AND at >= ? AND sent = 1 AND (session_id = ? OR session_id IS NULL)`).get(rootId, since, sessionId) as {
        n: number
      }
    ).n
  }

  /** Each resume of a root's tree since `since`, oldest first: what a move to another host carries. */
  listLimitResumes(rootId: string, since: number): number[] {
    return (this.stmt(`SELECT DISTINCT at FROM limit_resumes WHERE root_id = ? AND at >= ? ORDER BY at`).all(rootId, since) as { at: number }[]).map((r) => r.at)
  }

  clearLimitResumes(rootId: string): void {
    this.stmt(`DELETE FROM limit_resumes WHERE root_id = ?`).run(rootId)
  }

  /** What his Pause wrote on a paused row: whether it cut a live turn, and the status it found. Null for a row with no
   *  record (one paused before records were kept reads as cut, as it always did). */
  pauseRecord(sessionId: string): { cut: boolean; was: SessionStatus | null } | null {
    const row = this.stmt(`SELECT cut, was FROM pause_records WHERE session_id = ?`).get(sessionId) as { cut: number; was: string | null } | undefined
    return row ? { cut: row.cut === 1, was: (row.was as SessionStatus | null) ?? null } : null
  }

  /** Writes a row's pause record; null drops it. */
  putPauseRecord(sessionId: string, record: { cut: boolean; was: SessionStatus } | null): void {
    if (record === null) this.stmt(`DELETE FROM pause_records WHERE session_id = ?`).run(sessionId)
    else this.stmt(`INSERT OR REPLACE INTO pause_records (session_id, cut, was) VALUES (?, ?, ?)`).run(sessionId, record.cut ? 1 : 0, record.was)
  }

  /** The Fable fallback's record of a thread (shared/fableReturn.ts), or null when it has none. */
  fableFall(sessionId: string): FableFall | null {
    const row = this.stmt(`SELECT model, fell_at, resets_at, again, returned_at FROM fable_falls WHERE session_id = ?`).get(sessionId) as
      | { model: string; fell_at: number; resets_at: number | null; again: number; returned_at: number | null }
      | undefined
    return row ? { model: row.model, fellAt: row.fell_at, resetsAt: row.resets_at, again: row.again === 1, returnedAt: row.returned_at } : null
  }

  /** When the thread's newest notice row with these words was written, at or after `since`; null with none. Reads the
   *  hot table alone: a row moved to the cold file is older than any `since` asked. */
  noticeAt(sessionId: string, words: string, since: number): number | null {
    const like = `%"message":"${words.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    const row = this.stmt(`SELECT ts FROM events WHERE session_id = ? AND ts >= ? AND payload LIKE ? ESCAPE '\\' AND payload LIKE '%"type":"notice"%' ORDER BY seq DESC LIMIT 1`).get(sessionId, since, like) as
      | { ts: number }
      | undefined
    return row?.ts ?? null
  }

  /** Writes a thread's fall record; null drops it. */
  putFableFall(sessionId: string, fall: FableFall | null): void {
    if (fall === null) this.stmt(`DELETE FROM fable_falls WHERE session_id = ?`).run(sessionId)
    else
      this.stmt(`INSERT OR REPLACE INTO fable_falls (session_id, model, fell_at, resets_at, again, returned_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
        sessionId,
        fall.model,
        fall.fellAt,
        fall.resetsAt,
        fall.again ? 1 : 0,
        fall.returnedAt
      )
  }

  /** The start the scheduler owes a queued thread, or null when it owes none. */
  owedStart(sessionId: string): OwedStart | null {
    const row = this.stmt(`SELECT kind, input, state FROM owed_starts WHERE session_id = ?`).get(sessionId) as { kind: string; input: string; state: string } | undefined
    if (!row) return null
    return { kind: row.kind as OwedStart['kind'], input: JSON.parse(row.input) as OwedStart['input'], state: row.state as OwedStartState }
  }

  /** Writes the owed start; null drops it. */
  putOwedStart(sessionId: string, owed: OwedStart | null): void {
    if (owed === null) this.stmt(`DELETE FROM owed_starts WHERE session_id = ?`).run(sessionId)
    else this.stmt(`INSERT OR REPLACE INTO owed_starts (session_id, kind, input, state) VALUES (?, ?, ?, ?)`).run(sessionId, owed.kind, JSON.stringify(owed.input), owed.state)
  }

  setOwedState(sessionId: string, state: OwedStartState): void {
    this.stmt(`UPDATE owed_starts SET state = ? WHERE session_id = ?`).run(state, sessionId)
  }

  listOwedStarts(): { sessionId: string; state: OwedStartState }[] {
    return (this.stmt(`SELECT session_id, state FROM owed_starts`).all() as { session_id: string; state: string }[]).map((r) => ({ sessionId: r.session_id, state: r.state as OwedStartState }))
  }

  /** The first message's preamble is owed to this thread's next real turn: his Stop dropped its first brief before it went. */
  owesFirst(sessionId: string): boolean {
    return (this.stmt(`SELECT owes_first FROM sessions WHERE id = ?`).get(sessionId) as { owes_first: number } | undefined)?.owes_first === 1
  }

  setOwesFirst(sessionId: string, on: boolean): void {
    this.stmt(`UPDATE sessions SET owes_first = ? WHERE id = ?`).run(on ? 1 : 0, sessionId)
  }

  /** The thread's queue as saved (`saved_queues`), or null when nothing waits. */
  savedQueue(sessionId: string): unknown[] | null {
    const row = this.stmt(`SELECT items FROM saved_queues WHERE session_id = ?`).get(sessionId) as { items: string } | undefined
    return row ? (JSON.parse(row.items) as unknown[]) : null
  }

  /** Saves the thread's queue; null or empty drops it. */
  putSavedQueue(sessionId: string, items: readonly unknown[] | null): void {
    if (!items?.length) this.stmt(`DELETE FROM saved_queues WHERE session_id = ?`).run(sessionId)
    else this.stmt(`INSERT OR REPLACE INTO saved_queues (session_id, items) VALUES (?, ?)`).run(sessionId, JSON.stringify(items))
  }

  listSavedQueues(): { sessionId: string; items: unknown[] }[] {
    return (this.stmt(`SELECT session_id, items FROM saved_queues`).all() as { session_id: string; items: string }[]).map((r) => ({ sessionId: r.session_id, items: JSON.parse(r.items) as unknown[] }))
  }

  /** He wrote to these threads at `at` (limitResume.ts `heard`); rows older than `keepSince` go on the way. */
  putLimitHeard(sessionIds: readonly string[], at: number, keepSince = -Infinity): void {
    this.stmt(`DELETE FROM limit_heard WHERE at < ?`).run(keepSince)
    const put = this.stmt(`INSERT OR REPLACE INTO limit_heard (session_id, at) VALUES (?, ?)`)
    for (const id of sessionIds) put.run(id, at)
  }

  /** When he last wrote to the thread or a thread above it; 0 for never. */
  limitHeardAt(sessionId: string): number {
    return (this.stmt(`SELECT at FROM limit_heard WHERE session_id = ?`).get(sessionId) as { at: number } | undefined)?.at ?? 0
  }

  /** Every session, or only the archived / unarchived ones. */
  listSessions(opts: { archived?: boolean } = {}): SessionMeta[] {
    const where = `WHERE ${VISIBLE}` + (opts.archived === undefined ? '' : ` AND archived = ${opts.archived ? 1 : 0}`)
    const rows = this
      .stmt(`SELECT * FROM sessions ${where} ORDER BY created_at DESC`)
      .all() as unknown as SessionRowRaw[]
    return rows.map(this.withRepos)
  }

  /** The threads in one of these statuses, by id and status alone: what boot asks before the registry reads every row. */
  sessionsIn(statuses: readonly SessionMeta['status'][]): Pick<SessionMeta, 'id' | 'status'>[] {
    return this
      .stmt(`SELECT id, status FROM sessions WHERE ${VISIBLE} AND status IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(statuses)) as unknown as Pick<SessionMeta, 'id' | 'status'>[]
  }

  /** The newest time each session's status rows may not go back to: its newest status row's appended by this
   *  process, and before the first, the newest time among the rows it has stored (read once). */
  private readonly lastStatusTs = new Map<string, number>()
  /** A time no new status may be at or before, whatever the clock says (`setStatusFloor`). */
  private statusFloor = 0
  /** The sessions whose stored status rows this process has looked over (`settleStatusTimes`). */
  private readonly statusSettled = new Set<string>()
  /** Each status facts fill on its way, per thread: the rows flushed while the worker reads, and whether every one of
   *  those flushes kept their facts (`markFills`). A fill whose mark joins the last row it read covers them too. */
  private readonly fills = new Map<string, Set<{ from: number; seq: number; kept: boolean }>>()

  /**
   * A post is named by its time, to the timeline, the board's head and the mark of what he has seen of a master, so
   * no two status rows of one session may share one. New rows never do (`appendEvent`). Rows stored before that rule
   * could: here, once per session a process, the session's status rows that share a time are given times of their own
   * in the store itself, in the order they were written (each a millisecond after the one before it, and after any
   * status that already holds that time), so every reader and the next append see the same distinct times. The look
   * for shared times reads the rows' times alone; a session with none, which is every session in practice, pays
   * nothing more.
   */
  settleStatusTimes(sessionId: string): void {
    if (this.statusSettled.has(sessionId)) return
    this.statusSettled.add(sessionId)
    this.flushEvents()
    const table = this.eventsTable(sessionId)
    if (!this.stmt(sharedStatusTimesSql(table)).get(sessionId, sessionId)) return
    this.repairStatusTimes(sessionId)
  }

  /** Give a session's status rows that share a time times of their own (`settleStatusTimes`), once a look found some. */
  private repairStatusTimes(sessionId: string): void {
    const table = this.eventsTable(sessionId)
    const isStatus = `json_extract(payload, '$.type') = 'status-update'`
    const rows = this.stmt(`SELECT seq, ts FROM ${table} WHERE session_id = ? AND ${isStatus} ORDER BY ts, seq`).all(sessionId) as unknown as { seq: number; ts: number }[]
    const move = this.stmt(`UPDATE ${table} SET ts = ? WHERE session_id = ? AND seq = ?`)
    let last = -Infinity
    for (const row of rows) {
      const ts = Math.max(row.ts, last + 1)
      if (ts !== row.ts) move.run(ts, sessionId, row.seq)
      last = ts
    }
    // The newest post's kept time follows its row (status_facts): the board's head names it by the same time.
    const newest = rows.at(-1)
    if (newest && last !== newest.ts) this.stmt(`UPDATE status_facts SET post_at = ? WHERE session_id = ? AND post_at = ?`).run(last, sessionId, newest.ts)
  }

  /** Merge one thread's status facts: each fact is kept only when newer than the stored one; `whole` only rises. */
  /** `from`..`seq`: the rows these facts were read from. The cover (`facts_seq`) moves only across rows that join it, so
   *  a row they never saw before `from` (an older app's, a flush whose facts failed) keeps them not whole until a fill. */
  private mergeStatusFacts(sessionId: string, facts: { post?: StatusFacts['post']; state?: StatusFacts['state']; whole: boolean; seq: number; from: number }): void {
    const post = facts.post ?? null
    const state = facts.state ?? null
    this.stmt(`INSERT INTO status_facts (session_id, post_line, post_at, post_summary, state, state_at, whole, facts_seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        post_summary = CASE WHEN excluded.post_at IS NOT NULL AND (post_at IS NULL OR excluded.post_at >= post_at) THEN excluded.post_summary ELSE post_summary END,
        post_line = CASE WHEN excluded.post_at IS NOT NULL AND (post_at IS NULL OR excluded.post_at >= post_at) THEN excluded.post_line ELSE post_line END,
        post_at = CASE WHEN excluded.post_at IS NOT NULL AND (post_at IS NULL OR excluded.post_at >= post_at) THEN excluded.post_at ELSE post_at END,
        state = CASE WHEN excluded.state_at IS NOT NULL AND (state_at IS NULL OR excluded.state_at >= state_at) THEN excluded.state ELSE state END,
        state_at = CASE WHEN excluded.state_at IS NOT NULL AND (state_at IS NULL OR excluded.state_at >= state_at) THEN excluded.state_at ELSE state_at END,
        whole = MAX(whole, excluded.whole),
        facts_seq = CASE WHEN ? <= facts_seq + 1 THEN MAX(facts_seq, excluded.facts_seq) ELSE facts_seq END`)
      .run(sessionId, post?.line ?? null, post?.at ?? null, post?.summary ? 1 : 0, state?.status ?? null, state?.at ?? null, facts.whole ? 1 : 0, facts.seq, facts.from)
  }

  /** The status facts of the rows landing in one flush (flushEvents' transaction): only `status-update` and a
   *  thread's own `status` rows are parsed; a flush holding a log's first row makes its facts whole, and every flush
   *  moves the last row they cover (`facts_seq`). In a savepoint of its own: a fault here is logged and undone, and
   *  costs his rows nothing; the facts it missed are not whole (their `facts_seq` lags), and the next fill repairs them. */
  private keepStatusFacts(rows: readonly { sessionId: string; seq: number; ts: number; payload: string; type: string }[]): void {
    this.db.exec('SAVEPOINT status_facts')
    try {
      const kept = new Map<string, { post?: StatusFacts['post']; state?: StatusFacts['state']; whole: boolean; seq: number; from: number; facts: boolean }>()
      for (const row of rows) {
        const facts = kept.get(row.sessionId) ?? { whole: false, seq: 0, from: Infinity, facts: false }
        facts.seq = Math.max(facts.seq, row.seq)
        facts.from = Math.min(facts.from, row.seq)
        if (row.seq === 1) facts.whole = facts.facts = true
        if (row.type === 'status-update' || row.type === 'status') {
          const fact = statusFactOf(row)
          if (fact?.post) facts.post = fact.post
          if (fact?.state) facts.state = fact.state
          facts.facts = true
        }
        kept.set(row.sessionId, facts)
      }
      // Only across rows that join what they cover: a gap stays a gap until a fill reads it.
      const cover = this.stmt(`UPDATE status_facts SET facts_seq = MAX(facts_seq, ?) WHERE session_id = ? AND ? <= facts_seq + 1`)
      for (const [sessionId, facts] of kept) {
        if (facts.facts) this.mergeStatusFacts(sessionId, facts)
        // Rows that move no fact: the facts still cover them.
        else cover.run(facts.seq, sessionId, facts.from)
      }
      this.db.exec('RELEASE status_facts')
      this.markFills(rows, true)
    } catch (error) {
      this.db.exec('ROLLBACK TO status_facts')
      this.db.exec('RELEASE status_facts')
      this.markFills(rows, false)
      console.error('[db] status facts not kept for this flush; they are filled again from the rows:', error)
    }
  }

  /** Rows of a flush noted on each fill of their thread on its way: `kept` false when their facts were not kept (the
   *  facts' savepoint failed, or the flush itself rolled back), so the fill's cover stops at the rows it read. */
  private markFills(rows: readonly { sessionId: string; seq: number }[], kept: boolean): void {
    if (this.fills.size === 0) return
    for (const row of rows) {
      for (const mark of this.fills.get(row.sessionId) ?? []) {
        mark.from = Math.min(mark.from, row.seq)
        mark.seq = Math.max(mark.seq, row.seq)
        if (!kept) mark.kept = false
      }
    }
  }

  /** A thread's newest posted status and newest state as kept (`status_facts`); null when nothing is kept yet.
   *  One indexed row: the stale-status watch's read (boardDigest.ts tellStale). */
  statusFacts(sessionId: string): StatusFacts | null {
    const row = this.stmt(`SELECT post_line, post_at, post_summary, state, state_at, whole, facts_seq FROM status_facts WHERE session_id = ?`).get(sessionId) as
      | { post_line: string | null; post_at: number | null; post_summary: number; state: string | null; state_at: number | null; whole: number; facts_seq: number }
      | undefined
    // Rows still pending are covered at their flush, and their facts are laid over the kept ones as that flush will
    // merge them: a post or state written this tick is read at once, with its summary mark and its time.
    let pending = 0
    let first = false
    let post: StatusFacts['post'] = row?.post_at == null ? null : { line: row.post_line ?? '', at: row.post_at, ...(row.post_summary ? { summary: true as const } : {}) }
    let state: StatusFacts['state'] = row?.state_at == null || row.state === null ? null : { status: row.state, at: row.state_at }
    for (const r of this.pendingEvents) {
      if (r.sessionId !== sessionId) continue
      pending++
      if (r.seq === 1) first = true
      if (r.type !== 'status-update' && r.type !== 'status') continue
      const fact = statusFactOf(r)
      if (fact?.post && (!post || fact.post.at >= post.at)) post = fact.post
      if (fact?.state && (!state || fact.state.at >= state.at)) state = fact.state
    }
    // Nothing kept and the log's first row not pending: older than the facts, so not known until filled.
    if (!row && !first) return null
    // Whole only while they cover every row stored: a write they never saw (an older app's, a flush whose facts failed)
    // leaves them behind its log until they are filled again.
    const whole = row ? row.whole === 1 && row.facts_seq >= this.lastSeq(sessionId) - pending : true
    return { post, state, whole }
  }

  /**
   * Fill a thread's status facts from its stored rows, on the reader worker alone: answers false, writing nothing,
   * while the worker is down or the thread's rows move between files, so the caller asks again later and never
   * keeps "none" it did not read. Nothing here runs on the writer but the one small merge.
   */
  async backfillStatusFacts(sessionId: string, opts: { repair?: boolean } = {}): Promise<boolean> {
    if (this.statusFacts(sessionId)?.whole) return true
    const reader = this.reader
    if (!reader?.available) return false
    // Marked before the worker reads: every flush from here on lands in it (`markFills`).
    const mark = { from: Infinity, seq: 0, kept: true }
    const marks = this.fills.get(sessionId) ?? new Set()
    marks.add(mark)
    this.fills.set(sessionId, marks)
    try {
      return await this.fillStatusFacts(sessionId, reader, mark, opts)
    } finally {
      marks.delete(mark)
      if (marks.size === 0 && this.fills.get(sessionId) === marks) this.fills.delete(sessionId)
    }
  }

  private async fillStatusFacts(sessionId: string, reader: EventReader, mark: { from: number; seq: number; kept: boolean }, opts: { repair?: boolean }): Promise<boolean> {
    const table = this.eventsTable(sessionId)
    const newest = (where: string): string => `SELECT ts, payload FROM ${table} WHERE session_id = ? AND ${where} ORDER BY seq DESC LIMIT 1`
    type Raw = { ts: number; payload: string }
    const as = { read: 'status-facts' } as const
    let post: Raw[]
    let state: Raw[]
    let last: { seq: number | null }[]
    let shared = false
    try {
      ;[post, state, last] = await Promise.all([
        reader.query<Raw>(newest(`json_extract(payload, '$.type') = 'status-update'`), [sessionId], as),
        reader.query<Raw>(newest(`json_extract(payload, '$.type') = 'status' AND json_extract(payload, '$.parentCallId') IS NULL`), [sessionId], as),
        reader.query<{ seq: number | null }>(`SELECT MAX(seq) AS seq FROM ${table} WHERE session_id = ?`, [sessionId], as)
      ])
      // Statuses stored with one time, from before the host kept them apart (`settleStatusTimes`): looked for here,
      // on the worker, so a thread with none (every one in practice) costs the writer nothing.
      shared = !!opts.repair && !this.statusSettled.has(sessionId) && (await reader.query(sharedStatusTimesSql(table), [sessionId, sessionId], as)).length > 0
    } catch {
      return false
    }
    // A move between the files landed while the worker read: asked again at a later tick.
    if (this.moving === sessionId || (this.coldIds.has(sessionId) ? 'cold.events' : 'events') !== table) return false
    const postEvent = post[0] ? (JSON.parse(post[0].payload) as AgentEvent) : null
    const stateEvent = state[0] ? (JSON.parse(state[0].payload) as AgentEvent) : null
    // The rows the worker read, and the rows flushed while it read when they join them and kept their facts: those
    // flushes could not move the cover themselves while it lagged, and the facts they merged are newer than any read
    // here (G R5-O1).
    const read = last[0]?.seq ?? 0
    const seq = mark.kept && mark.seq > read && mark.from <= read + 1 ? mark.seq : read
    this.mergeStatusFacts(sessionId, {
      post: postEvent?.type === 'status-update' ? { line: postEvent.line, at: post[0]!.ts, ...(postEvent.summary ? { summary: true as const } : {}) } : null,
      state: stateEvent?.type === 'status' ? { status: stateEvent.status, at: state[0]!.ts } : null,
      whole: true,
      seq,
      // The worker read the log from its start.
      from: 1
    })
    // Their times given apart once, in the store, so the head and the timeline name the newest post by one time (the
    // repair moves the kept post's time with its row). Only on `repair` (the board's and the menu's read): a timer's fill
    // merges facts alone and leaves the writer be (G R4-O2); the timeline's own read settles them too.
    if (opts.repair && shared && !this.statusSettled.has(sessionId)) {
      this.statusSettled.add(sessionId)
      this.flushEvents()
      this.repairStatusTimes(sessionId)
    }
    return true
  }

  /**
   * Every master that was here when the host first kept a mark of what he has seen starts seen up to that moment
   * (batchTimeline.ts `FEED_SEEN_FLOOR`). A status posted after it must be later than it, or it would be born seen:
   * the floor holds when the clock is set back below it.
   */
  setStatusFloor(at: number): void {
    if (at > this.statusFloor) this.statusFloor = at
  }

  /**
   * The time a session's posted statuses have reached: no status of its is newer, and its next one is given a
   * later time whatever the clock says (a restart, or a clock set back, never hands out a time already used).
   */
  statusClock(sessionId: string): number {
    let at = this.lastStatusTs.get(sessionId)
    if (at === undefined) {
      this.settleStatusTimes(sessionId)
      // Every stored row's time, the status rows' among them: read from the rows' own cells, no payload.
      at = (this.stmt(`SELECT MAX(ts) AS ts FROM ${this.eventsTable(sessionId)} WHERE session_id = ?`).get(sessionId) as { ts: number | null } | undefined)?.ts ?? 0
      for (const row of this.pendingEvents) if (row.sessionId === sessionId && row.ts > at) at = row.ts
      this.lastStatusTs.set(sessionId, at)
    }
    return Math.max(at, this.statusFloor)
  }

  /** Append to the log: the row gets its seq and ts now (subscribers are
   *  pushed the returned row at once) and lands with the tick's other rows
   *  in flushEvents(). */
  appendEvent(sessionId: string, event: AgentEvent): EventRow {
    let ts = Date.now()
    // A thread's posted statuses never share a time: the timeline, the board's head and what he has seen of a
    // master's account name a post by when it was said (two posted in one millisecond are a millisecond apart).
    if (event.type === 'status-update') {
      ts = Math.max(ts, this.statusClock(sessionId) + 1)
      this.lastStatusTs.set(sessionId, ts)
    }
    const seq = this.nextSeq.get(sessionId) ?? this.maxSeq(sessionId) + 1
    this.nextSeq.set(sessionId, seq + 1)
    // A row for a cold session lands in the cold file, where its log is.
    const table = this.eventsTable(sessionId)
    const serializeAt = performance.now()
    const payload = JSON.stringify(event)
    this.pendingSerializeMs += performance.now() - serializeAt
    this.pendingEvents.push({ sessionId, seq, ts, payload, text: turnText(event), type: event.type, table })
    if (!this.flushScheduled) {
      // A streamed piece waits a moment for the pieces behind it: a hundred a second, each in a transaction of its
      // own, were 60,000 commits an hour of under two rows each. Every other row lands on the next tick as before,
      // and takes the waiting pieces with it.
      if (isPiece(event) && this.pendingEvents.length < PIECE_FLUSH_ROWS) {
        this.pieceTimer ??= setTimeout(() => this.flushEvents(), PIECE_FLUSH_MS)
      } else {
        this.flushScheduled = true
        setImmediate(() => this.flushEvents())
      }
    }
    const row: EventRow = { sessionId, seq, ts, event }
    seedRowJson(row, payload)
    return row
  }

  private maxSeq(sessionId: string): number {
    const r = this
      .stmt(`SELECT COALESCE(MAX(seq), 0) AS max FROM ${this.eventsTable(sessionId)} WHERE session_id = ?`)
      .get(sessionId) as { max: number }
    return r.max
  }

  /** Land the rows appended since the last flush in one transaction. */
  /** `within`: a write that commits with these rows, in their transaction (a kept far start's owed record with its
   *  first row: both on disk or neither). Answers whether they committed (nothing pending is committed); a caller with
   *  a companion write reads it, the others need not. */
  flushEvents(within?: () => void): boolean {
    this.flushScheduled = false
    if (this.pieceTimer !== undefined) {
      clearTimeout(this.pieceTimer)
      this.pieceTimer = undefined
    }
    if (this.pendingEvents.length === 0) {
      try {
        within?.()
        return true
      } catch (error) {
        console.error('[db] a write with the event flush failed:', error)
        return false
      }
    }
    const rows = this.pendingEvents
    const serializeMs = this.pendingSerializeMs
    this.pendingEvents = []
    this.pendingSerializeMs = 0
    try {
      this.db.exec('BEGIN')
    } catch (error) {
      // Closed under us: the owner flushed before close(), these are strays.
      if ((error as NodeJS.ErrnoException).code === 'ERR_INVALID_STATE') return false
      throw error
    }
    const writeAt = performance.now()
    let commitAt: number | undefined
    let committed = false
    let end: number
    try {
      for (const row of rows) {
        const insert = this.stmtFor(`INSERT INTO ${row.table} (session_id, seq, ts, payload) VALUES (?, ?, ?, ?)`, [row.payload])
        try {
          insert.run(row.sessionId, row.seq, row.ts, row.payload)
        } catch (error) {
          if (!/constraint/i.test(String((error as Error).message))) throw error
          // Something else wrote this session's log: re-seed from disk once.
          const seq = this.maxSeq(row.sessionId) + 1
          insert.run(row.sessionId, seq, row.ts, row.payload)
          this.nextSeq.set(row.sessionId, seq + 1)
          row.seq = seq
        }
        // A newer turn's own row: the pending move to Opus 5.6 it takes over goes in the same write.
      }
      const flags = new Map<string, { user: number; completed: number; stopped: number; last: number; prev: number; whole: boolean }>()
      for (const row of rows) {
        const type = row.type
        // A batch that holds a log's first row knows every user row the log has.
        if (row.seq === 1) {
          const begun = flags.get(row.sessionId) ?? { user: -1, completed: -1, stopped: -1, last: 0, prev: 0, whole: true }
          begun.whole = true
          flags.set(row.sessionId, begun)
        }
        // The stop mark (lastTurnStopped): an error row stamped stopped sets
        // it, a user row or a completed turn clears it; -1 leaves it.
        const stopped =
          type === 'user-text' || type === 'turn-complete' ? 0 : type === 'error' && isStoppedPayload(row.payload) ? 1 : -1
        if (type !== 'user-text' && type !== 'turn-complete' && stopped < 0) continue
        const flag = flags.get(row.sessionId) ?? { user: -1, completed: -1, stopped: -1, last: 0, prev: 0, whole: false }
        if (type === 'user-text') {
          flag.user = 1
          flag.prev = flag.last
          flag.last = row.seq
        }
        else if (type === 'turn-complete') flag.completed = 1
        if (stopped >= 0) flag.stopped = stopped
        flags.set(row.sessionId, flag)
      }
      for (const [id, flag] of flags) {
        // The last two user rows. A batch that saw the log begin knows them outright (0: none). Otherwise: with no
        // user row in the batch the fold row keeps what it has; with one, its own last becomes the one before;
        // with two or more, both are this batch's. A new fold row for a log not seen from its start says -1.
        const known = flag.whole ? 0 : -1
        this.stmt(`INSERT INTO session_folds (session_id, folded_seq, fold_version, has_user_text, has_completed_turn, last_turn_stopped, last_user_seq, prev_user_seq)
          VALUES (?, 0, 0, ?, ?, MAX(?, 0), ?, ?) ON CONFLICT(session_id) DO UPDATE SET
          has_user_text = MAX(has_user_text, excluded.has_user_text),
          has_completed_turn = MAX(has_completed_turn, excluded.has_completed_turn),
          last_turn_stopped = CASE WHEN ? >= 0 THEN ? ELSE last_turn_stopped END,
          prev_user_seq = CASE WHEN ? THEN excluded.prev_user_seq WHEN excluded.prev_user_seq > 0 THEN excluded.prev_user_seq
            WHEN excluded.last_user_seq > 0 THEN last_user_seq ELSE prev_user_seq END,
          last_user_seq = CASE WHEN ? OR excluded.last_user_seq > 0 THEN excluded.last_user_seq ELSE last_user_seq END`)
          .run(
            id, flag.user, flag.completed, flag.stopped,
            flag.last > 0 ? flag.last : known, flag.prev > 0 ? flag.prev : known,
            flag.stopped, flag.stopped,
            flag.whole ? 1 : 0, flag.whole ? 1 : 0
          )
      }
      this.keepStatusFacts(rows)
      this.turnIndex.insertLanded(rows)
      within?.()
      commitAt = performance.now()
      this.db.exec('COMMIT')
      end = performance.now()
      committed = true
    } catch (error) {
      end = performance.now()
      this.db.exec('ROLLBACK')
      for (const row of rows) this.nextSeq.delete(row.sessionId)
      // Dropped rows: no fill on its way may cover past them.
      this.markFills(rows, false)
      console.error('[db] event flush failed, rows dropped:', rows.length, error)
    }
    const writeMs = (commitAt ?? end) - writeAt
    const commitMs = commitAt === undefined ? undefined : end - commitAt
    recordSlowFlush(end - writeAt, serializeMs, writeMs, commitMs)
    if (committed && commitMs !== undefined) recordFlush(rows.length, serializeMs, writeMs, commitMs)
    return committed
  }

  // ── workspaces & projects ──────────────────────────────────────────

  insertWorkspace(w: WorkspaceMeta): void {
    this
      .stmt(
        `INSERT INTO workspaces (id, name, path, git, created_at, github_repo, github_repo_checked_at, link_id, kind, sector, home) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(w.id, w.name, w.path, w.git ? 1 : 0, w.createdAt, w.githubRepo ?? null, w.githubRepoCheckedAt ?? null, w.linkId ?? null, w.kind === 'work' ? 'work' : 'code', w.sector ?? null, w.kind === 'work' ? w.home ?? null : null)
  }

  /** The LifeOS sector a workspace links to (Work, docs/agents/work.md); null unlinks it. */
  setWorkspaceSector(id: string, sector: string | null): void {
    this.stmt(`UPDATE workspaces SET sector = ? WHERE id = ?`).run(sector, id)
  }

  /** A workspace's stored Work settings as JSON (`workspaces.work_settings`); null: none stored, or no such workspace. */
  getWorkspaceWorkSettings(id: string): string | null {
    const row = this.stmt(`SELECT work_settings FROM workspaces WHERE id = ?`).get(id) as { work_settings: string | null } | undefined
    return row?.work_settings ?? null
  }

  /** Answers whether the workspace exists. */
  setWorkspaceWorkSettings(id: string, json: string | null): boolean {
    return Number(this.stmt(`UPDATE workspaces SET work_settings = ? WHERE id = ?`).run(json, id).changes) > 0
  }

  /** The id the workspace shares with its copies on other hosts (projectLinks.ts). */
  setWorkspaceLink(id: string, linkId: string | null): void {
    this.stmt(`UPDATE workspaces SET link_id = ? WHERE id = ?`).run(linkId, id)
  }

  listWorkspaces(): WorkspaceMeta[] {
    const rows = this
      .stmt(`SELECT * FROM workspaces ORDER BY created_at`)
      .all() as unknown as {
      id: string
      name: string
      path: string
      git: number
      account_pins: string | null
      github_repo: string | null
      github_repo_checked_at: number | null
      preamble: string | null
      preamble_enabled: number
      design_system: string | null
      link_id: string | null
      kind: string | null
      sector: string | null
      home: string | null
      created_at: number
    }[]
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      path: r.path,
      git: !!r.git,
      accountPins: parseAccountPins(r.account_pins),
      githubRepo: r.github_repo,
      githubRepoCheckedAt: r.github_repo_checked_at,
      preamble: r.preamble,
      preambleEnabled: r.preamble_enabled !== 0,
      // Rides only a row that has one, so a workspace with none reads as it did.
      ...withDesignSystem(r.design_system),
      linkId: r.link_id,
      // Work's fields ride only a row that has them, so a code workspace reads as it did.
      ...(r.kind === 'work' ? { kind: 'work' as const } : {}),
      ...(r.sector ? { sector: r.sector } : {}),
      ...(r.kind === 'work' && r.home ? { home: r.home } : {}),
      createdAt: r.created_at
    }))
  }

  /** The workspace's default preamble: null text clears it; `enabled`
   *  keeps the text while it does not apply. */
  setWorkspacePreamble(id: string, preamble: string | null, enabled: boolean): void {
    this
      .stmt(`UPDATE workspaces SET preamble = ?, preamble_enabled = ? WHERE id = ?`)
      .run(preamble, enabled ? 1 : 0, id)
  }

  /** The workspace's design system; null clears it. */
  setWorkspaceDesignSystem(id: string, designSystem: DesignSystem | null): void {
    this.stmt(`UPDATE workspaces SET design_system = ? WHERE id = ?`).run(designSystem ? JSON.stringify(designSystem) : null, id)
  }

  /** Records the workspace's GitHub `owner/name` (null when it has none) and when it was read. */
  setWorkspaceGithubRepo(id: string, repo: string | null, checkedAt: number): void {
    this
      .stmt(`UPDATE workspaces SET github_repo = ?, github_repo_checked_at = ? WHERE id = ?`)
      .run(repo, checkedAt, id)
  }

  setWorkspaceAccounts(id: string, pins: AccountPins): void {
    this.stmt(`UPDATE workspaces SET account_pins = ? WHERE id = ?`).run(serializeAccountPins(pins), id)
  }

  /** Fold duplicate rows without the project deletion of deleteWorkspace.
   *  Include archived and hidden sessions, then refresh row observers only
   *  after the transaction commits. */
  mergeWorkspaceRows(keeperId: string, duplicateIds: readonly string[], linkId: string | null): boolean {
    const sessionIds: string[] = []
    let projectsMoved = false
    this.db.exec('BEGIN')
    try {
      if (linkId) this.setWorkspaceLink(keeperId, linkId)
      for (const id of duplicateIds) {
        // The keeper takes what it has not set from the duplicate, oldest first:
        // the preamble, account pins and design system on the row, and the settings keyed by its id.
        this.stmt(
          `UPDATE workspaces SET
             preamble = COALESCE(preamble, (SELECT preamble FROM workspaces WHERE id = ?1)),
             preamble_enabled = CASE WHEN preamble IS NULL THEN (SELECT preamble_enabled FROM workspaces WHERE id = ?1) ELSE preamble_enabled END,
             account_pins = COALESCE(account_pins, (SELECT account_pins FROM workspaces WHERE id = ?1)),
             design_system = COALESCE(design_system, (SELECT design_system FROM workspaces WHERE id = ?1))
           WHERE id = ?2`
        ).run(id, keeperId)
        for (const prefix of WORKSPACE_SETTING_PREFIXES) {
          const value = this.getSetting(`${prefix}:${id}`)
          if (value !== null && this.getSetting(`${prefix}:${keeperId}`) === null) {
            this.setSetting(`${prefix}:${keeperId}`, value)
            // A value moves with its marker (orchestration rules' `:explicit`, sessions.ts).
            this.setSetting(`${prefix}:${keeperId}:explicit`, this.getSetting(`${prefix}:${id}:explicit`))
          }
          this.setSetting(`${prefix}:${id}`, null)
          this.setSetting(`${prefix}:${id}:explicit`, null)
        }
        const rows = this.stmt('SELECT id FROM sessions WHERE workspace_id = ?').all(id) as unknown as { id: string }[]
        sessionIds.push(...rows.map((row) => row.id))
        const moved = this.stmt('UPDATE projects SET workspace_id = ? WHERE workspace_id = ?').run(keeperId, id)
        projectsMoved ||= Number(moved.changes) > 0
        this.stmt('UPDATE sessions SET workspace_id = ? WHERE workspace_id = ?').run(keeperId, id)
        this.stmt('DELETE FROM workspaces WHERE id = ?').run(id)
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    for (const id of sessionIds) this.rowWritten(id)
    return projectsMoved
  }

  deleteWorkspace(id: string): string[] {
    const projectIds = (
      this.stmt(`SELECT id FROM projects WHERE workspace_id = ?`).all(id) as unknown as {
        id: string
      }[]
    ).map((p) => p.id)
    this.stmt(`DELETE FROM projects WHERE workspace_id = ?`).run(id)
    this.stmt(`DELETE FROM workspaces WHERE id = ?`).run(id)
    return projectIds
  }

  insertProject(p: ProjectMeta): void {
    this
      .stmt(
        `INSERT INTO projects (id, workspace_id, name, mode, branch, cwd, created_at, link_id, lifeos_project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(p.id, p.workspaceId, p.name, p.mode, p.branch, p.cwd, p.createdAt, p.linkId ?? null, p.lifeosProjectId ?? null)
  }

  /** The LifeOS project a project mirrors (Work, docs/agents/work.md); null clears it. */
  setProjectLifeosId(id: string, lifeosProjectId: string | null): void {
    this.stmt(`UPDATE projects SET lifeos_project_id = ? WHERE id = ?`).run(lifeosProjectId, id)
  }

  /** The id the project shares with its copies on other hosts (projectLinks.ts). */
  setProjectLink(id: string, linkId: string): void {
    this.stmt(`UPDATE projects SET link_id = ?, link_note = NULL WHERE id = ?`).run(linkId, id)
  }

  /** Why the project has no copy on another host yet; null clears it. */
  setProjectLinkNote(id: string, note: string | null): void {
    this.stmt(`UPDATE projects SET link_note = ? WHERE id = ?`).run(note, id)
  }

  /** Stamps when a setting of the project last changed here. */
  touchProjectSettings(id: string, at: number = Date.now()): void {
    this.stmt(`UPDATE projects SET settings_updated_at = ? WHERE id = ?`).run(at, id)
  }

  listProjects(): ProjectMeta[] {
    return (this.stmt(`SELECT * FROM projects ORDER BY created_at`).all() as unknown as ProjectRow[]).map(projectOf)
  }

  getProject(id: string): ProjectMeta | null {
    const row = this.stmt(`SELECT * FROM projects WHERE id = ?`).get(id) as unknown as ProjectRow | undefined
    return row ? projectOf(row) : null
  }

  /** The project's own preamble: null text falls back to the workspace's
   *  default; `enabled: false` keeps the text while nothing is prepended. */
  setProjectPreamble(id: string, preamble: string | null, enabled: boolean): void {
    this
      .stmt(`UPDATE projects SET preamble = ?, preamble_enabled = ? WHERE id = ?`)
      .run(preamble, enabled ? 1 : 0, id)
  }

  /** Where the project's new threads start; null follows Thread defaults. */
  setProjectStartOn(id: string, startOn: StartOn | null): void {
    this.stmt(`UPDATE projects SET start_on = ? WHERE id = ?`).run(startOn, id)
  }

  setProjectAccounts(id: string, pins: AccountPins): void {
    this.stmt(`UPDATE projects SET account_pins = ? WHERE id = ?`).run(serializeAccountPins(pins), id)
  }

  deleteProject(id: string): void {
    this.stmt(`DELETE FROM projects WHERE id = ?`).run(id)
  }

  renameWorkspace(id: string, name: string): void {
    this.stmt(`UPDATE workspaces SET name = ? WHERE id = ?`).run(name, id)
  }

  renameProject(id: string, name: string): void {
    this.stmt(`UPDATE projects SET name = ? WHERE id = ?`).run(name, id)
  }

  setProjectBranch(id: string, branch: string): void {
    this.stmt(`UPDATE projects SET branch = ? WHERE id = ?`).run(branch, id)
  }

  setProjectArchived(id: string, archived: boolean): void {
    this.stmt(`UPDATE projects SET archived = ? WHERE id = ?`).run(archived ? 1 : 0, id)
  }

  sessionsOfProject(projectId: string): SessionMeta[] {
    const rows = this
      .stmt(`SELECT * FROM sessions WHERE project_id = ? AND sister_of IS NULL AND ${VISIBLE}`)
      .all(projectId) as unknown as SessionRowRaw[]
    return rows.map(this.withRepos)
  }

  /** `sessionsOfProject` without the subagents, which can be most of a project's rows, in the same row order: where two
   *  threads share an `updated_at`, that order decides which a reader's sort puts first. */
  rootsOfProject(projectId: string): SessionMeta[] {
    const rows = this
      .stmt(`SELECT * FROM sessions WHERE project_id = ? AND parent_id IS NULL AND sister_of IS NULL AND ${VISIBLE}`)
      .all(projectId) as unknown as SessionRowRaw[]
    return rows.map(this.withRepos)
  }

  /** One-off chats hung directly off a workspace (no project). */
  sessionsOfWorkspace(workspaceId: string): SessionMeta[] {
    const rows = this
      .stmt(`SELECT * FROM sessions WHERE workspace_id = ? AND sister_of IS NULL AND ${VISIBLE}`)
      .all(workspaceId) as unknown as SessionRowRaw[]
    return rows.map(this.withRepos)
  }

  // ── settings (key/value, e.g. orchestrator policy) ─────────────────

  // ── GitHub inbox snapshot ──────────────────────────────────────────

  listGithubInboxRepos(): GithubInboxRepo[] {
    const rows = this.stmt(`SELECT repo, fetched_at, error, items FROM github_inbox_repos ORDER BY repo`).all() as unknown as {
      repo: string
      fetched_at: number
      error: string | null
      items: string
    }[]
    return rows.map((r) => ({
      repo: r.repo,
      fetchedAt: r.fetched_at,
      error: r.error,
      items: JSON.parse(r.items) as GithubInboxRepo['items']
    }))
  }

  putGithubInboxRepo(row: GithubInboxRepo): void {
    const items = JSON.stringify(row.items)
    this
      .stmtFor(
        `INSERT INTO github_inbox_repos (repo, fetched_at, error, items) VALUES (?, ?, ?, ?)
         ON CONFLICT(repo) DO UPDATE SET fetched_at = excluded.fetched_at, error = excluded.error, items = excluded.items`,
        [items]
      )
      .run(row.repo, row.fetchedAt, row.error, items)
  }

  /** Drops every snapshot row whose repo is not in `keep`. */
  deleteGithubInboxRepos(keep: string[]): void {
    const rows = this.stmt(`SELECT repo FROM github_inbox_repos`).all() as unknown as { repo: string }[]
    const del = this.stmt(`DELETE FROM github_inbox_repos WHERE repo = ?`)
    for (const { repo } of rows) if (!keep.includes(repo)) del.run(repo)
  }

  /** Every setting whose key starts with `prefix`, keyed in full, in the order they were added. */
  settingsWithPrefix(prefix: string): Map<string, string> {
    return readSettingsWithPrefix((sql) => this.stmt(sql), prefix)
  }

  getSetting(key: string): string | null {
    const r = this.stmt(`SELECT value FROM settings WHERE key = ?`).get(key) as
      { value: string } | undefined
    return r?.value ?? null
  }

  /** Hears every write of one setting, whoever made it: a reader that keeps the value in memory drops it here. */
  onSettingSet(key: string, fn: () => void): () => void {
    const heard = this.settingListeners.get(key) ?? new Set<() => void>()
    this.settingListeners.set(key, heard)
    heard.add(fn)
    return () => void heard.delete(fn)
  }
  private readonly settingListeners = new Map<string, Set<() => void>>()

  setSetting(key: string, value: string | null): void {
    for (const fn of this.settingListeners.get(key) ?? []) fn()
    if (value === null) this.stmt(`DELETE FROM settings WHERE key = ?`).run(key)
    else
      this
        .stmtFor(
          `INSERT INTO settings (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          [value]
        )
        .run(key, value)
  }

  /** Has this session ever received a user message? (drives first-send preambles) */
  /** Case-insensitive substring search over every stored user and assistant
   *  text row, newest first, so the renderer finds threads it never opened.
   *  Deltas and in-harness subagent prose are skipped: the full block that
   *  follows a delta stream repeats its text, and nested output has no row
   *  of its own in the transcript. Capped at 200 hits, 200 notes and 200 rows
   *  where neither threads nor the archive are named. */
  /** Full-text walk of the log and of the threads' notes. Runs on the reader worker while it is up
   *  (the writer's loop stays free for 0.2–9 s per call on a 4 GB file),
   *  else on the writer; the same SQL either way. The SELECT cuts the
   *  snippet, so at most 201 short rows of each cross the thread boundary and no
   *  whole message is lowercased or sliced here. */
  async searchEvents(options: {
    query: string
    workspaceId?: string
    limit?: number
    /** Also walk the cold file (archived threads' logs). */
    archived?: boolean
    /** Only Work threads (`sessions.scope`): what Work search asks (work/search/host.ts). */
    scope?: 'work'
    /** One row a thread, its best: the cap then counts threads, so one long thread cannot fill it (Work search's threads). */
    perThread?: boolean
    /** Only these threads, rows and notes alike: a reach applied before the cap, so threads outside it cannot fill it. */
    sessionIds?: readonly string[]
    /** Rows with any of the phrase's strong words, the best first (turnIndex.ts `ftsAnyQuery`): asked when no row holds it whole. */
    anyWord?: boolean
  }): Promise<SessionSearchResult> {
    const needle = options.query.trim().toLowerCase()
    const limit = Math.min(options.limit ?? SEARCH_CAP, SEARCH_CAP)
    if (!needle) return { hits: [], truncated: false }
    this.flushEvents()
    const ws = options.workspaceId
    const work = options.scope === 'work'
    const only = options.sessionIds ? JSON.stringify(options.sessionIds) : null
    const tables: ('events' | 'cold.events')[] = options.archived ? ['events', 'cold.events'] : ['events']
    // The scan the search was before the index: every turn row of a table,
    // or only the rows of sessions the backfill has not reached yet. A row a
    // killed move left in both files is the hot file's hit alone.
    const scan = (table: string, pendingOnly: boolean): string =>
      `SELECT e.session_id AS sessionId, e.seq AS seq, e.ts AS ts,
              json_extract(e.payload, '$.type') AS type,
              substr(json_extract(e.payload, '$.text'),
                     max(1, instr(lower(json_extract(e.payload, '$.text')), ?) - 60), 180) AS snippet,
              0 AS rank
       FROM ${table} e JOIN sessions s ON s.id = e.session_id
       WHERE ${TURN_ROW_SQL} AND s.sister_of IS NULL
         AND instr(lower(json_extract(e.payload, '$.text')), ?) > 0
         ${table === 'cold.events' ? 'AND (s.cold = 1 OR NOT EXISTS (SELECT 1 FROM main.events h WHERE h.session_id = e.session_id AND h.seq = e.seq))' : ''}
         ${ws ? 'AND s.workspace_id = ?' : ''}
         ${work ? WORK_ROWS_SQL : ''}
         ${only ? THREADS_SQL('e.session_id') : ''}
         ${pendingOnly ? `AND e.session_id IN (SELECT p.id FROM sessions p LEFT JOIN turn_index ti ON ti.session_id = p.id AND ti.ready = 1 WHERE ti.session_id IS NULL)` : ''}`
    const parts: string[] = []
    const params: (string | number)[] = []
    const match = this.turnIndex.available ? (options.anyWord ? ftsAnyQuery : ftsQuery)(options.query) : ''
    if (match) {
      for (const table of tables) {
        parts.push(this.turnIndex.matchSql(table, !!ws, work, !!only))
        params.push(match)
        if (ws) params.push(ws)
        if (only) params.push(only)
      }
    }
    if (!match || this.turnIndex.hasPending()) {
      for (const table of tables) {
        parts.push(scan(table, !!match))
        params.push(needle, needle)
        if (ws) params.push(ws)
        if (only) params.push(only)
      }
    }
    // bm25 is negative, better first; a scanned row (rank 0) follows the
    // ranked ones, newest first within a rank.
    const found = parts.join('\n UNION ALL \n')
    const sql = options.perThread
      ? `SELECT sessionId, seq, ts, type, snippet, rank FROM (
           SELECT f.*, ROW_NUMBER() OVER (PARTITION BY f.sessionId ORDER BY f.rank, f.ts DESC, f.seq DESC) AS nth FROM (${found}) f
         ) WHERE nth = 1
         ORDER BY rank, ts DESC, seq DESC
         LIMIT ?`
      : `${found}
         ORDER BY rank, ts DESC, seq DESC
         LIMIT ?`
    params.push(limit + 1)
    type Row = { sessionId: string; seq: number; ts: number; type: string; snippet: string; rank: number }
    // The threads' working notes (threadNotes.ts) search beside the
    // transcript rows: one hit per thread, newest first, ahead of the rows
    // (what a thread chose to keep outranks what it said). A plain search
    // gives each a full `limit`, so a common word's notes never push the rows
    // out; one held to named threads or over the archive shares one cap.
    const plain = !options.sessionIds && !options.archived
    const [rows, noted] = await Promise.all([
      this.searchRows<Row>(sql, params),
      this.searchNotes({ query: needle, workspaceId: options.workspaceId, limit: plain ? limit + 1 : limit, ...(work ? { scope: 'work' as const } : {}), ...(options.sessionIds ? { sessionIds: options.sessionIds } : {}) })
    ])
    const notes: SessionSearchHit[] = noted.map((n) => ({
      sessionId: n.sessionId,
      seq: 0,
      role: 'assistant',
      snippet: n.snippet.replace(/\s+/g, ' ').trim(),
      ts: n.updatedAt,
      source: 'notes'
    }))
    const fromRows: SessionSearchHit[] = rows.map((row) => ({
      sessionId: row.sessionId,
      seq: row.seq,
      role: row.type === 'user-text' ? 'user' : 'assistant',
      snippet: (row.snippet ?? '').trim(),
      ts: row.ts,
      ...(row.rank ? { rank: row.rank } : {})
    }))
    if (plain) return { hits: [...notes.slice(0, limit), ...fromRows.slice(0, limit)], truncated: notes.length > limit || fromRows.length > limit }
    const all = [...notes, ...fromRows]
    return { hits: all.slice(0, limit), truncated: all.length > limit }
  }

  /** A search's rows, from the reader worker while one is up, else from the writer. */
  private async searchRows<T>(sql: string, params: (string | number)[]): Promise<T[]> {
    if (this.reader?.available) {
      try {
        return await this.reader.query<T>(sql, params, { read: 'search' })
      } catch {
        // The worker ended under this call: answer from the writer, as
        // every later call will.
      }
    }
    return this.stmt(sql).all(...params) as unknown as T[]
  }

  /** Has the thread finished at least one turn (a `turn-complete` row)? A
   *  thread between its first user row and its first turn has not. */
  hasCompletedTurn(sessionId: string): boolean {
    this.flushEvents()
    return this.eventFlags(sessionId).has_completed_turn === 1
  }

  hasUserText(sessionId: string): boolean {
    this.flushEvents()
    return this.eventFlags(sessionId).has_user_text === 1
  }

  /** Did the thread's last turn end on a person's Stop: an error row stamped
   *  `stopped`, with no user row or completed turn since? The batch reads it
   *  to say "was stopped" (`interrupted`) instead of "ended its turn without
   *  completing" (batch.ts blockOf). */
  lastTurnStopped(sessionId: string): boolean {
    this.flushEvents()
    const r = this.stmt(`SELECT last_turn_stopped FROM session_folds WHERE session_id = ?`).get(sessionId) as
      | { last_turn_stopped: number }
      | undefined
    return r?.last_turn_stopped === 1
  }

  /** A legacy or imported log fills both flags once, on its first read. */
  private eventFlags(sessionId: string): { has_user_text: number; has_completed_turn: number } {
    type Flags = { has_user_text: number; has_completed_turn: number }
    const saved = this.stmt(`SELECT has_user_text, has_completed_turn FROM session_folds WHERE session_id = ?`).get(sessionId) as Flags | undefined
    if (saved && saved.has_user_text >= 0 && saved.has_completed_turn >= 0) return saved
    const flags = this.stmt(`SELECT
      COALESCE(MAX(json_extract(payload, '$.type') = 'user-text'), 0) AS has_user_text,
      COALESCE(MAX(json_extract(payload, '$.type') = 'turn-complete'), 0) AS has_completed_turn
      FROM ${this.eventsTable(sessionId)} WHERE session_id = ?`).get(sessionId) as Flags
    this.stmt(`INSERT INTO session_folds (session_id, folded_seq, fold_version, has_user_text, has_completed_turn)
      VALUES (?, 0, 0, ?, ?) ON CONFLICT(session_id) DO UPDATE SET
      has_user_text = excluded.has_user_text, has_completed_turn = excluded.has_completed_turn`)
      .run(sessionId, flags.has_user_text, flags.has_completed_turn)
    return flags
  }

  /** The most recent user row, and whether it is the log's first user row.
   * One row crosses SQL, by its key: where it is comes from the fold row (`userSeqs`). */
  lastUserRow(sessionId: string): (EventRow & { first: boolean }) | null {
    this.flushEvents()
    const { last, prev } = this.userSeqs(sessionId, 'both')
    if (!last) return null
    const row = this.stmt(`SELECT seq, ts, payload FROM ${this.eventsTable(sessionId)} WHERE session_id = ? AND seq = ?`).get(sessionId, last) as
      { seq: number; ts: number; payload: string } | undefined
    return row ? { sessionId, seq: Number(row.seq), ts: Number(row.ts), event: JSON.parse(row.payload) as AgentEvent, first: prev === 0 } : null
  }

  /** The project preamble the session's first message carried, or null
   *  when it opened without one (projectPreamble.ts). */
  firstUserPreamble(sessionId: string): PreambleStamp | null {
    this.flushEvents()
    const rows = this
      .stmt(
        `SELECT payload FROM ${this.eventsTable(sessionId)} WHERE session_id = ? AND payload LIKE '%"user-text"%' ORDER BY seq LIMIT 5`
      )
      .all(sessionId) as unknown as { payload: string }[]
    for (const r of rows) {
      const e = JSON.parse(r.payload) as AgentEvent
      if (e.type === 'user-text') return e.preamble ?? null
    }
    return null
  }

  /** Whether the assistant has ever answered in this session — a thread
   *  with history worth replaying to a harness that cannot resume it. */
  hasAssistantText(sessionId: string): boolean {
    this.flushEvents()
    const r = this
      .stmt(
        `SELECT 1 AS x FROM ${this.eventsTable(sessionId)} WHERE session_id = ? AND payload LIKE '%"assistant-text"%' LIMIT 1`
      )
      .get(sessionId)
    return !!r
  }

  eventsAfter(sessionId: string, afterSeq: number): EventRow[] {
    return this.eventsRange(sessionId, afterSeq, -1)
  }

  /** One persisted row by seq, whole (`session.rowBody`); null when the
   *  session has no such row. */
  eventAt(sessionId: string, seq: number): EventRow | null {
    this.flushEvents()
    const r = this
      .stmt(`SELECT seq, ts, payload FROM ${this.eventsTable(sessionId)} WHERE session_id = ? AND seq = ?`)
      .get(sessionId, seq) as unknown as { seq: number; ts: number; payload: string } | undefined
    return r ? { sessionId, seq: r.seq, ts: r.ts, event: JSON.parse(r.payload) as AgentEvent } : null
  }

  /**
   * Indexed read of a sister's rows for the newest `maxExchanges` exchanges
   * before `beforeSeq` (docs/agents/sister.md). Skips `thinking` rows (which
   * foldExchanges ignores) and runs on the interactive reader worker pool when
   * up, flushing pending writes only when this sister itself has buffered rows.
   */
  async sisterEventsAsync(
    sessionId: string,
    opts: { beforeSeq?: number; maxExchanges?: number } = {}
  ): Promise<{ rows: EventRow[]; hasMore: boolean }> {
    const beforeSeq = opts.beforeSeq ?? Number.MAX_SAFE_INTEGER
    const maxExchanges = Math.max(1, opts.maxExchanges ?? 20)
    if (this.pendingEvents.some((p) => p.sessionId === sessionId)) this.flushEvents()
    const run = async (query: <T>(sql: string, params: (string | number)[]) => Promise<T[]>): Promise<{ rows: EventRow[]; hasMore: boolean }> => {
      const table = this.eventsTable(sessionId)
      const starts = await query<{ seq: number }>(
        `SELECT seq FROM ${table} WHERE session_id = ? AND seq < ? AND json_extract(payload, '$.type') = 'user-text' ORDER BY seq DESC LIMIT ?`,
        [sessionId, beforeSeq, maxExchanges + 1]
      )
      if (!starts.length) return { rows: [], hasMore: false }
      const hasMore = starts.length > maxExchanges
      const fromSeq = (hasMore ? starts[maxExchanges - 1]! : starts[starts.length - 1]!).seq
      const raw = await query<PageRaw>(
        `SELECT seq, ts, payload FROM ${table} WHERE session_id = ? AND seq >= ? AND seq < ? AND json_extract(payload, '$.type') != 'thinking' ORDER BY seq`,
        [sessionId, fromSeq, beforeSeq]
      )
      return {
        rows: raw.map((r) => ({ sessionId, seq: r.seq, ts: r.ts, event: JSON.parse(r.payload) as AgentEvent })),
        hasMore
      }
    }
    const syncRun = (): Promise<{ rows: EventRow[]; hasMore: boolean }> =>
      run(async <T,>(sql: string, params: (string | number)[]) => this.stmt(sql).all(...params) as unknown as T[])
    if (!this.reader?.available) return syncRun()
    const tableBefore = this.eventsTable(sessionId)
    try {
      const result = await run(<T,>(sql: string, params: (string | number)[]) =>
        this.reader!.query<T>(sql, params, { priority: 'interactive', read: 'page' })
      )
      if (this.moving === sessionId || tableBefore !== this.eventsTable(sessionId)) return syncRun()
      return result
    } catch {
      return syncRun()
    }
  }

  /** Events in (`afterSeq`, `beforeSeq`). With `tail`, only the rows that
   *  fold into about the last `tail` transcript rows (a prompt, a tool call,
   *  or one assistant/thinking message each), cut at a row boundary; a log
   *  with fewer rows comes back whole. Rows are the paint unit: an agent
   *  thread packs tens of thousands of events into two turns, so a budget
   *  in turns would return the whole log. The walk back reads only light
   *  columns, a stretch sized to the budget first, and stops at TAIL_SCAN
   *  events, so a huge log costs at most that many rows. */
  events(
    sessionId: string,
    opts: { afterSeq?: number; beforeSeq?: number; tail?: number; limit?: number } = {}
  ): EventRow[] {
    // Legacy callers infer EOF from row counts. Keep their contract until
    // the async forwarding sites and the renderer's EOF check migrate.
    return this.eventPageSync(sessionId, opts, false)
  }

  private eventPageSync(
    sessionId: string,
    opts: EventRead,
    bounded: boolean
  ): EventRow[] {
    this.flushEvents()
    const read = this.eventPageQueries(sessionId, this.eventsTable(sessionId), opts, bounded)
    let step = read.next()
    while (!step.done) {
      const { sql, params, tail } = step.value
      const run = (): PageRaw[] => this.stmt(sql).all(...params) as unknown as PageRaw[]
      step = read.next(tail ? timed('events tail scan', run) : run())
    }
    return step.value
  }

  /** Read boundaries and payload batches on the reader. Local callers get
   * a 4 MiB page. Remote callers bound the projected rows across batches.
   * A failed read or a tier move retries on the writer. */
  eventsAsync(sessionId: string, opts: RemoteEventRead): Promise<EventsPage>
  eventsAsync(sessionId: string, opts?: EventWindow): Promise<EventRow[]>
  eventsAsync(sessionId: string, opts: EventWindow | RemoteEventRead): Promise<EventRow[] | EventsPage>
  eventsAsync(sessionId: string, opts: EventWindow | RemoteEventRead = {}): Promise<EventRow[] | EventsPage> {
    return 'remotePage' in opts
      ? eventsPageAsync((read) => this.readEventRows(sessionId, read), opts.remotePage)
      : this.readEventRows(sessionId, opts)
  }

  private async readEventRows(sessionId: string, opts: EventRead): Promise<EventRow[]> {
    this.flushEvents()
    if (!this.reader?.available) return this.eventPageSync(sessionId, opts, true)
    const table = this.eventsTable(sessionId)
    const read = this.eventPageQueries(sessionId, table, opts, true)
    try {
      let step = read.next()
      while (!step.done) {
        const { sql, params } = step.value
        step = read.next(await this.reader.query<PageRaw>(sql, params, { priority: 'interactive', read: 'page' }))
      }
      if (this.moving === sessionId || table !== this.eventsTable(sessionId)) return this.eventPageSync(sessionId, opts, true)
      return step.value
    } catch {
      return this.eventPageSync(sessionId, opts, true)
    }
  }

  private *eventPageQueries(
    sessionId: string,
    table: string,
    opts: EventRead,
    bounded: boolean
  ): Generator<{ sql: string; params: (string | number)[]; tail?: boolean }, EventRow[], PageRaw[]> {
    const afterSeq = opts.afterSeq ?? 0
    const beforeSeq = opts.beforeSeq ?? Number.MAX_SAFE_INTEGER
    let fromSeq = afterSeq + 1
    if (opts.tail && opts.tail > 0) {
      // The walk back reads a stretch sized to the budget first, then grows geometrically up to TAIL_SCAN:
      // a 60-block tail on a streamed log reads only the rows it needs instead of jumping straight to 6,000.
      const walk = new TailWalk(opts.tail)
      let high = beforeSeq
      let stretch = Math.min(TAIL_SCAN, opts.tail * TAIL_SCAN_PER_BLOCK)
      for (;;) {
        const scan = (yield {
          tail: true,
          sql: `SELECT seq, json_extract(payload, '$.type') AS type,
            json_extract(payload, '$.callId') AS callId,
            json_extract(payload, '$.msgId') AS msgId,
            json_extract(payload, '$.blockIndex') AS blockIndex
            FROM ${table} WHERE session_id = ? AND seq > ? AND seq < ? ORDER BY seq DESC LIMIT ?`,
          params: [sessionId, afterSeq, high, stretch]
        }) as unknown as TailScanRow[]
        const start = walk.take(scan)
        if (start !== undefined) fromSeq = start
        // Fewer rows than asked: the range holds fewer blocks than the budget, and goes whole.
        if (start !== undefined || scan.length < stretch) break
        high = scan[scan.length - 1].seq
        if (walk.scanned >= TAIL_SCAN) {
          fromSeq = high
          break
        }
        stretch = Math.min(TAIL_SCAN - walk.scanned, stretch * 4)
      }
    }
    if (!bounded) {
      const rows = yield {
        sql: `SELECT seq, ts, payload FROM ${table} WHERE session_id = ? AND seq >= ? AND seq < ? ORDER BY seq LIMIT ?`,
        params: [sessionId, fromSeq, beforeSeq, opts.limit && opts.limit > 0 ? opts.limit : -1]
      }
      return rows.map((r) => ({ sessionId, seq: r.seq, ts: r.ts, event: JSON.parse(r.payload) as AgentEvent }))
    }
    const descending = !!opts.tail && opts.tail > 0
    const direction = descending ? 'DESC' : 'ASC'
    const comparison = descending ? '<' : '>'
    const limit = opts.limit && opts.limit > 0 ? opts.limit : Number.MAX_SAFE_INTEGER
    // Seek the next row by primary key and stop as soon as the byte cap is
    // reached. Unlike a window over the whole range, this never reads the
    // rest of a long log just to return its first page.
    const sql = `WITH RECURSIVE page(seq, ts, payload, bytes, n) AS (
        SELECT seq, ts, payload, length(CAST(payload AS BLOB)), 1 FROM (
          SELECT seq, ts, payload FROM ${table}
          WHERE session_id = ? AND seq >= ? AND seq < ? ORDER BY seq ${direction} LIMIT 1
        )
        UNION ALL
        SELECT e.seq, e.ts, e.payload, p.bytes + length(CAST(e.payload AS BLOB)), p.n + 1
        FROM page p JOIN ${table} e ON e.session_id = ? AND e.seq = (
          SELECT seq FROM ${table} WHERE session_id = ? AND seq ${comparison} p.seq AND seq >= ? AND seq < ?
          ORDER BY seq ${direction} LIMIT 1
        ) WHERE p.bytes < ? AND p.n < ?
      ) SELECT seq, ts, payload FROM page WHERE n = 1 OR bytes <= ? ORDER BY seq`
    // A remote page leaves out the streamed pieces a whole row in it replaces (wire.ts PageRows), before they count.
    const page = opts.wireBytes === undefined ? null : new PageRows(opts.wireBytes, descending)
    // A held read's first row is the reader's own, handed back ahead of the page and outside its count and bytes.
    let held: EventRow | null | undefined = opts.held && page && !descending ? undefined : null
    const out = (): EventRow[] => (held ? [held, ...page!.done()] : (page?.done() ?? []))
    let low = fromSeq
    let high = beforeSeq
    while (!page || page.count < limit) {
      const rows = yield {
        sql,
        params: [sessionId, low, high, sessionId, sessionId, low, high, EVENT_PAGE_BYTES, limit - (page?.count ?? 0) + (held === undefined ? 1 : 0), EVENT_PAGE_BYTES]
      }
      if (!rows.length) break
      const decode = (r: PageRaw): EventRow => ({ sessionId, seq: r.seq, ts: r.ts, event: JSON.parse(r.payload) as AgentEvent })
      if (!page) return rows.map(decode)
      if (descending) rows.reverse()
      for (const raw of rows) {
        if (held === undefined) {
          held = decode(raw)
          continue
        }
        const whole = decode(raw)
        const row = projectRow(whole)
        // A row sent as stored goes out as the log's own JSON: no second stringify to measure it or to send it.
        if (row === whole) seedRowJson(row, raw.payload)
        // The page keeps one row over its bytes, so the page builder can tell a cut from the log's end.
        if (!page.add(row)) return out()
      }
      const last = rows[rows.length - 1].seq
      if (descending) high = last
      else low = last + 1
      if (low >= high) break
    }
    return out()
  }

  /** The highest seq of a session's log, 0 when it has none: the counter
   *  appendEvent hands seqs out from (seeded once from MAX(seq)). */
  lastSeq(sessionId: string): number {
    let next = this.nextSeq.get(sessionId)
    if (next === undefined) {
      next = this.maxSeq(sessionId) + 1
      this.nextSeq.set(sessionId, next)
    }
    return next - 1
  }

  /**
   * Up to `limit` (-1: all) of a session's rows after `afterSeq` and through
   * `throughSeq`, oldest first (`newest`: newest first, the limit counted
   * from the end), read on the reader worker while it is up and
   * on the writer otherwise. `payloadSql` is the expression read as each
   * row's payload and `whereSql` an extra predicate, both over the `payload`
   * column: the caller cuts what it never reads (a fold's bodies, a mirror's
   * deltas) in the worker, before anything crosses to this thread; in
   * `payloadSql`, `{events}` stands for the table the rows are read from
   * (a session's rows may be in the cold file). The rows through
   * `throughSeq` that this tick appended land first. `read` is the word the
   * read's lines in the stall log carry (stalls.ts READ_KINDS).
   */
  async readRows(
    sessionId: string,
    opts: { afterSeq: number; throughSeq?: number; limit: number; payloadSql?: string; whereSql?: string; newest?: boolean; read?: ReadKind }
  ): Promise<EventRow[]> {
    this.flushEvents()
    const sqlFor = (table: string): string =>
      `SELECT seq, ts, ${(opts.payloadSql ?? 'payload').replaceAll('{events}', table)} AS payload FROM ${table}
         WHERE session_id = ? AND seq > ? AND seq <= ?${opts.whereSql ? ` AND (${opts.whereSql})` : ''}
         ORDER BY seq${opts.newest ? ' DESC' : ''} LIMIT ?`
    const params = [sessionId, opts.afterSeq, opts.throughSeq ?? Number.MAX_SAFE_INTEGER, opts.limit]
    type Raw = { seq: number; ts: number; payload: string }
    const table = this.eventsTable(sessionId)
    let rows: Raw[] | null = null
    if (this.reader?.available) {
      try {
        rows = await this.reader.query<Raw>(sqlFor(table), params, { read: opts.read })
      } catch {
        // The worker ended under this call: the writer answers.
        rows = null
      }
      // A move between the files landed while the worker read: read again where the rows are now.
      if (rows && (this.moving === sessionId || (this.coldIds.has(sessionId) ? 'cold.events' : 'events') !== table)) rows = null
    }
    rows ??= this.stmt(sqlFor(this.eventsTable(sessionId))).all(...params) as unknown as Raw[]
    return rows.map((r) => ({ sessionId, seq: r.seq, ts: r.ts, event: JSON.parse(r.payload) as AgentEvent }))
  }

  /** Up to `limit` events after `afterSeq` (-1 for all) — the chunked
   *  read the fold sweep walks big logs with, yielding between chunks. */
  eventsRange(sessionId: string, afterSeq: number, limit: number): EventRow[] {
    this.flushEvents()
    const rows = this
      .stmt(
        `SELECT seq, ts, payload FROM ${this.eventsTable(sessionId)} WHERE session_id = ? AND seq > ? ORDER BY seq LIMIT ?`
      )
      .all(sessionId, afterSeq, limit) as unknown as { seq: number; ts: number; payload: string }[]
    return rows.map((r) => ({
      sessionId,
      seq: r.seq,
      ts: r.ts,
      event: JSON.parse(r.payload) as AgentEvent
    }))
  }

  /** The newest `limit` rows of a session, oldest first: the window a
   *  pending prompt or the last words sit in (remote/facade.ts). */
  /** The question and approval requests among a thread's newest `limit`
   *  rows that no resolved row answers (sessions.ts: the flip to away
   *  answers the cards already waiting). Never a whole-transcript scan. */
  unresolvedRequests(
    sessionId: string,
    limit: number
  ): Extract<AgentEvent, { type: 'question-request' | 'approval-request' }>[] {
    const rows = this.lastEvents(sessionId, limit)
    const resolved = new Set<string>()
    for (const { event } of rows) {
      if (event.type === 'question-resolved' || event.type === 'approval-resolved') resolved.add(event.requestId)
    }
    const open: Extract<AgentEvent, { type: 'question-request' | 'approval-request' }>[] = []
    for (const { event } of rows) {
      if ((event.type === 'question-request' || event.type === 'approval-request') && !resolved.has(event.requestId)) open.push(event)
    }
    return open
  }

  /** The steers of these threads whose last stamp is still sent or queued, by thread (openSteers.ts). */
  openSteers(ids: readonly string[]): Map<string, string[]> {
    this.flushEvents()
    // A log half-way between the files is settled first (`eventsTable`).
    return readOpenSteers(this.db, ids, (id) => this.eventsTable(id) === 'cold.events')
  }

  /** Keep where the next boot's look for open steers starts, on the reader worker; nothing without one. The first point
   *  reads the whole file: each slice waits for a loop that keeps up, and leaves the disk alone as long as the last took. */
  async keepSteerPoint(): Promise<void> {
    const reader = this.reader
    if (!reader?.available) return
    this.flushEvents()
    let took = 0
    await keepSteerPoint(this.db, async (sql, params) => {
      await yieldUntilIdle()
      if (took) await new Promise<void>((resolve) => setTimeout(resolve, Math.min(took, STEER_REST_MAX_MS)))
      const at = performance.now()
      const rows = await reader.query<Stamp>(sql, params, { priority: 'bulk', read: 'steers' })
      took = performance.now() - at
      return rows
    })
  }

  lastEvents(sessionId: string, limit: number): EventRow[] {
    this.flushEvents()
    const rows = this
      .stmt(
        `SELECT seq, ts, payload FROM ${this.eventsTable(sessionId)} WHERE session_id = ? ORDER BY seq DESC LIMIT ?`
      )
      .all(sessionId, limit) as unknown as { seq: number; ts: number; payload: string }[]
    return rows.reverse().map((r) => ({
      sessionId,
      seq: r.seq,
      ts: r.ts,
      event: JSON.parse(r.payload) as AgentEvent
    }))
  }

  /** Highest hot event seq per unarchived session: one index seek per
   *  session (the MIN/MAX optimisation on the primary key), never a walk
   *  of the table. The GROUP BY it replaces read every key of a 7.5M-row
   *  log on each boot. Archived sessions and the cold file are not asked. */
  maxSeqs(): Map<string, number> {
    this.flushEvents()
    const rows = this
      .stmt(
        `SELECT s.id AS session_id,
                (SELECT MAX(e.seq) FROM events e WHERE e.session_id = s.id) AS max
           FROM sessions s WHERE s.archived = 0`
      )
      .all() as unknown as { session_id: string; max: number | null }[]
    return new Map(rows.filter((r) => r.max !== null).map((r) => [r.session_id, r.max as number]))
  }

  // ── session folds ──────────────────────────────────────────────────

  listFolds(): FoldRow[] {
    const rows = this.stmt(`SELECT * FROM session_folds`).all() as unknown as FoldRowRaw[]
    return rows.map(toFold)
  }

  getFold(sessionId: string): FoldRow | null {
    const r = this.stmt(`SELECT * FROM session_folds WHERE session_id = ?`).get(sessionId) as
      FoldRowRaw | undefined
    return r ? toFold(r) : null
  }

  putFold(fold: FoldRow): void {
    this
      .stmt(
        `INSERT INTO session_folds
           (session_id, folded_seq, fold_version, tasks_done, tasks_total, tasks_current, goal, can_continue, failure, todo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           folded_seq = excluded.folded_seq, fold_version = excluded.fold_version,
           tasks_done = excluded.tasks_done, tasks_total = excluded.tasks_total,
           tasks_current = excluded.tasks_current, goal = excluded.goal,
           can_continue = excluded.can_continue, failure = excluded.failure,
           todo = excluded.todo`
      )
      .run(
        fold.sessionId,
        fold.foldedSeq,
        fold.foldVersion,
        fold.tasks?.done ?? null,
        fold.tasks?.total ?? null,
        fold.tasks?.current ?? null,
        fold.goal ? JSON.stringify(fold.goal) : null,
        fold.canContinue ? 1 : 0,
        fold.failure ? JSON.stringify(fold.failure) : null,
        fold.todo ?? null
      )
  }

  /** Write a batch of fold rows in one SQLite transaction (flushFolds). */
  putFolds(folds: readonly FoldRow[]): void {
    if (folds.length === 0) return
    try {
      this.db.exec('BEGIN')
    } catch (error) {
      // Closed under the timer: the folds stand behind their logs, and the next boot reads the rest.
      if ((error as NodeJS.ErrnoException).code === 'ERR_INVALID_STATE') return
      throw error
    }
    try {
      for (const fold of folds) this.putFold(fold)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  deleteFold(sessionId: string): void {
    this.stmt(`DELETE FROM session_folds WHERE session_id = ?`).run(sessionId)
  }
}
