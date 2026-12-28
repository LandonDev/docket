#!/usr/bin/env node
/**
 * App-tools stdio bridge (docs/PLAN-2.md M10, cross-provider phase).
 *
 * A dependency-free MCP server over stdio (newline-delimited JSON-RPC)
 * that forwards app_list_threads / app_read_thread / app_start_thread to
 * the temp-code app's WebSocket server as app.* methods. The codex driver
 * registers it per thread via the thread/start config override:
 *
 *   TEMP_CODE_PORT     the app's WS port (localhost-only)
 *   TEMP_CODE_SESSION  the calling thread's session id
 *   TEMP_CODE_PROVIDERS  the providers its tools may name, comma-separated
 *                      (catalog.ts offeredProviders: Antigravity only once offered)
 *   TEMP_CODE_APP_TOKEN  that thread's own token: every app.* call carries
 *                      it as `appToken`, and the server answers a call only
 *                      for the thread the token was made for
 *                      (bridgeCallRefusal, src/main/server/apptools.ts)
 *   TEMP_CODE_MAC_TOKEN  set only when the thread's Mac bridge is on: the
 *                      mac_* tools are listed and each call carries it
 *                      (src/main/server/macTools.ts, docs/box.md)
 *   TEMP_CODE_MAC_HOME   the Mac's home directory when the box has heard it,
 *                      named in the mac_* tools' descriptions
 *   TEMP_CODE_MAC_HOSTS  '1' when the thread reaches more computers than its
 *                      own Mac: the mac_* tools take `host`
 *   TEMP_CODE_ADDONS   '1' when the thread's scope held an enabled add-on at
 *                      spawn: addon_find and addon_call are listed
 *                      (src/main/server/addons/tools.ts)
 *   TEMP_CODE_COMPUTER_TOKEN  enables computer_* tools discovered from the app;
 *                      each call and cancellation carries this thread's token
 *   TEMP_CODE_COMPUTER_IMAGES  'parts' for MCP images, otherwise 'none'
 *   TEMP_CODE_BROWSER  '1' lists the browser_* tools the app gives this thread (app.browserTools)
 *   TEMP_CODE_SERVERS  '1' lists the server_* tools the app gives this thread (app.serverTools)
 *   TEMP_CODE_BROWSER_IMAGES  'parts' for a browser_look picture as an MCP image, otherwise its words alone
 *   TEMP_CODE_SCOPE    'work' for a Work thread: the code tools (merge_branch, report_findings,
 *                      batch_gate, deploy_watch, batch_rules) are not
 *                      listed, and a call to one is refused here and by the app; a Work
 *                      master (TEMP_CODE_MASTER) is listed batch_rules, for the code
 *                      threads it started across a workspace link;
 *                      'marked' for a job's thread in one of its repos
 *   TEMP_CODE_WHOLE_MASTER '1' for a job's master he started (or a chat of his that may pin
 *                      itself): batch_gate, deploy_watch and move_thread are listed
 *   TEMP_CODE_REVIEWS  '1' for a job's thread that is offered review_request; 'repo' for one that is
 *                      while it is offered repo_open (`listNow`)
 *   TEMP_CODE_REPO_OPEN '1' for a job's thread that opened a repo: merge_branch is listed
 *   TEMP_CODE_NARROWED '1' for a mail chat: repo_open brings it nothing
 *   TEMP_CODE_MASTER   '1' for a master: the batch's tools, needs_you, plan_threads and playbook are listed
 *   TEMP_CODE_MAY_PIN  '1' for a chat that may pin itself by starting a thread (a code chat, a Work chat): the
 *                      batch's tools are listed (BATCH_TOOLS)
 *   TEMP_CODE_REVIEWER '1' for a reviewer thread: report_findings is listed
 *   TEMP_CODE_WORK_TOKEN  set only for a thread whose Work scope has tools at
 *                      spawn: the Work tools are discovered from the app
 *                      (app.workTools) and each call (app.workCall) and
 *                      cancellation (app.workCancel) carries this thread's
 *                      token (src/main/server/work/ctx.ts)
 *   TEMP_CODE_MCP_HTTP  '1' serves MCP over HTTP instead of stdio, for an
 *                      Antigravity thread (agy takes HTTP servers alone): one
 *                      endpoint, POST /mcp on 127.0.0.1 at a port of its own,
 *                      said on stdout as `listening <port>`; a request must
 *                      carry `Authorization: Bearer <TEMP_CODE_APP_TOKEN>`, no
 *                      Origin, and a loopback Host (httpRefusal). It exits
 *                      when its stdin ends, so it dies with the driver that
 *                      started it (drivers/antigravity.ts).
 *
 * The app's own HTTP endpoint for Antigravity threads
 * (src/main/server/appMcpHttp.ts) builds the same bridge in its process, one
 * per thread from that thread's environment (`bridgeFor`), and serves them all
 * on one port (`serveMcp`).
 *
 * Runs under plain node (node ≥22 has a global WebSocket client). When
 * spawned with the Electron binary, ELECTRON_RUN_AS_NODE=1 makes that
 * binary behave as node.
 */

import { timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

const PORT = process.env.TEMP_CODE_PORT
const SESSION = process.env.TEMP_CODE_SESSION
const APP_TOKEN = process.env.TEMP_CODE_APP_TOKEN
const MAC_TOKEN = process.env.TEMP_CODE_MAC_TOKEN
const MAC_HOME = process.env.TEMP_CODE_MAC_HOME
const MAC_HOSTS = process.env.TEMP_CODE_MAC_HOSTS === '1'
const ADDONS = process.env.TEMP_CODE_ADDONS === '1'
const COMPUTER_TOKEN = process.env.TEMP_CODE_COMPUTER_TOKEN
const WORK_TOKEN = process.env.TEMP_CODE_WORK_TOKEN
const WORK_SCOPE = process.env.TEMP_CODE_SCOPE === 'work'
/** A code thread a job's thread started across a workspace link: every code tool but the gate early. */
const MARKED_SCOPE = process.env.TEMP_CODE_SCOPE === 'marked'
/** The thread's workspace has a link (docs/agents/workspace-links.md): only then is app_linked_workspaces listed. */
const LINKED = process.env.TEMP_CODE_LINKED === '1'
/** The thread is a master (apptools.ts): only then are needs_you and plan_threads listed, and the batch's tools. */
const MASTER = process.env.TEMP_CODE_MASTER === '1'
/** A chat that may pin itself by starting a thread (apptools.ts): the batch's tools are listed for the turn the pin lands in. */
const MAY_PIN = process.env.TEMP_CODE_MAY_PIN === '1'
/** A reviewer (a merge review's, apptools.ts): only then is report_findings listed. */
const REVIEWER = process.env.TEMP_CODE_REVIEWER === '1'
/** A seat of a review the host runs (src/main/server/reviews/): it is listed report_review and nothing else. */
const REVIEW_SEAT = process.env.TEMP_CODE_REVIEW_SEAT === '1'
/** The thread is a prototype (docs/agents/prototype-threads.md): only then are pin_look and build_look listed. */
const PROTOTYPE = process.env.TEMP_CODE_PROTOTYPE === '1'
// A harness with no question tool of its own (agy) is listed ask_user_question (apptools.ts asksThroughBridge).
const ASK = process.env.TEMP_CODE_ASK === '1'
/** A model-test attempt (src/main/server/modelTests/fence.ts): only TRIAL_TOOLS are listed; the app refuses every other call. */
const TRIAL = process.env.TEMP_CODE_TRIAL === '1'
/** The tools a model-test attempt is listed: copies of fence.ts `TRIAL_BRIDGE_TOOLS` (app-bridge.test.ts keeps them equal). */
export const TRIAL_TOOLS = new Set(['update_notes', 'post_status', 'note_decision', 'cite_source', 'addon_find', 'addon_call', 'spawn_agent', 'send_to_agent', 'check_agent', 'wait_for_agent', 'interrupt_agent', 'answer_agent', 'list_agents'])

// ── WS client to the app server ──────────────────────────────────────

let wsReady = null
let nextWsId = 1
const pending = new Map()

function connect() {
  if (wsReady) return wsReady
  wsReady = new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`)
    ws.onopen = () => resolve(ws)
    ws.onerror = () => reject(new Error('app server unreachable'))
    ws.onclose = () => {
      wsReady = null
      for (const p of pending.values()) p.reject(new Error('app server connection closed'))
      pending.clear()
    }
    ws.onmessage = (ev) => {
      let frame
      try {
        frame = JSON.parse(String(ev.data))
      } catch {
        return
      }
      if (frame.push) return // session-meta pushes — not for us
      const p = pending.get(frame.id)
      if (!p) return
      pending.delete(frame.id)
      if (frame.ok) p.resolve(frame.result)
      else p.reject(new Error(frame.error ?? 'app server error'))
    }
  })
  return wsReady
}

/** A call's params: the bridge's own thread and token last, so nothing a tool is given can name another thread. */
export function callParams(params, session = SESSION, appToken = APP_TOKEN) {
  return { ...params, sessionId: session, appToken }
}

/** One app.* request on this process's socket, its params as given (bridgeFor adds the thread's own). */
async function wsRequest(method, params, timeoutMs = 120_000) {
  const ws = await connect()
  const id = `bridge-${nextWsId++}`
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
    if (timeoutMs > 0) {
      setTimeout(() => {
        if (pending.delete(id)) reject(new Error('app server timeout'))
      }, timeoutMs)
    }
  })
}

// ── the MCP tool surface (mirrors src/main/server/apptools.ts) ───────

// The providers the app offers on this host (TEMP_CODE_PROVIDERS, the catalog's offeredProviders);
// an older app that sends none leaves the field free and the app refuses a name it does not run.
const PROVIDERS = (process.env.TEMP_CODE_PROVIDERS || '').split(',').filter(Boolean)
const providerField = (description, providers = PROVIDERS) => ({ type: 'string', ...(providers.length ? { enum: providers } : {}), ...(description ? { description } : {}) })

// Copies of src/shared/htmlRender.ts's descriptions (this script has no
// imports); app-bridge.test.ts keeps them equal.
export const HTML_PREVIEW_TOOL_DESCRIPTION = `Draw a page in the app's hidden window and get back a picture of it, its contentHeight, its console output and what the host's check of it found. It takes parts, html or path as html_render does. Use it when you need to see a page; html_render does not need it first.`
export const HTML_RENDER_TOOL_DESCRIPTION = `Show a page inline in this thread, above your final reply; call it before writing that reply. The reader sees the page, so the reply must not announce it or restate it: add only what it doesn't say. Pass parts, the page as data: a list of text, heading, pictures, table, facts, scores, callout, chart, steps, timeline, compare, checklist, board, code, diff, fold and tabs that the host draws in Docket's look; page_guide gives each part's fields. Pass html, one self-contained document, only when no part fits; the host styles its bare tags and the first result gives the rules. path names a .json (parts) or .html file you wrote, to send a page once. Local pictures are absolute paths. The frame fits the page; the result says what the host's check found.`
export const PAGE_GUIDE_TOOL_DESCRIPTION = `The fields of each part html_render draws, with examples; part names one. With free: true, the rules for a page written as HTML.`
const HTML_TOOL_PARAMS = {
  parts: 'The page as data: a list of parts (page_guide lists them).',
  html: 'A complete, self-contained HTML document, when no part fits.',
  path: 'The absolute path of a .json file of parts or a .html file, in place of parts or html.',
  width: 'Viewport width in CSS pixels, 240-1600. Defaults to 768, the reply column; 320 is the narrowest it gets.',
  appearance: 'Theme to preview. Defaults to dark.',
  title: 'Short name for the page.',
  height: "Leave it out and the frame fits the page. A height in CSS pixels, 80-2000, below the page's own makes it scroll inside the frame.",
  part: 'One part to describe: text, heading, pictures, table, facts, scores, callout or chart.',
  free: 'true for the rules of a page written as HTML.'
}

// Copies of src/shared/research.ts (the bridge has no imports); app-bridge.test.ts keeps them equal.
const CITE_TOOL_DESCRIPTION =
  'Record a citation on the research board: the page or file you read and the one-line claim it supports. Call it after reading a source that supports a finding — that is how the board shows evidence beside each source. Only available inside a research thread and its subagents.'
const CITE_TOOL_PARAMS = {
  url: 'The source: a public http(s) URL, or the path of a file in this repository.',
  claim: 'One line: the finding this source supports, specific enough to stand alone (a figure, a name, a date, a quote).',
  title: "The page's title, when you know it."
}

/** The host field a single spawn_agent and app_start_thread take (orchestration.ts HOST_PARAM_DESCRIPTION). */
const HOST_PARAM = {
  type: 'string',
  description:
    "Which host runs it: omit for this machine (app_start_thread then places a batch's build or research by load); `here` keeps it on this machine; `mac` for this thread's Mac, else the Mac placement picks, `any` to place by `needs`, or a host's environment id. Use a Mac host for Xcode, the simulator, Mac apps or files on the Mac: the thread runs there, shown under This Mac, and its agent id comes back as `<host>:<id>`."
}

/** `needs` on a single spawn_agent and app_start_thread (orchestration.ts NEEDS_PARAM_DESCRIPTION). */
const NEEDS_PARAM = {
  type: 'array',
  items: { type: 'string' },
  description:
    'The host must meet these needs. `mac`, `xcode`, `simulator`, `signing`, `screen` default to Macs. `windows`, `linux` or `work` search all hosts.'
}

/** The host's REASONING_LEVELS (src/shared/catalog.ts), held equal by app-bridge.test.ts: `persistent` is a
 *  mode only some models take, and the host refuses it for the rest. */
const REASONING_ENUM = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']

/** Fields a single spawn_agent and each batch entry share. */
const SPAWN_SPEC = {
  provider: providerField('Which harness runs the agent (omit to derive from the model)'),
  model: {
    type: 'string',
    description:
      'Model id — the full spawnable table is in your thread instructions. Loose names like "opus" resolve; a model of another provider auto-routes to it.'
  },
  reasoning: { type: 'string', enum: REASONING_ENUM },
  agentType: {
    type: 'string',
    enum: ['orchestrator', 'implementer', 'reviewer', 'explorer']
  },
  useWorktree: {
    type: 'boolean',
    description: 'Isolate a writing agent in its own git worktree (default true)'
  },
  context1m: {
    type: 'boolean',
    description:
      'Claude models only: the 1M context window, on by default for models that offer it. Pass false for 200k. true is rejected for models that do not offer it.'
  },
  title: {
    type: 'string',
    description:
      'A short name for this agent, 3 to 6 plain words, the way a thread is titled ("Review the payment flow"). The transcript, the rail and the Agents list name the agent by it. Omitted, the app titles it from the task.'
  }
}

/** A batch entry's fields: the single spawn's, described once at the top level. */
const SPAWN_ENTRY = Object.fromEntries(Object.entries(SPAWN_SPEC).map(([key, { description: _, ...field }]) => [key, field]))

export const TOOLS = [
  {
    // Codex's native update_plan went away with the goal tools; the app's
    // implementation board still renders from it, so the bridge carries a
    // stand-in of the same shape. Answered locally — nothing to forward.
    name: 'update_plan',
    description:
      'Create or replace your task list for this job (the app renders it as the implementation board). Call it FIRST with every task, then again whenever a status changes: one in_progress at a time, completed the moment a task is done.',
    inputSchema: {
      type: 'object',
      properties: {
        explanation: { type: 'string' },
        plan: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              step: { type: 'string' },
              status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] }
            },
            required: ['step', 'status']
          }
        }
      },
      required: ['plan']
    }
  },
  {
    name: 'app_list_threads',
    description:
      "This project's threads: id, title, type, status, model, plan, transcript, last activity.",
    inputSchema: {
      type: 'object',
      properties: {
        allProjects: { type: 'boolean', description: 'true: all projects' },
        hosts: { type: 'string', enum: ['all'], description: "'all': his other computers' too" },
        query: { type: 'string', description: 'A title or words to find on his computers' }
      }
    }
  },
  {
    name: 'links_propose',
    description: 'Suggest links for his press. Repo name/path/key, job name/sector. rest: job for unassigned repos.',
    inputSchema: {
      type: 'object',
      properties: {
        pairs: { type: 'array', items: { type: 'object', properties: { repo: { type: 'string' }, job: { type: 'string' } }, required: ['repo', 'job'] } },
        rest: { type: 'string' }
      },
      required: ['pairs']
    }
  },
  {
    name: 'app_linked_workspaces',
    description:
      "Linked jobs and repos by copy. Prefer local. Pass workspaceId, optional projectId and remote environmentId to app_start_thread.",
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'app_read_thread',
    description:
      "A thread's digest, dialogue and tool actions; `<host>:<id>` for one on his other computers.",
    inputSchema: {
      type: 'object',
      properties: { threadId: { type: 'string' } },
      required: ['threadId']
    }
  },
  {
    name: 'plan_complete',
    description:
      'Planning and project-plan threads only: say the plan is COMPLETE — the plan file is fully written and every decision is settled. Call it once, as the last tool call before your closing message. For an ordinary plan the app then starts the implementation thread itself (when auto-start is on) and tells whoever started this plan; a project plan gets `status: complete` and the user picks the next milestone from its options — nothing starts on its own. Refused while the plan file is missing or empty.',
    inputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'One line on what the plan covers (optional)' }
      }
    }
  },
  {
    name: 'app_start_thread',
    description:
      'Create a new thread and send its first message — it starts working at once, visibly. For what the user asked for or approved: a handoff, or a worker they want started, one call each.',
    inputSchema: {
      type: 'object',
      properties: {
        threadType: {
          type: 'string',
          enum: ['chat', 'planning', 'project-plan', 'implementation', 'orchestration', 'research', 'prototype']
        },
        provider: providerField(),
        model: { type: 'string' },
        reasoning: { type: 'string', enum: REASONING_ENUM },
        context1m: {
          type: 'boolean',
          description:
            '1M context on supported Claude models only'
        },
        projectId: { type: 'string', description: "Defaults to this thread's project" },
        environmentId: HOST_PARAM,
        needs: NEEDS_PARAM,
        workspaceId: { type: 'string', description: 'Another workspace of this job: the job or a repo linked to it. See app_linked_workspaces.' },
        planPath: {
          type: 'string',
          description:
            'implementation: the plan to work from (research threads mint their own report path — leave it out)'
        },
        seedThreadIds: { type: 'array', items: { type: 'string' } },
        firstMessage: { type: 'string' },
        title: { type: 'string' },
        after: {
          type: 'string',
          description: 'A master thread only: the id of a sibling batch thread this one waits for before it starts'
        },
        master: {
          type: 'boolean',
          description:
            'Start it as a master thread, one that starts and supervises a batch of threads; ask for one only when the work needs a batch. This host only. From a master: a sub-master, whose batch lands only.'
        },
        from: {
          type: 'string',
          description:
            "With master: the master this one follows, taking its rules, steps, notes and next folder."
        },
        role: {
          type: 'string',
          enum: ['planner', 'implementer', 'prototype', 'research', 'computer'],
          description: "The recipe row when you name no model; default by threadType."
        }
      },
      required: ['threadType', 'provider', 'firstMessage']
    }
  },
  // ── subagents: a helper of the thread's own ────────────────────────
  {
    name: 'spawn_agent',
    description:
      'Spawn a subagent (any provider/model), a helper you choose for your own work, and send it its task. A worker the person asks for is a thread (app_start_thread), unless they say subagent or want a change reviewed. NEVER shell out to `claude`/`codex exec`/`cursor-agent`. The agent works asynchronously as a visible session; use wait_for_agent to collect its result. To fan out, pass `agents` (up to 16 entries, each with its own task) instead of `task`: one call starts the batch and returns every agent id; top-level fields are defaults each entry may override. Give each agent a `title` of 3 to 6 plain words: the person sees it by that name.',
    inputSchema: {
      type: 'object',
      properties: {
        ...SPAWN_SPEC,
        environmentId: HOST_PARAM,
        needs: NEEDS_PARAM,
        task: {
          type: 'string',
          description: 'The complete, self-contained task prompt (one agent; omit when passing agents)'
        },
        agents: {
          type: 'array',
          maxItems: 16,
          description:
            'A batch of up to 16 agents started by this one call. Each entry takes the same fields as a single spawn; unset ones fall back to the top-level values.',
          items: {
            type: 'object',
            properties: {
              ...SPAWN_ENTRY,
              task: { type: 'string', description: "This agent's task" }
            },
            required: ['task']
          }
        }
      }
    }
  },
  {
    name: 'send_to_agent',
    description: 'Send a message to a subagent you spawned or a thread of your batch; or, from a batch thread, to your master, only what it must act on before your turn ends (your last reply reaches it by itself).',
    inputSchema: {
      type: 'object',
      properties: { agentId: { type: 'string' }, message: { type: 'string' } },
      required: ['agentId', 'message']
    }
  },
  {
    name: 'check_agent',
    description:
      'Non-blocking look at what a subagent or batch thread is doing right now: status, recent tool activity, latest text, anything it is stuck on, token usage.',
    inputSchema: {
      type: 'object',
      properties: { agentId: { type: 'string' } },
      required: ['agentId']
    }
  },
  {
    name: 'wait_for_agent',
    description:
      'Block until a subagent (or the first of several) finishes its current turn, then return its latest reply and status.',
    inputSchema: {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'One agent to wait for' },
        agentIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Several agents — with mode "any", results arrive in completion order'
        },
        mode: { type: 'string', enum: ['any', 'all'] },
        timeoutSeconds: {
          type: 'number',
          description:
            '0 / omitted = sleep until settled (the normal case — no polling). Set only to get control back early.'
        }
      }
    }
  },
  {
    name: 'answer_agent',
    description:
      'Answer a subagent\'s pending structured question (the "pending" payload from wait_for_agent/check_agent). answers[i] = chosen labels for questions[i]. A local agent\'s permission approvals belong to the user; an agent on another host (a `<host>:<id>` agent id) takes `allow` for its approval, since that thread runs under this one\'s grant there.',
    inputSchema: {
      type: 'object',
      properties: {
        agentId: { type: 'string' },
        requestId: { type: 'string' },
        answers: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
        allow: { type: 'boolean', description: 'An approval on another host: true allows, false denies' }
      },
      required: ['agentId', 'requestId']
    }
  },
  {
    name: 'interrupt_agent',
    description:
      "Stop a subagent's current turn (it stays alive and can be redirected with send_to_agent).",
    inputSchema: {
      type: 'object',
      properties: { agentId: { type: 'string' } },
      required: ['agentId']
    }
  },
  {
    name: 'list_agents',
    description: 'List the subagents and batch threads of this session with their status (those on other hosts carry host and a `<host>:<id>` agent id).',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    // A copy of orchestration.ts LIST_HOSTS_DESCRIPTION.
    name: 'list_hosts',
    description:
      "His computers as placement sees them: kind, order, what each has, load, free slots.",
    inputSchema: { type: 'object', properties: {} }
  },
  {
    // A copy of orchestration.ts LIST_LIMITS_DESCRIPTION.
    name: 'list_limits',
    description: 'The room each model has now and the accounts out of routing: read before you pick a model.',
    inputSchema: { type: 'object', properties: {} }
  },
  // ── agent HTML pages ───────────────────────────────────────────────
  {
    // A copy of src/shared/notes.ts's UPDATE_NOTES_DESCRIPTION and
    // UPDATE_NOTES_PARAMS; app-bridge.test.ts keeps them equal.
    name: 'update_notes',
    description:
      "Update this thread's working notes, the one document that survives a compaction and seeds a successor thread: replace or append ONE section (Goal, Decisions, State, Pointers, Open questions). Update a section when it changes for real, not as a habit or in place of the task.",
    inputSchema: {
      type: 'object',
      properties: {
        section: { type: 'string', description: 'The heading (a new one is allowed, after the fixed ones).' },
        mode: {
          type: 'string',
          enum: ['replace', 'append'],
          description: 'replace (default) swaps the section body; append adds a paragraph under it.'
        },
        content: { type: 'string', description: 'Markdown for the section: short lines, concrete names, no transcript.' }
      },
      required: ['section', 'content']
    }
  },
  {
    // A copy of src/shared/notes.ts's POST_STATUS_DESCRIPTION and
    // POST_STATUS_PARAMS; app-bridge.test.ts keeps them equal.
    name: 'post_status',
    description:
      "Post your status when something happens toward the goal (a part is done, something broke, you need the person; a master: nearly every reply, what it does now and why): one plain sentence that tells someone who has not read the code where things stand and what is left. No lane codes, shas, counts of threads, review rounds, 'landed', 'gate', 'green', 'rebase'. Good: 'Sign-in works on the phone; left: the slow first load.'",
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'One sentence, 80 characters at most.' },
        summary: { type: 'string', description: 'Only when asked to summarize: the order id.' }
      },
      required: ['status']
    }
  },
  {
    // A copy of src/shared/away.ts's NOTE_DECISION_DESCRIPTION and
    // NOTE_DECISION_PARAMS; app-bridge.test.ts keeps them equal.
    name: 'note_decision',
    description:
      "Record one decision you made without asking the person, while they are away from the computer: what you chose and why, in one line. It shows as a quiet row in the thread and counts toward what the person reviews when they come back. One call per decision, once.",
    inputSchema: {
      type: 'object',
      properties: {
        decision: { type: 'string', description: 'One line: what you chose and why.' }
      },
      required: ['decision']
    }
  },
  ...[
    ['resource_file','File a finished thing for him to read or use in this thread’s Resources: a file, pictures, a page. Never a by-product.',{path:{type:'string'},paths:{type:'array',minItems:1,maxItems:50,items:{type:'string'}},title:{type:'string'},kind:{type:'string',enum:['file','pictures','page','report','plan']},note:{type:'string'}}],
    ['resources_list','List files in this thread’s Resources.',{text:{type:'string'}}],
    ['resource_read','Read a resource by id.',{id:{type:'string'}}],
    // board_edit (contract-resources-made.ts BoardEditInput): ops are checked whole by the host.
    ['board_edit','Make or change a board in Resources: boxes, arrows, notes. The user edits it too.',{board:{type:'string'},title:{type:'string'},rev:{type:'integer'},undo:{type:'boolean'},ops:{type:'array',items:{type:'object',properties:{op:{type:'string',enum:['add','note','connect','move','size','rename','remove']},id:{type:'string'},x:{type:'number'},y:{type:'number'},w:{type:'number'},h:{type:'number'},name:{type:'string'},line:{type:'string'},text:{type:'string'},from:{type:'string'},to:{type:'string'},label:{type:'string'},dashed:{type:'boolean'}},required:['op']}}}],
    ['pictures_edit','Change a picture set. ops: add{path,label?,caption?,at?} remove{picture|note} order{pictures} caption{picture,label?,caption?} layout{layout:one|pair|walk} note{picture,x,y,text} (x,y 0-1) answer{note,text} done{note,done}.',{set:{type:'string'},ops:{type:'array',items:{type:'object'}}}]
  ].map(([name,description,properties])=>({name,description,inputSchema:{type:'object',properties,...(name==='resource_read'?{required:['id']}:{})},_meta:{'anthropic/alwaysLoad':false}})),
  // ── the skills store (src/shared/skills.ts; app-bridge.test.ts keeps these equal) ──
  {
    name: 'skill_list',
    description:
      'List the skills in the app\'s store that apply to this thread: name, description, which CLIs get it, where it applies, version and who last wrote it.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'skill_write',
    description:
      'Write one skill whole: its SKILL.md and every file beside it, replacing what was there. Pass `files` (text files, each path relative to the skill folder, SKILL.md at its root) or `dir` (a folder on this host holding the whole skill, binaries included), not both. SKILL.md starts with frontmatter giving the skill\'s `name` and a `description` of when to use it. Every thread sees it from its next turn. Changing a skill a person wrote asks them first.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Lowercase letters, digits and dashes, at most 64 characters; SKILL.md\'s `name` must match.' },
        harnesses: {
          type: 'array',
          items: { type: 'string', enum: ['all', 'claude', 'codex', 'muse', 'antigravity'] },
          minItems: 1,
          maxItems: 5,
          description: 'Which CLIs get it: claude, codex, muse, antigravity (never alone), or ["all"] (default).'
        },
        scope: { type: 'string', enum: ['workspace', 'global'], description: 'workspace (default): threads in this thread\'s workspace. global: every thread.' },
        workspace: { type: 'string', maxLength: 200, description: 'With scope workspace: the linked job or repo it is for, by name, when not this thread\'s own.' },
        files: {
          type: 'array',
          maxItems: 512,
          items: {
            type: 'object',
            properties: { path: { type: 'string', maxLength: 1024 }, text: { type: 'string' }, executable: { type: 'boolean' } },
            required: ['path', 'text']
          },
          description: 'The skill\'s text files, each { path, text, executable? }.'
        },
        dir: { type: 'string', description: 'Instead of files: a folder on this host holding the whole skill.' }
      },
      required: ['name']
    }
  },
  {
    name: 'skill_remove',
    description: 'Remove a skill by name. Removing one a person wrote or imported asks them first.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'The skill\'s name.' },
        scope: { type: 'string', enum: ['workspace', 'global'], description: 'workspace (default): the one in this thread\'s workspace. global: the one every thread sees.' },
        workspace: { type: 'string', maxLength: 200, description: 'With scope workspace: the linked job or repo it is in, by name, when not this thread\'s own.' }
      },
      required: ['name']
    }
  },
  {
    name: 'html_preview',
    description: HTML_PREVIEW_TOOL_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        parts: { type: 'array', maxItems: 200, description: HTML_TOOL_PARAMS.parts },
        html: { type: 'string', minLength: 1, maxLength: 512000, description: HTML_TOOL_PARAMS.html },
        path: { type: 'string', minLength: 1, maxLength: 4096, description: HTML_TOOL_PARAMS.path },
        width: { type: 'integer', minimum: 240, maximum: 1600, description: HTML_TOOL_PARAMS.width },
        appearance: { type: 'string', enum: ['dark', 'light'], description: HTML_TOOL_PARAMS.appearance }
      },
      required: []
    }
  },
  // ── merge before review (src/shared/review.ts; app-bridge.test.ts keeps these equal) ──
  {
    name: 'merge_branch',
    description:
      "When your gate passes, use this instead of git merge or push. It fast-forwards the project branch and pushes to origin if present. With review on, a second model checks each new head first. HELD gives findings to fix. A landing that must wait in line, or a message during the call, returns NOT LANDED YET. The landing continues and sends a <merge-report>.",
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'The repo ID returned by repo_open. Only a write checkout can land.' },
        branch: { type: 'string', description: "The branch to merge. Defaults to the branch this thread's directory is on." },
        push: { type: 'boolean', description: 'Push the project branch to origin after the merge. Defaults to true when the repo has an origin.' },
        cancel: { type: 'boolean', description: "true: stop this thread's landing before its merge." }
      }
    }
  },
  // ── reviews (src/shared/reviewTools.ts; fence.test.ts keeps these equal) ──
  {
    name: 'review_request',
    description: "Only when a review was asked for. Ask the host to review your branch: a recipe's reviewers (Council by default) read it, read-only, and it answers each score and the findings. Call again after committing fixes.",
    inputSchema: {
      type: 'object',
      properties: {
        recipe: { type: 'string', description: 'Recipe name; default Council.' },
        kind: { type: 'string', enum: ['screens', 'plumbing', 'security', 'plan', 'docs', 'other'], description: 'Kind of work; else read from the paths.' },
        branch: { type: 'string', description: "Default: your folder's branch." },
        note: { type: 'string', description: 'Your words to the reviewers.' },
        thread: { type: 'string', description: 'A master: its thread to review.' },
        cancel: { type: 'boolean', description: 'true: stop the open review.' }
      }
    }
  },
  {
    name: 'review_read',
    description: 'One finding in full.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The finding: M1, S2.' }, review: { type: 'string', description: 'Review id; else your newest.' } }, required: ['id'] }
  },
  {
    name: 'report_findings',
    description:
      'Report the findings of a merge review as a typed list, once, when the review is done: every defect with its file, 1-indexed line, one-sentence summary, the concrete failure scenario and a verdict (CONFIRMED when you verified it against the code, PLAUSIBLE when you could not). An empty list means the change is sound. Only this call counts; prose in your reply is not read. Available only to the reviewer thread of a merge review.',
    inputSchema: {
      type: 'object',
      properties: {
        findings: {
          type: 'array',
          maxItems: 32,
          description: 'Verified findings, most severe first; empty if none survived',
          items: {
            type: 'object',
            properties: {
              file: { type: 'string', description: 'Repo-relative path of the file the finding is in' },
              line: { type: 'integer', description: '1-indexed line the finding anchors to' },
              summary: { type: 'string', description: 'One-sentence statement of the defect' },
              failure_scenario: { type: 'string', description: 'Concrete inputs/state → wrong output/crash' },
              verdict: { type: 'string', enum: ['CONFIRMED', 'PLAUSIBLE'], description: 'CONFIRMED when verified against the code, PLAUSIBLE when not' },
              category: { type: 'string', maxLength: 40, description: 'Short kebab-case slug of the finding type, e.g. "correctness"' },
              short_summary: { type: 'string', maxLength: 60, description: 'Compressed label (≤60 chars): the claim alone' }
            },
            required: ['file', 'summary', 'failure_scenario']
          }
        },
        level: { type: 'string', enum: ['low', 'medium', 'high', 'xhigh', 'max'], description: 'Effort level the review ran at' }
      },
      required: ['findings']
    }
  },
  // ── citations (research threads) ───────────────────────────────────
  {
    name: 'cite_source',
    description: CITE_TOOL_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', minLength: 1, maxLength: 2000, description: CITE_TOOL_PARAMS.url },
        claim: { type: 'string', minLength: 1, maxLength: 300, description: CITE_TOOL_PARAMS.claim },
        title: { type: 'string', maxLength: 300, description: CITE_TOOL_PARAMS.title }
      },
      required: ['url', 'claim']
    }
  },
  {
    name: 'html_render',
    description: HTML_RENDER_TOOL_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        parts: { type: 'array', maxItems: 200, description: HTML_TOOL_PARAMS.parts },
        html: { type: 'string', minLength: 1, maxLength: 512000, description: HTML_TOOL_PARAMS.html },
        path: { type: 'string', minLength: 1, maxLength: 4096, description: HTML_TOOL_PARAMS.path },
        title: { type: 'string', minLength: 1, maxLength: 200, description: HTML_TOOL_PARAMS.title },
        height: { type: 'integer', minimum: 80, maximum: 2000, description: HTML_TOOL_PARAMS.height }
      },
      required: ['title']
    }
  },
  {
    name: 'page_guide',
    description: PAGE_GUIDE_TOOL_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        part: { type: 'string', maxLength: 40, description: HTML_TOOL_PARAMS.part },
        free: { type: 'boolean', description: HTML_TOOL_PARAMS.free }
      },
      required: []
    }
  }
]

// Interactive jobs (mac_run background: true): copies of src/shared/contract-macjobs.ts's
// MAC_JOB_TOOL_DESCRIPTIONS and MAC_JOB_TOOL_PARAMS; macJobs.test.ts keeps them equal.
const MAC_JOB_TOOL_DESCRIPTIONS = {
  mac_job_write:
    "Write to the stdin of a job started with mac_run background: true (answer a prompt, feed input). Add a newline to send a line. close: true closes its stdin after the write (in a terminal that is end-of-file, ^D). No new approval: the user allowed the job when it started.",
  mac_job_read:
    'Read the output of a job started with mac_run background: true: what it wrote past afterOffset (pass the last nextOffset), at most the newest 1 MiB, plus whether it is still running and its exit code once done. waitMs waits for new output or the exit. A job with no read or write for 30 minutes is killed.',
  mac_job_signal:
    'Send a signal to a job started with mac_run background: true: INT (like Ctrl-C), TERM, or KILL. It goes to the whole process group.'
}
const MAC_JOB_TOOL_PARAMS = {
  background:
    'Start it as an interactive job instead: it runs in a terminal on the Mac with stdin open, and this answers {jobId} at once. Then use mac_job_read, mac_job_write and mac_job_signal. The user still approves it first. At most 4 jobs per thread; a job ends with the thread or after 30 idle minutes.',
  jobId: 'The jobId mac_run background: true answered.',
  text: 'Text to write to the job\'s stdin, as UTF-8 (include "\\n" to end a line).',
  dataBase64: 'Raw bytes to write instead of text, base64.',
  close: "Close the job's stdin after this write.",
  afterOffset: "Read output past this byte offset: the last read's nextOffset (default 0).",
  waitMs: 'Wait up to this many milliseconds for new output or the exit (default 0, at most 30000).',
  signal: 'INT, TERM or KILL.'
}

// ── the Mac bridge (only when TEMP_CODE_MAC_TOKEN is set) ────────────
// Copies of src/shared/contract-macbridge.ts's MAC_TOOL_DESCRIPTIONS,
// macToolDescriptions and MAC_TOOL_PARAMS; macTools.test.ts keeps them equal.
const MAC_TOOL_DESCRIPTIONS = {
  mac_read_file:
    "Read a file on the user's Mac (this thread runs on a remote host; the Mac is where the user and their files are). Paths are absolute Mac paths, or start with ~ for the Mac's home. Folders the user shared with this host read at once (with full access, any path but keys and credentials); any other path waits for the user to allow it on the Mac, and may be denied.",
  mac_list_dir:
    "List a folder on the user's Mac: name, kind, size and modification time of each entry. Paths are absolute Mac paths, or start with ~ for the Mac's home. Folders the user shared read at once (with full access, any path but keys and credentials); others wait for the user's approval on the Mac. To link a file or folder there in your reply, name the computer in the address: [the report](file://macbook-pro/Users/me/report.pdf).",
  mac_fetch_file:
    "Copy a file from the user's Mac onto this host and get back the local path it landed at (inside this thread's .temp-code/attachments folder). Use it for files you need to work on here (up to 64 MiB). The same approval rules as mac_read_file.",
  mac_run:
    "Run a command on the user's Mac (for macOS-only tools: xcodebuild, osascript, open, security, …). Every command waits for the user to allow it on the Mac, showing them exactly the argv and cwd, and may be denied. Runs through the Mac's login shell with no stdin; the output streams into this call's row while it runs and comes back whole up to 4 MiB (past that, the first 1 MiB and the last 3 MiB). Prefer argv; use command only when you need shell syntax (pipes, globs). For a whole piece of Mac work (an Xcode build-and-test loop, the simulator), start a thread on the Mac instead: spawn_agent with environmentId \"mac\".",
  mac_write_file:
    "Write a file on the user's Mac (up to 8 MiB). Give the contents as text (a UTF-8 string, for source, config and other text files) or as dataBase64 (any bytes), exactly one of them. Paths are absolute Mac paths. mode create (the default) refuses a file that exists, overwrite replaces it atomically, append adds to its end. Folders the user shared with this host take writes at once when the user allows commands too; any other path, anything under ~/Library and the dotfiles in the Mac's home wait for the user to allow it on the Mac, and may be denied."
}
const MAC_TOOL_PARAMS = {
  path: "Absolute path on the Mac, or ~/… for the Mac's home, e.g. ~/Documents/report.pdf.",
  maxBytes: 'Read at most this many bytes (default 262144, at most 8388608).',
  argv: 'The command and its arguments, run as given with no shell parsing, e.g. ["xcrun", "simctl", "list"].',
  command: "A shell command line instead of argv, read by the Mac's login shell.",
  cwd: "Absolute working directory on the Mac, or ~/… (default: the Mac's home directory).",
  timeoutMs: 'Kill the command after this many milliseconds (default 120000, at most 1800000).',
  dataBase64: "The file's bytes, base64-encoded (at most 8 MiB decoded). Give this or text, not both.",
  text: "The file's contents as a UTF-8 string (at most 8 MiB once encoded). Give this or dataBase64, not both.",
  mode: 'create (default: fails if the file exists), overwrite, or append.',
  fileMode: 'Unix permission bits as a decimal number, e.g. 420 for 0644 (default: 0644 for a new file, unchanged for an existing one).',
  host: "Which of his computers to reach: its name or environment id. Leave it out for this thread's own Mac; another computer answers only once he lets this one in there."
}
/** The descriptions for one thread: the Mac's home named when the box knows it (TEMP_CODE_MAC_HOME). */
export function macToolDescriptions(home) {
  const note = !home
    ? ''
    : /^[A-Za-z]:\\/.test(home)
      ? ` This host is a Windows PC, not a Mac: paths are drive paths and its home is ${home} (~ means it: ~\\Desktop is ${home}\\Desktop). Commands run in Git Bash (cmd.exe without Git).`
      : ` The Mac's home is ${home} (~ means it: ~/Desktop is ${home}/Desktop).`
  return Object.fromEntries(Object.entries(MAC_TOOL_DESCRIPTIONS).map(([k, v]) => [k, v + note]))
}
const macPath = { type: 'string', description: MAC_TOOL_PARAMS.path }
const macHost = { type: 'string', description: MAC_TOOL_PARAMS.host }
/** The tools as this thread lists them: `host` only where it reaches another computer than its own Mac (`hosts`). */
export function macTools(home = MAC_HOME, hosts = MAC_HOSTS) {
  const d = macToolDescriptions(home)
  const where = hosts ? { host: macHost } : {}
  return [
    {
      name: 'mac_read_file',
      description: d.mac_read_file,
      inputSchema: {
        type: 'object',
        properties: { path: macPath, maxBytes: { type: 'integer', minimum: 1, maximum: 8388608, description: MAC_TOOL_PARAMS.maxBytes }, ...where },
        required: ['path']
      }
    },
    { name: 'mac_list_dir', description: d.mac_list_dir, inputSchema: { type: 'object', properties: { path: macPath, ...where }, required: ['path'] } },
    { name: 'mac_fetch_file', description: d.mac_fetch_file, inputSchema: { type: 'object', properties: { path: macPath, ...where }, required: ['path'] } },
    {
      name: 'mac_run',
      description: d.mac_run,
      inputSchema: {
        type: 'object',
        properties: {
          background: { type: 'boolean', description: MAC_JOB_TOOL_PARAMS.background },
          argv: { type: 'array', items: { type: 'string' }, minItems: 1, description: MAC_TOOL_PARAMS.argv },
          command: { type: 'string', description: MAC_TOOL_PARAMS.command },
          cwd: { type: 'string', description: MAC_TOOL_PARAMS.cwd },
          timeoutMs: { type: 'integer', minimum: 1000, maximum: 1800000, description: MAC_TOOL_PARAMS.timeoutMs },
          ...where
        }
      }
    },
    {
      name: 'mac_write_file',
      description: d.mac_write_file,
      inputSchema: {
        type: 'object',
        properties: {
          path: macPath,
          dataBase64: { type: 'string', description: MAC_TOOL_PARAMS.dataBase64 },
          text: { type: 'string', description: MAC_TOOL_PARAMS.text },
          mode: { type: 'string', enum: ['create', 'overwrite', 'append'], description: MAC_TOOL_PARAMS.mode },
          fileMode: { type: 'integer', minimum: 0, maximum: 511, description: MAC_TOOL_PARAMS.fileMode },
          ...where
        },
        required: ['path']
      }
    }
  ]
}
export const MAC_TOOLS = macTools()
const MAC_METHOD_FOR = {
  mac_read_file: 'mac.readFile',
  mac_list_dir: 'mac.listDir',
  mac_fetch_file: 'mac.fetchFile',
  mac_run: 'mac.run',
  mac_write_file: 'mac.writeFile'
}

const macJobId = { type: 'string', description: MAC_JOB_TOOL_PARAMS.jobId }
export const MAC_JOB_TOOLS = [
  {
    name: 'mac_job_write',
    description: MAC_JOB_TOOL_DESCRIPTIONS.mac_job_write,
    inputSchema: {
      type: 'object',
      properties: {
        jobId: macJobId,
        text: { type: 'string', description: MAC_JOB_TOOL_PARAMS.text },
        dataBase64: { type: 'string', description: MAC_JOB_TOOL_PARAMS.dataBase64 },
        close: { type: 'boolean', description: MAC_JOB_TOOL_PARAMS.close }
      },
      required: ['jobId']
    }
  },
  {
    name: 'mac_job_read',
    description: MAC_JOB_TOOL_DESCRIPTIONS.mac_job_read,
    inputSchema: {
      type: 'object',
      properties: {
        jobId: macJobId,
        afterOffset: { type: 'integer', minimum: 0, description: MAC_JOB_TOOL_PARAMS.afterOffset },
        waitMs: { type: 'integer', minimum: 0, maximum: 30000, description: MAC_JOB_TOOL_PARAMS.waitMs }
      },
      required: ['jobId']
    }
  },
  {
    name: 'mac_job_signal',
    description: MAC_JOB_TOOL_DESCRIPTIONS.mac_job_signal,
    inputSchema: {
      type: 'object',
      properties: {
        jobId: macJobId,
        signal: { type: 'string', enum: ['TERM', 'KILL', 'INT'], description: MAC_JOB_TOOL_PARAMS.signal }
      },
      required: ['jobId', 'signal']
    }
  }
]

/** One mac_job_* call as the box's mac.job* methods (macTools.ts runJobTool does the same for Claude). */
export async function runJobTool(name, args, call) {
  const jobId = args?.jobId
  if (name === 'mac_job_write') {
    const hasText = typeof args?.text === 'string'
    const hasData = typeof args?.dataBase64 === 'string'
    if (hasText && hasData) throw new Error('mac_job_write takes text or dataBase64, not both')
    if (!hasText && !hasData && args?.close !== true) throw new Error('mac_job_write needs text, dataBase64 or close: true')
    const out = { jobId }
    if (hasText || hasData) {
      const dataBase64 = hasText ? Buffer.from(args.text, 'utf8').toString('base64') : args.dataBase64
      Object.assign(out, await call('mac.jobWrite', { jobId, dataBase64 }))
    }
    if (args?.close === true) Object.assign(out, await call('mac.jobClose', { jobId }))
    return out
  }
  if (name === 'mac_job_read') {
    return call('mac.jobRead', {
      jobId,
      ...(args?.afterOffset !== undefined ? { afterOffset: args.afterOffset } : {}),
      ...(args?.waitMs !== undefined ? { waitMs: args.waitMs } : {})
    })
  }
  if (name === 'mac_job_signal') return call('mac.jobSignal', { jobId, signal: args?.signal })
  throw new Error(`unknown tool: ${name}`)
}

// ── the add-on registry (src/main/server/addons/tools.ts) ────────────
// Copies of src/shared/addons.ts's tool words; app-bridge.test.ts keeps them equal.
const ADDON_LIST_DESCRIPTION =
  "List the add-ons this thread can use: each one's name, where it applies, what it runs or reaches, its state on this host, how many tools it has, what its grant lacks and the next step to make it work. An add-on's tools are named `<add-on>__<tool>`."
const ADDON_ADD_DESCRIPTION =
  'Add an MCP server as an add-on that every thread in its scope can use, or replace the one of the same name. A person with an admin key approves it on a card first, since a stdio command runs as them on every host that starts it. Never put a secret in `command`, `args` or `url`: name the variable in `env` (stdio) or the header in `headers` (http), then addon_key asks the person for its value; with `auth: "oauth"` call addon_sign_in instead. addon_recipe has the steps for known servers (Slack). Scope defaults to this thread\'s workspace.'
const ADDON_ADD_PARAMS = {
  name: 'Lowercase letters, digits and dashes, at most 20 characters; every tool name starts with it (`github__create_issue`).',
  description: 'One line on what it is for; tool search and the Add-ons page show it.',
  transport: 'stdio: the app runs `command` with `args` on each host. http: the app connects to `url`.',
  command: 'stdio: the program to run, e.g. `npx`.',
  args: 'stdio: its arguments, e.g. ["-y", "@modelcontextprotocol/server-github"]. No secrets.',
  env: "stdio: names of the variables it needs, e.g. [\"GITHUB_TOKEN\"]. Their values live in the add-on's grant, never here.",
  tokenEnv: "stdio with auth oauth: the variable that gets the sign-in's access token.",
  url: "http: the server's address; https, or plain http only to this machine.",
  headers: "http: names of the headers it needs, e.g. [\"X-Api-Key\"]. Their values live in the add-on's grant.",
  auth: 'none (default); fields: the person enters the values env or headers name (addon_key); oauth: the person signs in on the Mac (addon_sign_in).',
  scope: "workspace (default): threads in this thread's workspace. global: every thread.",
  platforms: 'Hosts it runs on when it needs one kind: ["darwin"] for Macs, ["linux"]. Default: every host.',
  clientId: 'http with auth oauth, for a server that lets no app register (Slack): the client ID of the app the person registered there. Public; never a client secret.',
  clientPort: 'With clientId: the port of the redirect the app was registered with, http://localhost:<port>/callback. Default 3118.',
  clientHost: "With clientId: the redirect's host, localhost (default) or 127.0.0.1.",
  scopes: 'With clientId: the scopes to ask for, e.g. ["chat:write"]. Default: those the server lists.'
}
const ADDON_REMOVE_DESCRIPTION =
  'Remove an add-on by name. Removing one that a person added or last changed asks them first. Its grant goes with it.'
const ADDON_REMOVE_PARAMS = {
  name: "The add-on's name.",
  scope: "workspace (default): the one in this thread's workspace. global: the one every thread sees."
}
const ADDON_SIGN_IN_DESCRIPTION =
  'Sign in to an add-on with `auth: "oauth"`: opens the sign-in page in the person\'s browser on the Mac and waits for them to finish there (you never click it). Answers signed in with its tool count, still waiting (call again to keep waiting; no second page opens), or the failure line. A person approves the first call.'
const ADDON_SIGN_IN_PARAMS = {
  name: "The add-on's name.",
  scope: "workspace: the one in this thread's workspace. global: the one every thread sees. Default: the workspace's, else the global one.",
  cancel: 'true: cancel the sign-in this thread started.'
}
const ADDON_KEY_DESCRIPTION =
  "Ask the person for one of an add-on's values (a key or token its `env` or `headers` names) on a card with a secret field. The value goes straight into the add-on's grant; you never see it. Answers whether it is set."
const ADDON_KEY_PARAMS = {
  name: "The add-on's name.",
  key: "The value's name as the add-on names it, e.g. SLACK_TOKEN.",
  scope: ADDON_SIGN_IN_PARAMS.scope
}
const ADDON_EDIT_DESCRIPTION =
  'Turn an add-on off or on, rename it, or move it between this workspace and every workspace. Its grant stays with it. A person approves it first.'
const ADDON_EDIT_PARAMS = {
  name: "The add-on's name.",
  scope: ADDON_SIGN_IN_PARAMS.scope,
  enabled: 'false: turn it off; true: turn it on.',
  newName: 'Its new name: lowercase letters, digits and dashes, at most 20 characters.',
  moveTo: "workspace: move it to this thread's workspace. global: to every workspace."
}
const ADDON_RECIPE_DESCRIPTION = 'Set-up steps for a known MCP server, as addon_add values and what the person does. With no name, the servers it knows.'
const ADDON_RECIPE_PARAMS = {
  name: 'The server, e.g. slack.'
}
const ADDON_FIND_DESCRIPTION =
  "Find add-on tools by words in their names and descriptions. Answers up to ten, each with its name and input schema, ready for addon_call. With no query, every add-on's tools by name."
const ADDON_FIND_PARAMS = {
  query: 'Words to look for in tool names and descriptions.',
  addon: "Only this add-on's tools."
}
const ADDON_CALL_DESCRIPTION =
  "Run one add-on tool by the name addon_find gave (`<add-on>__<tool>`) with its arguments. It follows this thread's permission: a tool that changes things may ask the person first."
const ADDON_CALL_PARAMS = {
  tool: "The tool's name as addon_find gave it: `<add-on>__<tool>`.",
  arguments: "The tool's arguments, matching its input schema."
}
const str = (description) => ({ type: 'string', description })
const strs = (description) => ({ type: 'array', items: { type: 'string' }, description })
const scopeParam = (description) => ({ type: 'string', enum: ['workspace', 'global'], description })
/** addon_list, addon_add, addon_remove, addon_sign_in, addon_key, addon_edit and addon_recipe: listed on every thread. */
export const ADDON_TOOLS = [
  { name: 'addon_list', description: ADDON_LIST_DESCRIPTION, inputSchema: { type: 'object', properties: {} } },
  {
    name: 'addon_add',
    description: ADDON_ADD_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        name: str(ADDON_ADD_PARAMS.name),
        description: str(ADDON_ADD_PARAMS.description),
        transport: { type: 'string', enum: ['stdio', 'http'], description: ADDON_ADD_PARAMS.transport },
        command: str(ADDON_ADD_PARAMS.command),
        args: strs(ADDON_ADD_PARAMS.args),
        env: strs(ADDON_ADD_PARAMS.env),
        tokenEnv: str(ADDON_ADD_PARAMS.tokenEnv),
        url: str(ADDON_ADD_PARAMS.url),
        headers: strs(ADDON_ADD_PARAMS.headers),
        auth: { type: 'string', enum: ['none', 'fields', 'oauth'], description: ADDON_ADD_PARAMS.auth },
        scope: scopeParam(ADDON_ADD_PARAMS.scope),
        platforms: { type: 'array', items: { type: 'string', enum: ['darwin', 'linux'] }, description: ADDON_ADD_PARAMS.platforms },
        clientId: str(ADDON_ADD_PARAMS.clientId),
        clientPort: { type: 'integer', description: ADDON_ADD_PARAMS.clientPort },
        clientHost: { type: 'string', enum: ['localhost', '127.0.0.1'], description: ADDON_ADD_PARAMS.clientHost },
        scopes: strs(ADDON_ADD_PARAMS.scopes)
      },
      required: ['name', 'transport']
    }
  },
  {
    name: 'addon_remove',
    description: ADDON_REMOVE_DESCRIPTION,
    inputSchema: { type: 'object', properties: { name: str(ADDON_REMOVE_PARAMS.name), scope: scopeParam(ADDON_REMOVE_PARAMS.scope) }, required: ['name'] }
  },
  {
    name: 'addon_sign_in',
    description: ADDON_SIGN_IN_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        name: str(ADDON_SIGN_IN_PARAMS.name),
        scope: scopeParam(ADDON_SIGN_IN_PARAMS.scope),
        cancel: { type: 'boolean', description: ADDON_SIGN_IN_PARAMS.cancel }
      },
      required: ['name']
    }
  },
  {
    name: 'addon_key',
    description: ADDON_KEY_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: { name: str(ADDON_KEY_PARAMS.name), key: str(ADDON_KEY_PARAMS.key), scope: scopeParam(ADDON_KEY_PARAMS.scope) },
      required: ['name', 'key']
    }
  },
  {
    name: 'addon_edit',
    description: ADDON_EDIT_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        name: str(ADDON_EDIT_PARAMS.name),
        scope: scopeParam(ADDON_EDIT_PARAMS.scope),
        enabled: { type: 'boolean', description: ADDON_EDIT_PARAMS.enabled },
        newName: str(ADDON_EDIT_PARAMS.newName),
        moveTo: scopeParam(ADDON_EDIT_PARAMS.moveTo)
      },
      required: ['name']
    }
  },
  { name: 'addon_recipe', description: ADDON_RECIPE_DESCRIPTION, inputSchema: { type: 'object', properties: { name: str(ADDON_RECIPE_PARAMS.name) } } }
]
/** addon_find and addon_call: only while the thread's scope holds an enabled add-on (TEMP_CODE_ADDONS). */
export const ADDON_CALL_TOOLS = [
  {
    name: 'addon_find',
    description: ADDON_FIND_DESCRIPTION,
    inputSchema: { type: 'object', properties: { query: str(ADDON_FIND_PARAMS.query), addon: str(ADDON_FIND_PARAMS.addon) } }
  },
  {
    name: 'addon_call',
    description: ADDON_CALL_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: { tool: str(ADDON_CALL_PARAMS.tool), arguments: { type: 'object', description: ADDON_CALL_PARAMS.arguments } },
      required: ['tool']
    }
  }
]

/** The code tools a Work thread is not listed (apptools.ts WORK_HIDDEN_METHODS on the app's side). */
export const WORK_HIDDEN = new Set(['merge_branch', 'report_findings', 'batch_gate', 'deploy_watch', 'batch_rules', 'move_thread', 'review_request', 'review_read'])

/** What a job's thread is listed only where he started it as a master (apptools.ts batchToolsFor). */
const WHOLE_MASTER_TOOLS = new Set(['batch_gate', 'deploy_watch', 'move_thread'])

/**
 * The one rule for what is kept from a job's thread, in the job (`work`) or in a repo of it (`marked`): the list leaves
 * these out (`listFor`), and a call is refused by asking that same list (`notListed`). What each flag says is the app's
 * (apptools.ts workScopeEnv), whose own check of each call agrees (work/apptools.test.ts holds the two together).
 */
function withheld(name, { work, marked, master, mayPin, reviewer, opened, whole, reviews }) {
  if (!work && !marked) return false
  // No job's thread is started again from the box's copy yet (startAgain.ts).
  if (name === 'restart_elsewhere') return true
  if (WHOLE_MASTER_TOOLS.has(name)) return !whole
  if (REVIEW_ASK.has(name)) return !reviews
  if (marked || !WORK_HIDDEN.has(name)) return false
  if (name === 'batch_rules') return !master && !mayPin
  if (name === 'report_findings') return !reviewer
  return !opened || reviewer
}

/** Whether a call names a code tool this job's thread is not listed: the list itself answers. */
const notListed = (name, list) => (list.work || list.marked) && WORK_HIDDEN.has(name) && !listFor(list).some((t) => t.name === name)

/**
 * A batch's tools (apptools.ts batchToolsFor): listed to a master (TEMP_CODE_MASTER) and to a chat that may pin
 * itself by starting a thread (TEMP_CODE_MAY_PIN, orchestration.ts chatPinsItself: a code chat, and a Work chat, which is
 * listed what a Work master is), whose pin lands mid-turn; no other
 * thread pays for them. A thread pinned later hears it and gets them at its next harness (sessions.ts heardPin, pinMoved).
 */
export const BATCH_TOOLS = [
  {
    // A copy of src/shared/contract-askList.ts's NOTE_ASKS_DESCRIPTION and
    // NOTE_ASKS_PARAMS; app-bridge.test.ts keeps them equal. The items are
    // loose on purpose: the app checks them (readNoteAsks). Listed with the
    // batch's tools: the threads that take his notes.
    name: 'note_asks',
    description:
      "Keep the person's list of what they asked for (their Asks page). `asks` records what their message asks for, one short line each; `moves` says where an ask of this workspace stands. With neither, it lists this workspace's asks and their ids. The app marks an ask landed when its thread's branch lands, and shipped when the batch releases.",
    inputSchema: {
      type: 'object',
      properties: {
        asks: { type: 'array', items: { type: 'object' }, description: "Each: `words` (one short line, theirs), `said` (their exact words), `id` (the ask it repeats), `picture` (a file of yours that shows it)." },
        moves: { type: 'array', items: { type: 'object' }, description: "Each: `id`, `state` (heard, building, review, or dropped: a proposal they confirm), `why` (dropped), `score` (a review, 0 to 10), `thread` (who has it now), `picture` (the proof)." }
      }
    }
  },
  {
    // A copy of src/shared/gate.ts's BATCH_GATE_TOOL_DESCRIPTION and BATCH_GATE_PARAMS; app-bridge.test.ts keeps them equal.
    name: 'batch_gate',
    description:
      "Run the batch's gate once now on the merged tree, then its release. Master threads only, after children landed through merge_branch (unlanded ones are left out). The gate (`bun run gate --tier commit`) waits in the host's gate queue; when green, the release train tags release-N. It answers at once: end your turn, and a <batch-report> says how it ended (\"passed in 4m 12s, release-N tagged\", or \"FAILED at <step>\" with the log tail: fix on a child branch, land it, call again). A call while it runs answers where it stands. Refused when your steps name no gate.",
    inputSchema: {
      type: 'object',
      properties: {
        notes: { type: 'string', description: "The release's one-line notes. Defaults to this thread's title followed by the landed children's commit subjects." },
        release: { type: 'boolean', description: 'Tag the release after a green gate. Default true; false runs the gate alone.' },
        project: { type: 'string', description: "Another project this batch landed in, by name: its own ship steps' gate and release, in its checkout." }
      }
    }
  },
  {
    // A copy of src/shared/gate.ts's DEPLOY_WATCH_TOOL_DESCRIPTION; app-bridge.test.ts keeps them equal.
    name: 'deploy_watch',
    description:
      "Instead of polling host.deployStatus: answers at once where the box's deploy stands, and while one runs a <batch-report> tells you how it ended, across its restart too. Master threads only; call it once the deploy starts, then end your turn.",
    inputSchema: { type: 'object', properties: {} }
  },
  {
    // A copy of src/shared/gate.ts's BATCH_RULES_TOOL_DESCRIPTION and BATCH_RULES_PARAMS; app-bridge.test.ts keeps them equal.
    name: 'batch_rules',
    description:
      "Read or set what the app does when every thread of your batch is done. Master only. With no field it answers the rules as they stand; with fields it sets those and keeps the rest. Set them when you open a batch and say them to the person in one line. `steps` is the whole list, in order: land, gate, release, publish, deploy, and `shell` steps of your own (`run` in `cwd`, default the project checkout; exit 0 passes). Default: land, gate, release. They run in order on the host's gate queue when the last thread is done; one that errored or stopped blocks the end, a red step stops the rest, and you are told; a new landing runs them again. A master's playbook('ending') has the full account.",
    inputSchema: {
      type: 'object',
      properties: {
        land: { type: 'string', enum: ['as-they-finish', 'all-at-once'], description: "as-they-finish: merge_branch fast-forwards each thread's branch as it lands. all-at-once: merge_branch answers HELD and records the branch; the app merges them in landing order at the end." },
        steps: {
          type: 'array',
          description: "The whole list in order. Each: { id (unique, letters/digits/dots/dashes), name (what the board shows), kind: land | gate | release | publish | deploy | shell, run (shell only: the command line), cwd (shell only: default the project checkout), when: all-done (default) | each-landing (shell only: run again after every landing) }. One step per built-in kind; a list without a land step gets one at the front.",
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              kind: { type: 'string', enum: ['land', 'gate', 'release', 'publish', 'deploy', 'shell'] },
              run: { type: 'string' },
              cwd: { type: 'string' },
              when: { type: 'string', enum: ['all-done', 'each-landing'] }
            },
            required: ['id', 'name', 'kind']
          }
        },
        then: { type: 'string', enum: ['notify', 'archive-children'], description: "notify: a notice row on this thread and a wake. archive-children: the same, and every done thread of the batch archived." },
        summary: { type: 'string', description: "One line in your words, e.g. \"Land all seven, gate once, release, then tell me\"." },
        startAgainAfter: { type: ['integer', 'null'], description: "Minutes (10 to 1440) a thread's computer may stay offline before the app starts it again elsewhere by itself, as restart_elsewhere does; null turns it off (the default). Set it only when he asks." },
        standing: { type: 'object', description: "His standing rules; the app gives them to every batch thread, never copy them into a brief: { recipe: { planner|implementer|prototype|research|computer: { model, reasoning, context1m, provider? } }, review: { opus, sol: pass scores 0-10, rounds, recipe?: a kind of review he keeps (Council, Screens, ...), start?: rest|asked } (rounds 0: no reviews), tests: touched|suite, ask: never|interview, lines: [his words] }. Omitted fields and review parts stay; null lets a field follow the master above, or the default. Record a rule he states for the batch and say it back." }
      }
    }
  },
  {
    // A copy of src/shared/gate.ts's ADOPT_THREAD_TOOL_DESCRIPTION and ADOPT_THREAD_PARAMS; app-bridge.test.ts keeps them equal.
    name: 'adopt_thread',
    description:
      "Bring an existing root thread of this host into your batch: it takes your id as its master, and you as its starter when it had none, so its settles reach you and it counts toward the batch's end. Refused for a master thread, a subagent, an archived thread or a thread of another batch.",
    inputSchema: {
      type: 'object',
      properties: {
        threadId: { type: 'string', description: "The thread to adopt (app_list_threads shows ids)." }
      },
      required: ['threadId']
    }
  },
  {
    // A copy of src/shared/gate.ts's RESTART_ELSEWHERE_TOOL_DESCRIPTION and RESTART_ELSEWHERE_PARAMS; app-bridge.test.ts keeps them equal.
    name: 'restart_elsewhere',
    description:
      "Start a thread of your batch again on another computer when its own has been offline 10 minutes or more. The new thread starts from the work the box kept at its last settle, uncommitted changes included, with its notes and brief; the old one leaves your batch and stops when its computer is back, its unsent work saved as a patch. Only a master may call it. Minutes since that settle are lost.",
    inputSchema: {
      type: 'object',
      properties: {
        threadId: { type: 'string', description: 'The thread to start again, as `<host>:<id>`.' },
        environmentId: { type: 'string', description: 'Where: a host id, or `any` (default) for placement by need, his order and what is open.' }
      },
      required: ['threadId']
    }
  },
  {
    // A copy of src/shared/gate.ts's MOVE_THREAD_TOOL_DESCRIPTION and MOVE_THREAD_PARAMS; app-bridge.test.ts keeps them equal.
    name: 'move_thread',
    description:
      'Move a thread of your batch, at rest, with its branch and changes to another of his computers; it stays in your batch.',
    inputSchema: {
      type: 'object',
      properties: {
        threadId: { type: 'string', description: 'Its id; `<host>:<id>` on another host.' },
        to: { type: 'string', description: "The computer's id, from list_hosts." },
        endJobs: { type: 'boolean', description: 'true: move one that watches background jobs too; they end, and it is told which, to start them again there.' }
      },
      required: ['threadId', 'to']
    }
  },
  {
    // A copy of src/shared/gate.ts's ARCHIVE_THREADS_TOOL_DESCRIPTION and ARCHIVE_THREADS_PARAMS; app-bridge.test.ts keeps them equal.
    name: 'archive_threads',
    description:
      "Archive threads of your batch: they leave the board and the batch (a running one stops first, a queued one never starts) and stay restorable from the archive. Only a master thread may call it. Pass `which` (done: the finished ones; all: every one) or `threadIds` (batch threads by id, `<host>:<id>` on another host), not both. You cannot delete a thread: deleting is the person's, from the board or the rail; archive instead.",
    inputSchema: {
      type: 'object',
      properties: {
        which: { type: 'string', enum: ['done', 'all'], description: 'done: every finished thread of the batch (done, or idle after a completed turn). all: every thread of the batch.' },
        threadIds: { type: 'array', items: { type: 'string' }, description: 'Batch threads to archive by id (list_agents shows them); a thread on another host goes by `<host>:<id>`.' }
      }
    }
  }
]

/** One thread of a run plan: the fields a master names most. The host takes every field of src/shared/contract-runplan.ts
 *  `PlanThreadArgSchema` (needs, role, projectId, workspaceId, linkedTask, planPath, seedThreadIds, master, …); the
 *  listing names these to keep a master's first request small (src/shared/promptBudget.ts). */
const PLAN_THREAD_ITEM = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    threadType: { type: 'string' },
    round: { type: 'string' },
    brief: { type: 'string' },
    briefPath: { type: 'string' },
    model: { type: 'string' },
    reasoning: { type: 'string' },
    review: { type: 'object' },
    computer: { type: 'string' },
    after: { type: 'array', items: { type: 'string' } },
    minutes: { type: 'number' }
  },
  required: ['title']
}

/** The tools listed only to a thread that is a master when its harness starts (TEMP_CODE_MASTER). */
export const MASTER_TOOLS = [
  {
    // A copy of src/shared/gate.ts's NEEDS_YOU_TOOL_DESCRIPTION and NEEDS_YOU_PARAMS; app-bridge.test.ts keeps them equal.
    name: 'needs_you',
    description:
      "Master only. Own each act only he can do. Use title to raise (five max), check when possible, clear as soon as met or moot and all by batch end. No args lists. Never for work you can do, nor a question or choice: decide those; a rule to ask him nothing holds.",
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'What he must do, 60 characters at most, starting with the verb: "Enter the code Apple sent to your phone".' },
        detail: { type: 'string', description: 'Where or by when, 80 characters at most.' },
        expiresInMinutes: { type: 'number', description: 'Drop the item on its own after this many minutes (a code that lapses).' },
        check: { type: 'string', minLength: 1, maxLength: 1024, description: 'Cheap read-only shell command in this folder every minute. Exit 0 clears. Unfenced full access only.' },
        clear: { type: 'string', description: 'The id of an item to clear, as the raise answered it.' }
      }
    }
  },
  {
    // A copy of src/shared/playbook/tool.ts's PLAYBOOK_TOOL_DESCRIPTION and PLAYBOOK_PARAMS; app-bridge.test.ts keeps them equal.
    name: 'playbook',
    description:
      'Master only. One chapter of your playbook: the full account of one moment of a batch. Your prompt lists the chapters and when to open each; no chapter answers the list.',
    inputSchema: {
      type: 'object',
      properties: {
        chapter: { type: 'string', maxLength: 200, description: 'The chapter to read, e.g. "rounds".' }
      }
    }
  },
  {
    // A copy of src/shared/contract-eta.ts's PLAN_THREADS_DESCRIPTION and PLAN_THREADS_PARAMS, and of the shape in
    // src/shared/contract-runplan.ts (PLAN_THREADS_SHAPE); app-bridge.test.ts keeps them equal.
    name: 'plan_threads',
    description:
      'Master only. Your run plan: threads in rounds, each with a brief, and its model, review or computer where your rules differ. Filed, it begins by itself; where he asks first, you start it once he says go. The host starts them in order and tells you their ids. Titles with no brief only list what is coming.',
    inputSchema: {
      type: 'object',
      properties: {
        basedOn: { type: 'integer', description: 'The rev you last read.' },
        threads: {
          type: 'array',
          description: 'The whole plan. Each: title, threadType, brief or briefPath, and where your rules differ: round, model, reasoning, review, computer, after (ids or titles), minutes.',
          // PLAN_THREADS_MAX (src/shared/runPlan.ts), as the claude tool and the RPC schema hold it.
          maxItems: 200,
          items: PLAN_THREAD_ITEM
        },
        rounds: {
          type: 'array',
          description: 'With threads, in order: {id, name, begins: landed|rest|press}.',
          maxItems: 12,
          items: { type: 'object' }
        },
        changes: {
          type: 'array',
          description: 'In place of threads, by id: {op: add|drop|set|move|addRound|setRound|dropRound|start|hold|release, id, thread, round, before, name, begins}. start: a round or thread now; with no id, all that waits. hold keeps one back, release lets it go.',
          items: { type: 'object', required: ['op'] }
        },
        end: { type: 'object', description: 'End steps, as batch_rules takes them.' },
        note: { type: 'string', description: 'Why this shape, in one line.' },
        atOnce: { type: 'integer', description: 'Most plan threads live at once.' },
        ifLimited: { type: 'object', description: 'The model to use when one is out.' }
      }
    }
  }
]

/** The tools listed only to a prototype thread (TEMP_CODE_PROTOTYPE): copies of src/shared/looks.ts's descriptions and params; app-bridge.test.ts keeps them equal. */
export const PROTOTYPE_TOOLS = [
  {
    name: 'pin_look',
    description:
      "Pin one look of your prototype: it shows beside this thread's chat, where the person compares the looks and picks one. Prototype threads only. Give a picture (a file, or a page as html), a live address, or both. A look pinned again under the same title in the same round replaces the first. A look you did not pin was not shown.",
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'What the look is called, 60 characters at most: "Two modes".' },
        note: { type: 'string', description: 'One line on what sets it apart from the others, 140 characters at most.' },
        picture: { type: 'string', description: 'Absolute path of a picture of the look on this host (png, jpg, webp or gif); the app keeps its own copy.' },
        html: { type: 'string', description: 'In place of picture, where no file exists: the look as one self-contained HTML document. The app draws it 1280px wide (its first 4,000px) and keeps that picture and the page.' },
        url: { type: 'string', description: 'The look running live: an http(s) address on this host, such as a dev server page. It reaches his Mac as the dev server does.' },
        branch: { type: 'string', description: "The scratch branch that holds this look's code. Kept for the looks that follow until you name another." },
        round: { type: 'number', description: 'The round this look belongs to: the newest when left out. The next number starts a round ("round 2 mocks": round 2 on each of its looks); earlier rounds stay.' }
      },
      required: ['title', 'note']
    }
  },
  {
    name: 'build_look',
    description:
      'Start the implementation thread that builds the look the person picked, seeded with that look, its branch and his notes in this thread; its master is told which look won. Prototype threads only, and only on his word ("build B"): never pick for him.',
    inputSchema: {
      type: 'object',
      properties: {
        look: { type: 'string', description: 'The look he picked: its letter in the newest round ("B"), its title, or its id.' },
        notes: { type: 'string', description: 'What he said about the pick that the build must know, in his words (optional).' }
      },
      required: ['look']
    }
  }
]

/**
 * The question card for a harness with no ask of its own (TEMP_CODE_ASK; apptools.ts asksThroughBridge): AskUserQuestion's
 * shape, answered through the registry's question path (sessions.ts askQuestions). The call holds until he answers.
 */
export const ASK_TOOLS = [
  {
    name: 'ask_user_question',
    description:
      'Ask the user one to four questions, each with two to four options, and wait: each is a card they answer in the app, and their answers are the result. End the label of the option you recommend, listed first, with "(Recommended)". Headers are 12 characters at most. They may type their own answer.',
    inputSchema: {
      type: 'object',
      properties: {
        questions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              question: { type: 'string' },
              header: { type: 'string' },
              options: {
                type: 'array',
                items: { type: 'object', properties: { label: { type: 'string' }, description: { type: 'string' } }, required: ['label', 'description'] }
              },
              multiSelect: { type: 'boolean' }
            },
            required: ['question', 'header', 'options', 'multiSelect']
          }
        }
      },
      required: ['questions']
    }
  }
]

/** A review seat's one tool (src/shared/reviewTools.ts). */
export const REVIEW_SEAT_TOOLS = [
  {
    name: 'report_review',
    description: 'Your whole review, once, when you are done: your score out of 10, one line, every finding, and what you checked and could not. Only this call counts; prose in your reply is not read.',
    inputSchema: {
      type: 'object',
      properties: {
        score: { type: 'number', minimum: 0, maximum: 10, description: 'Your exact score out of 10 for whether the change is ready to land.' },
        said: { type: 'string', description: 'One line on the change.' },
        findings: {
          type: 'array',
          maxItems: 40,
          description: 'Every finding, most severe first; empty when the change is sound.',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['must', 'should'], description: 'must: it may not land without the fix; should: it would be better.' },
              title: { type: 'string', description: 'The finding in one sentence.' },
              body: { type: 'string', description: 'What is wrong and how it goes wrong.' },
              fix: { type: 'string', description: 'What to do about it, in a line.' },
              file: { type: 'string', description: 'Repo-relative path of the file it is in.' },
              line: { type: 'integer', description: '1-indexed line it anchors to.' },
              category: { type: 'string', description: 'correctness, security, his-rule, look, words, tests, docs, speed, scope, or your own word.' }
            },
            required: ['kind', 'title', 'body']
          }
        },
        checked: { type: 'array', items: { type: 'string' }, description: 'What you verified.' },
        unchecked: { type: 'array', items: { type: 'string' }, description: 'What you could not verify.' },
        earlier: {
          type: 'array',
          description: 'A second look: your word on each earlier finding still open (fixed, open, or withdrawn for one you raised).',
          items: {
            type: 'object',
            properties: { id: { type: 'string' }, state: { type: 'string', enum: ['fixed', 'open', 'withdrawn'] }, note: { type: 'string' } },
            required: ['id', 'state']
          }
        }
      },
      required: ['said', 'findings']
    }
  }
]

/** The review tools a reviewer of either kind is not listed: it does not ask for reviews. */
const REVIEW_ASK = new Set(['review_request', 'review_read'])

/**
 * The tools this thread lists: the batch's to a master and a chat that may pin itself, report_findings to a reviewer,
 * the add-on finder only with add-ons in scope, the Mac's only while its bridge is on, no code tool for a Work thread.
 * Every variant is held to the bridge budgets (promptBudget.test.ts).
 */
export function listedTools(macToken = MAC_TOKEN, addons = ADDONS, work = WORK_SCOPE, linked = LINKED, master = MASTER, marked = MARKED_SCOPE, prototype = PROTOTYPE, mayPin = MAY_PIN, reviewer = REVIEWER, ask = ASK, propose = true, seat = REVIEW_SEAT, trial = TRIAL, whole = false, reviews = false, opened = false) {
  // A review seat reads and reports: nothing else is listed to it, and the app refuses it every other call (apptools.ts).
  if (seat) return REVIEW_SEAT_TOOLS
  return listFor({ tools: TOOLS, macTools: MAC_TOOLS, macToken, addons, work, linked, master, marked, prototype, mayPin, reviewer, ask, opened, propose, trial, whole, reviews })
}

/** listedTools over a thread's own tool table and Mac tools (bridgeFor). */
function listFor({ tools: table, macTools: mac, macToken, addons, work, linked, master, marked, prototype, mayPin, reviewer, ask, opened, propose, seat, trial, whole, reviews }) {
  if (seat) return REVIEW_SEAT_TOOLS
  const tools = [
    ...table.filter((t) => ((propose && !work && !marked) || t.name !== 'links_propose') && (linked || t.name !== 'app_linked_workspaces') && (reviewer || t.name !== 'report_findings') && !(reviewer && REVIEW_ASK.has(t.name))),
    ...(ask ? ASK_TOOLS : []),
    ...(master || mayPin ? BATCH_TOOLS : []),
    ...(master ? MASTER_TOOLS : []),
    ...(prototype ? PROTOTYPE_TOOLS : []),
    ...ADDON_TOOLS,
    ...(addons ? ADDON_CALL_TOOLS : []),
    ...(macToken ? [...mac, ...MAC_JOB_TOOLS] : [])
  ]
  if (work && master && linked) {
    const at = tools.findIndex((t) => t.name === 'app_start_thread')
    if (at !== -1) {
      const tool = tools[at]
      const linkedTask = {
        type: 'object',
        description: 'Only for a master in the job itself. Use the chosen workspace and host. Repeat the same operation to check it.',
        properties: { oneDocket: { type: 'boolean', enum: [true] }, operationId: { type: 'string' }, taskId: { type: 'string' } },
        required: ['oneDocket', 'operationId', 'taskId'],
        additionalProperties: false
      }
      tools[at] = { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...tool.inputSchema.properties, linkedTask } } }
    }
  }
  if (trial) return tools.filter((t) => TRIAL_TOOLS.has(t.name))
  return tools.filter((t) => !withheld(t.name, { work, marked, master, mayPin, reviewer, opened, whole, reviews }))
}

/** One Work tool as MCP lists it: the app's name, words and input schema, and its read-only word as an annotation. */
export function workListing(tool) {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    ...(tool.readOnly ? { annotations: { readOnlyHint: true } } : {})
  }
}

/** A Work tool's or an add-on's answer is MCP's own result shape: its words, pictures and error. */
export function mcpResult(result) {
  return { content: Array.isArray(result?.content) ? result.content : [], ...(result?.isError ? { isError: true } : {}) }
}

/**
 * Any tool's answer as the harness is given it: never with `structuredContent`. Codex shows the model that in place of
 * the words and the pictures, and Muse and Antigravity never show it, so the app has already made the words say
 * everything it holds (src/shared/toolAnswer.ts).
 */
export function shownResult({ structuredContent: _data, ...result }) {
  return result
}

export const METHOD_FOR = {
  app_list_threads: 'app.listThreads',
  links_propose: 'app.linksPropose',
  app_linked_workspaces: 'app.linkedWorkspaces',
  app_read_thread: 'app.readThread',
  app_start_thread: 'app.startThread',
  plan_complete: 'app.planComplete',
  spawn_agent: 'app.spawnAgent',
  send_to_agent: 'app.sendToAgent',
  check_agent: 'app.checkAgent',
  wait_for_agent: 'app.waitForAgent',
  answer_agent: 'app.answerAgent',
  interrupt_agent: 'app.interruptAgent',
  list_agents: 'app.listAgents',
  list_hosts: 'app.listHosts',
  list_limits: 'app.listLimits',
  html_preview: 'app.htmlPreview',
  html_render: 'app.htmlRender',
  page_guide: 'app.pageGuide',
  cite_source: 'app.citeSource',
  update_notes: 'app.updateNotes',
  post_status: 'app.postStatus',
  note_decision: 'app.noteDecision',
  note_asks: 'app.noteAsks',
  plan_threads: 'app.planThreads',
  merge_branch: 'app.mergeBranch',
  report_findings: 'app.reportFindings',
  review_request: 'app.reviewRequest',
  review_read: 'app.reviewRead',
  report_review: 'app.reportReview',
  batch_gate: 'app.batchGate',
  deploy_watch: 'app.deployWatch',
  batch_rules: 'app.batchRules',
  adopt_thread: 'app.adoptThread',
  archive_threads: 'app.archiveThreads',
  restart_elsewhere: 'app.restartElsewhere',
  move_thread: 'app.moveThread',
  needs_you: 'app.needsYou',
  playbook: 'app.playbook',
  pin_look: 'app.pinLook',
  build_look: 'app.buildLook',
  resource_file: 'app.resource',
  resources_list: 'app.resource',
  resource_read: 'app.resource',
  board_edit: 'app.resource',
  pictures_edit: 'app.resource',
  skill_list: 'app.skillList',
  skill_write: 'app.skillWrite',
  skill_remove: 'app.skillRemove',
  addon_list: 'app.addonList',
  addon_add: 'app.addonAdd',
  addon_remove: 'app.addonRemove',
  addon_sign_in: 'app.addonSignIn',
  addon_key: 'app.addonKey',
  addon_edit: 'app.addonEdit',
  addon_recipe: 'app.addonRecipe',
  addon_find: 'app.addonFind',
  addon_call: 'app.addonCall'
}

/** A tool call's MCP result: addon_call passes the downstream result's words; computer calls keep isError beside their content. */
export function toolResult(name, result) {
  if (name === 'addon_call' && result && typeof result === 'object' && Array.isArray(result.content)) {
    return mcpResult(result)
  }
  if (name.startsWith('computer_')) {
    return { content: toolContent(name, result), isError: result.isError }
  }
  return { content: toolContent(name, result) }
}

/** Tools whose answer may wait on the person's card (requestApproval's own five minutes) or a long downstream call (addon_call, the host's own deadline): no client deadline, or a late Allow would still write after the bridge answered a failure. */
const WAITS_ON_A_CARD = new Set(['skill_write', 'skill_remove', 'addon_add', 'addon_remove', 'addon_sign_in', 'addon_key', 'addon_edit', 'addon_call'])

/** The MCP content parts a tool result turns into (computer pictures and the preview's PNG ride as images). */
export function toolContent(name, result) {
  if (name.startsWith('computer_')) {
    return [
      { type: 'text', text: result.text },
      ...result.images.map(({ data, mimeType }) => ({ type: 'image', data, mimeType }))
    ]
  }
  if (name === 'html_preview' && result && typeof result === 'object' && typeof result.png === 'string') {
    const { png, ...metrics } = result
    return [
      { type: 'text', text: JSON.stringify(metrics) },
      { type: 'image', data: png, mimeType: 'image/png' }
    ]
  }
  return [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result) }]
}

/** What a browser_look answer says where the harness takes no pictures. */
export const BROWSER_NO_PICTURE = '(a picture was taken, and this harness shows none: read the page in words instead)'

/** A browser call's MCP result: its words, then its picture as an image part where the harness takes one. */
export function browserResult(result, images) {
  const text = typeof result?.text === 'string' ? result.text : JSON.stringify(result)
  const image = result?.image
  if (!image) return { content: [{ type: 'text', text }] }
  if (images !== 'parts') return { content: [{ type: 'text', text: `${text}\n${BROWSER_NO_PICTURE}` }] }
  return { content: [{ type: 'text', text }, { type: 'image', data: image.data, mimeType: image.mimeType }] }
}

/** The client deadline of one tool call: 0 is none. */
export function clientTimeoutMs(name, args) {
  if (name === 'wait_for_agent') return args?.timeoutSeconds ? (args.timeoutSeconds + 30) * 1000 : 0
  // A landing's review, queue and gate outlast any client deadline: the app holds them and answers (mergeReview.ts).
  if (name === 'merge_branch' || name === 'review_request') return 0
  return WAITS_ON_A_CARD.has(name) ? 0 : 120_000
}

/** Every tool this bridge can list, whatever this thread's tokens: the table undeclared arguments are checked against. */
const ALL_LISTED = [...listedTools('any', true, false, true, true, false, true, true, false, true), ...REVIEW_SEAT_TOOLS, ...TOOLS.filter((t) => t.name === 'report_findings')]

/**
 * Why a call to one of the bridge's own tools is refused, or null: its
 * arguments must be an object naming only what the tool's schema declares.
 * The app's computer and Work tools carry their arguments nested and are
 * checked by the app against their own schemas.
 */
export function argumentRefusal(name, args, tools = ALL_LISTED) {
  const tool = tools.find((t) => t.name === name)
  if (!tool || args === undefined || args === null) return null
  if (typeof args !== 'object' || Array.isArray(args)) return `refused: ${name}'s arguments must be an object`
  const declared = tool.inputSchema?.properties ?? {}
  const extra = Object.keys(args).filter((key) => !Object.hasOwn(declared, key))
  if (extra.length === 0) return null
  const takes = Object.keys(declared)
  return `refused: ${name} has no argument ${extra.map((k) => JSON.stringify(k)).join(', ')}. ${takes.length ? `It takes ${takes.join(', ')}.` : 'It takes none.'}`
}

/** A tool's arguments as its app.* method takes them: batch_rules' flat fields ride under `rules` (contract.ts). */
export function wireArgs(name, args) {
  if (METHOD_FOR[name] === 'app.resource') return { call: { tool: name, args: args ?? {} } }
  return name === 'batch_rules' ? { rules: args ?? {} } : (args ?? {})
}

/** The tool table with this thread's providers in every `provider` field (TEMP_CODE_PROVIDERS), kept per set. */
const tablesByProviders = new Map()
function toolsOf(providers) {
  const key = providers.join(',')
  if (key === PROVIDERS.join(',')) return TOOLS
  let table = tablesByProviders.get(key)
  if (!table) {
    const map = (node) => {
      if (Array.isArray(node)) return node.map(map)
      if (!node || typeof node !== 'object') return node
      return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, k === 'properties' && v?.provider?.type === 'string' ? { ...map(v), provider: providerField(v.provider.description, providers) } : map(v)]))
    }
    table = map(TOOLS)
    tablesByProviders.set(key, table)
  }
  return table
}

/**
 * One thread's bridge, from the environment bridgeMcpConfig gives it: what it
 * lists, its calls and their cancels. `send(method, params, timeoutMs)` carries
 * an app.* request to the app; every request carries this thread's session and
 * token last (callParams). `close` cancels the calls still running, as the
 * app does when a bridge's own socket closes.
 */
export function bridgeFor(env, send) {
  const session = env.TEMP_CODE_SESSION
  const appToken = env.TEMP_CODE_APP_TOKEN
  const macToken = env.TEMP_CODE_MAC_TOKEN
  // A Work reviewer has no browser or Work token. Only its own app identity reaches the root read.
  const browserToken = env.TEMP_CODE_BROWSER_REVIEW === '1' ? appToken : env.TEMP_CODE_BROWSER_TOKEN
  const browserCalls = new Set()
  let boxBrowserToolsReady
  const computerToken = env.TEMP_CODE_COMPUTER_TOKEN
  const computerImages = env.TEMP_CODE_COMPUTER_IMAGES === 'parts' ? 'parts' : 'none'
  const workToken = env.TEMP_CODE_WORK_TOKEN
  // A box token selects Chromium for this bridge. An empty list or an unlisted call must not switch to a linked desktop.
  const browserOn = !browserToken && env.TEMP_CODE_BROWSER === '1'
  const serversOn = env.TEMP_CODE_SERVERS === '1'
  const browserImages = env.TEMP_CODE_BROWSER_IMAGES === 'parts' ? 'parts' : 'none'
  const list = {
    tools: toolsOf((env.TEMP_CODE_PROVIDERS || '').split(',').filter(Boolean)),
    macTools: env.TEMP_CODE_MAC_HOME === MAC_HOME && (env.TEMP_CODE_MAC_HOSTS === '1') === MAC_HOSTS ? MAC_TOOLS : macTools(env.TEMP_CODE_MAC_HOME, env.TEMP_CODE_MAC_HOSTS === '1'),
    macToken,
    addons: env.TEMP_CODE_ADDONS === '1',
    work: env.TEMP_CODE_SCOPE === 'work',
    opened: env.TEMP_CODE_REPO_OPEN === '1',
    propose: env.TEMP_CODE_LINKS_PROPOSE === '1',
    linked: env.TEMP_CODE_LINKED === '1',
    master: env.TEMP_CODE_MASTER === '1',
    marked: env.TEMP_CODE_SCOPE === 'marked',
    prototype: env.TEMP_CODE_PROTOTYPE === '1',
    mayPin: env.TEMP_CODE_MAY_PIN === '1',
    reviewer: env.TEMP_CODE_REVIEWER === '1',
    ask: env.TEMP_CODE_ASK === '1',
    // A review seat (src/main/server/reviews/): listed report_review alone, in this mode as in the stdio child's.
    seat: env.TEMP_CODE_REVIEW_SEAT === '1',
    trial: env.TEMP_CODE_TRIAL === '1',
    whole: env.TEMP_CODE_WHOLE_MASTER === '1',
    reviews: env.TEMP_CODE_REVIEWS === '1'
  }
  const appRequest = (method, params, timeoutMs) => send(method, callParams(params, session, appToken), timeoutMs)
  const computerCalls = new Set()
  let computerToolsReady = null
  const workCalls = new Set()
  // The ask_user_question calls in flight, by MCP id: a cancelled one withdraws its card.
  const askCalls = new Set()
  let workToolsReady = null

  /** The box engine's browser tools (browser/box/tools.ts): fetched once, including a failed attempt; never asked without a token. */
  function boxBrowserTools() {
    if (!browserToken) return []
    return boxBrowserToolsReady ??= appRequest('app.computerTools', { token: browserToken }).then((r) => r.tools).catch(() => [])
  }

  function computerTools() {
    if (!computerToken) return []
    if (!computerToolsReady) {
      computerToolsReady = appRequest('app.computerTools', { token: computerToken })
        .then((result) => result.tools)
        .catch((err) => {
          console.error(`[app-bridge] computer tools: ${String(err?.message ?? err).replace(/[\r\n]+/g, ' ')}`)
          return []
        })
    }
    return computerToolsReady
  }

  let browserToolsReady = null
  /** The browser's tools as the app lists them for this thread, fetched once; none where its pages open nowhere. */
  function browserTools() {
    if (!browserOn) return []
    if (!browserToolsReady) {
      browserToolsReady = appRequest('app.browserTools', {})
        .then((result) => (Array.isArray(result?.tools) ? result.tools : []))
        .catch((err) => {
          console.error(`[app-bridge] browser tools: ${String(err?.message ?? err).replace(/[\r\n]+/g, ' ')}`)
          return []
        })
    }
    return browserToolsReady
  }

  let serverToolsReady = null
  /** The server tools as the app lists them for this thread, fetched once. */
  function serverTools() {
    if (!serversOn) return []
    return (serverToolsReady ??= appRequest('app.serverTools', {})
      .then((result) => (Array.isArray(result?.tools) ? result.tools : []))
      .catch((err) => {
        console.error(`[app-bridge] server tools: ${String(err?.message ?? err).replace(/[\r\n]+/g, ' ')}`)
        serverToolsReady = null
        return []
      }))
  }

  /** The Work tools of this thread's scope, fetched once; a failed attempt is asked again at the next list. Never asked without a token. */
  function workTools() {
    if (!workToken) return []
    if (!workToolsReady) {
      const asked = appRequest('app.workTools', { token: workToken })
        .then((result) => result.tools.map(workListing))
        .catch((err) => {
          console.error(`[app-bridge] work tools: ${String(err?.message ?? err).replace(/[\r\n]+/g, ' ')}`)
          if (workToolsReady === asked) workToolsReady = null
          return []
        })
      workToolsReady = asked
    }
    return workToolsReady
  }

  /**
   * What this thread is listed and may call. A thread in a job that is offered repo_open has what lands and reviews a
   * repo's branch from the start: Codex, Muse and agy read a list once, so a tool that came with the opened repo would
   * miss the turn that needs it. With no repo open yet the app answers a call with what to open first.
   */
  async function listNow() {
    if (!list.work || list.reviewer || env.TEMP_CODE_NARROWED === '1' || !(await workTools()).some((t) => t.name === 'repo_open')) return list
    return { ...list, opened: true, reviews: list.reviews || env.TEMP_CODE_REVIEWS === 'repo' }
  }

  async function callTool(name, args, id) {
    if (list.seat && name !== 'report_review') return { content: [{ type: 'text', text: `refused: ${name} is not available to a reviewer` }], isError: true }
    const refused = (WORK_HIDDEN.has(name) && notListed(name, await listNow()) ? `refused: ${name} is not a tool of a job's thread` : null) ?? argumentRefusal(name, args, name === 'app_start_thread' ? listFor(list) : ALL_LISTED)
    if (refused) return { content: [{ type: 'text', text: refused }], isError: true }
    if (name === 'update_plan') return { content: [{ type: 'text', text: 'task list updated' }] }
    // A question holds until he answers (no client deadline); a cancelled call withdraws its card (app.askCancel).
    if (name === 'ask_user_question') {
      askCalls.add(id)
      try {
        return toolResult(name, await appRequest('app.askUser', { call: id, questions: args?.questions }, 0))
      } finally {
        askCalls.delete(id)
      }
    }
    if (browserToken && name?.startsWith('browser_') && (await boxBrowserTools()).some((t) => t.name === name)) {
      browserCalls.add(id)
      try {
        const result = await appRequest('app.computer', { call: id, tool: name, args: args ?? {}, token: browserToken, images: 'none' }, 0)
        return { content: [{ type: 'text', text: result.text }], isError: result.isError }
      } finally {
        browserCalls.delete(id)
      }
    }
    if (computerToken && name?.startsWith('computer_')) {
      computerCalls.add(id)
      try {
        return toolResult(name, await appRequest('app.computer', {
          call: id, tool: name, args: args ?? {}, token: computerToken, images: computerImages
        }, 0))
      } finally {
        computerCalls.delete(id)
      }
    }
    // A browser tool the app listed and Work did not: checked against its listed schema here and its own shape there; the
    // app holds the deadline. A name Work lists (its own browser_open) is Work's call below, never the app's.
    if (browserOn && name?.startsWith('browser_') && (await browserTools()).some((t) => t.name === name) && !(workToken && (await workTools()).some((t) => t.name === name))) {
      const tools = await browserTools()
      const wrong = argumentRefusal(name, args, tools)
      if (wrong) return { content: [{ type: 'text', text: wrong }], isError: true }
      return browserResult(await appRequest('app.browser', { tool: name, args: args ?? {} }, 0), browserImages)
    }
    // A server tool the app listed: the app holds the deadline, since a command may run long.
    if (serversOn && name?.startsWith('server_') && (await serverTools()).some((t) => t.name === name)) {
      const wrong = argumentRefusal(name, args, await serverTools())
      if (wrong) return { content: [{ type: 'text', text: wrong }], isError: true }
      const result = await appRequest('app.server', { tool: name, args: args ?? {} }, 0)
      return { content: [{ type: 'text', text: result.text }], ...(result.isError ? { isError: true } : {}) }
    }
    // A Work tool (one the app listed for this thread): the app holds the deadline, as a held act or a long read may wait.
    if (workToken && (await workTools()).some((t) => t.name === name)) {
      workCalls.add(id)
      try {
        return mcpResult(await appRequest('app.workCall', { call: id, tool: name, args: args ?? {}, token: workToken }, 0))
      } finally {
        workCalls.delete(id)
      }
    }
    // The Mac decides how long a call may wait (its approval, the command's
    // timeout); the server holds the deadline, so no client timeout here.
    if (MAC_JOB_TOOLS.some((t) => t.name === name)) {
      if (!macToken) throw new Error('the Mac bridge is off for this thread')
      const result = await runJobTool(name, args, (method, params) =>
        appRequest(method, { ...params, token: macToken }, 0)
      )
      return { content: toolContent(name, result) }
    }
    if (MAC_METHOD_FOR[name]) {
      if (!macToken) throw new Error('the Mac bridge is off for this thread')
      return { content: toolContent(name, await appRequest(MAC_METHOD_FOR[name], { ...(args ?? {}), token: macToken }, 0)) }
    }
    const method = METHOD_FOR[name]
    // A Work thread's slip goes to the app, which answers it in words with the nearest of the thread's own tools.
    if (!method && workToken) return mcpResult(await appRequest('app.workCall', { call: id, tool: name, args: args ?? {}, token: workToken }, 0))
    if (!method) throw new Error(`unknown tool: ${name}`)
    // wait_for_agent sleeps until the agent settles (0 = no deadline); an
    // explicit timeoutSeconds gets a small buffer on top.
    const timeoutMs = clientTimeoutMs(name, args)
    const result = await appRequest(method, wireArgs(name, args), timeoutMs)
    if (name === 'app_read_thread' && result === null) {
      return { content: [{ type: 'text', text: 'refused: unknown thread id. app_list_threads shows valid ids.' }] }
    }
    return toolResult(name, result)
  }

  /** A request's answer, or null for a notification. */
  async function reply(msg) {
    const { id, method, params } = msg ?? {}
    const answer = (body) => ({ jsonrpc: '2.0', id, ...body })
    if (method === 'notifications/cancelled') {
      cancel(params?.requestId)
      return null
    }
    if (method === 'notifications/initialized') return null
    if (id === undefined) return null
    try {
      if (method === 'initialize') {
        return answer({
          result: {
            protocolVersion: params?.protocolVersion ?? '2025-03-26',
            capabilities: { tools: {} },
            serverInfo: { name: 'temp-code-app', version: '0.1.0' }
          }
        })
      }
      if (method === 'ping') return answer({ result: {} })
      if (method === 'tools/list') {
        if (list.seat) return answer({ result: { tools: REVIEW_SEAT_TOOLS } })
        const work = await workTools()
        // the box engine's tools where the box offers them; else the app's pages here or on his Mac, never a name Work lists
        const box = await boxBrowserTools()
        const browser = box.length ? box : (await browserTools()).filter((t) => !work.some((w) => w.name === t.name))
        return answer({ result: { tools: [...listFor(await listNow()), ...(await computerTools()), ...browser, ...(await serverTools()), ...work] } })
      }
      if (method === 'tools/call') return answer({ result: shownResult(await callTool(params?.name, params?.arguments, id)) })
      return answer({ error: { code: -32601, message: `method not found: ${method}` } })
    } catch (err) {
      // Tool failures surface as tool results, not protocol errors — the
      // model can read and react to them.
      if (method === 'tools/call') {
        return answer({ result: { content: [{ type: 'text', text: `error: ${err?.message ?? String(err)}` }], isError: true } })
      }
      return answer({ error: { code: -32603, message: err?.message ?? String(err) } })
    }
  }

  /** Withdraws one call still running: a computer step, a Work tool, a question's card. */
  function cancel(call) {
    if (browserToken && browserCalls.has(call)) void appRequest('app.computerCancel', { call, token: browserToken }).catch(() => {})
    if (computerToken && computerCalls.has(call)) void appRequest('app.computerCancel', { call, token: computerToken }).catch(() => {})
    if (workToken && workCalls.has(call)) void appRequest('app.workCancel', { call, token: workToken }).catch(() => {})
    if (askCalls.has(call)) void appRequest('app.askCancel', { call }).catch(() => {})
  }

  return {
    reply,
    close() {
      for (const call of new Set([...browserCalls, ...computerCalls, ...workCalls, ...askCalls])) cancel(call)
    }
  }
}

// ── MCP plumbing: stdio (ndjson JSON-RPC), or HTTP for agy ───────────

const out = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')

/** True only when node runs this file itself. A test imports the tool table, and a proof's bundle inlines this file
 *  (appMcpHttp.ts imports it), where import.meta.url is the bundle's own and matches its argv[1]: the bench died there
 *  on the missing env (the after-release proofs of 1.0.508 and 509). */
export function runsAsBridge(moduleUrl, entry) {
  return !!entry && moduleUrl === pathToFileURL(entry).href && moduleUrl.endsWith('/app-mcp-bridge.mjs')
}

// Only a spawned process serves.
if (runsAsBridge(import.meta.url, process.argv[1])) {
  if (!PORT || !SESSION || !APP_TOKEN) {
    console.error('app-mcp-bridge: TEMP_CODE_PORT, TEMP_CODE_SESSION and TEMP_CODE_APP_TOKEN are required')
    process.exit(1)
  }
  const { reply } = bridgeFor(process.env, wsRequest)
  const lines = createInterface({ input: process.stdin })
  if (process.env.TEMP_CODE_MCP_HTTP === '1') {
    // The driver holds stdin open for the thread's life: its end is the thread's.
    lines.on('close', () => process.exit(0))
    const server = serveHttp(APP_TOKEN, reply)
    server.listen(0, '127.0.0.1', () => process.stdout.write(`listening ${server.address().port}\n`))
  } else {
    lines.on('line', (line) => {
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        return
      }
      void reply(msg).then((answer) => answer && out(answer))
    })
  }
}

/** The largest request body taken (an html_render page is at most 512 KB). */
const HTTP_BODY_LIMIT = 8 * 1024 * 1024

/**
 * Why an HTTP request is refused before anything in it is read, or null:
 * a browser's request (any Origin: a page on this machine cannot reach the
 * endpoint), a Host that is not this loopback endpoint (DNS rebinding), or
 * no `Authorization: Bearer` with the thread's own token, compared in
 * constant time. The token is never echoed or logged.
 */
export function httpRefusal(headers, port, token) {
  if (headers.origin !== undefined) return { status: 403, message: 'browser requests are refused' }
  const host = String(headers.host ?? '').toLowerCase()
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return { status: 403, message: 'not this endpoint' }
  const got = Buffer.from(String(headers.authorization ?? ''))
  const want = Buffer.from(`Bearer ${token}`)
  if (!token || got.length !== want.length || !timingSafeEqual(got, want)) return { status: 401, message: "needs the thread's own app token" }
  return null
}

/**
 * The bridge as a Streamable HTTP MCP server (the JSON answer, no event
 * stream): POST /mcp takes one JSON-RPC message or a batch, answers JSON, a
 * notification alone 202. Every request first passes httpRefusal; each
 * forwarded app.* call then carries the token as `appToken` and the app's
 * bridgeCallRefusal judges it again. No deadline on a request: wait_for_agent
 * and merge_branch hold a call open for as long as they take.
 */
export function serveHttp(token, answer) {
  return serveMcp((headers, port) => {
    const refused = httpRefusal(headers, port, token)
    return refused ? { refused } : { answer }
  })
}

/**
 * serveHttp's endpoint over many threads: `route(headers, port)` judges a
 * request before its body is read and names whose `answer` takes it, or
 * `{ refused }` with httpRefusal's words (src/main/server/appMcpHttp.ts).
 */
export function serveMcp(route) {
  const server = createServer((req, res) => {
    const send = (status, body) => {
      res.writeHead(status, body === undefined ? {} : { 'content-type': 'application/json' })
      res.end(body === undefined ? undefined : JSON.stringify(body))
    }
    // A request met as the server closes has no address: refused as from another host, never thrown in the app.
    const routed = route(req.headers, server.address()?.port ?? 0)
    if (routed.refused) return send(routed.refused.status, { error: routed.refused.message })
    const { answer } = routed
    if ((req.url ?? '').split('?')[0] !== '/mcp') return send(404, { error: 'not found' })
    // No event stream of the server's own (GET), and no session to end (DELETE).
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST')
      return send(405, { error: 'POST only' })
    }
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      // Past the limit the rest is read and dropped: the socket cut there, the caller often heard a broken connection
      // and never the 413.
      if (res.headersSent) return
      size += chunk.length
      if (size > HTTP_BODY_LIMIT) {
        chunks.length = 0
        res.setHeader('connection', 'close')
        send(413, { error: 'too large' })
      } else chunks.push(chunk)
    })
    req.on('end', async () => {
      if (res.headersSent) return
      let msg
      try {
        msg = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } })
      }
      const messages = Array.isArray(msg) ? msg : [msg]
      // A client that gives up on a call closes its request (Go's HTTP client, agy's, on its deadline or a Stop):
      // each call it carried is cancelled as a notifications/cancelled would, so a question's card is withdrawn.
      res.on('close', () => {
        if (res.writableEnded) return
        for (const m of messages) if (m?.method === 'tools/call' && m.id !== undefined) void answer({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: m.id } })
      })
      const answers = (await Promise.all(messages.map(answer))).filter(Boolean)
      if (answers.length === 0) return send(202)
      send(200, Array.isArray(msg) ? answers : answers[0])
    })
  })
  server.requestTimeout = 0
  server.headersTimeout = 30_000
  return server
}
