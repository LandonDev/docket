import { fakeMessage, startFakeProvider, type FakeRequest, type FakeTool } from './fakeProvider'

/** J79's scripted turns: the root spawns the sheet's subagent, then the root and that subagent each ask an approval. */
export const SPAWN = 'Start a subagent for the season budget.'
export const SPAWNED_TITLE = 'Budget subagent'
export const SPAWNED_TASK = 'Keep the season budget in a sheet of its own.'
export const ROOT_ASK = 'Save the season plan to a file.'
/** The words the root's Bash call gives itself: an approval notice for it reads them. */
export const ROOT_ASK_LABEL = 'Save the season plan'
export const CHILD_ASK = 'Save the budget notes to a file.'

const TURNS: { prompt: string; tool: FakeTool }[] = [
  { prompt: SPAWN, tool: { id: 'toolu_j79_spawn', name: 'mcp__orchestrator__spawn_agent', input: { title: SPAWNED_TITLE, task: SPAWNED_TASK, provider: 'claude' } } },
  // Bash asks his approval in a thread that is not full access (drivers/claude.ts canUseTool).
  { prompt: ROOT_ASK, tool: { id: 'toolu_j79_root_ask', name: 'Bash', input: { command: "printf 'plan\\n' > season-plan.txt", description: ROOT_ASK_LABEL } } },
  { prompt: CHILD_ASK, tool: { id: 'toolu_j79_child_ask', name: 'Bash', input: { command: "printf 'budget\\n' > budget-notes.txt", description: 'Save the budget notes' } } }
]

/** A tool for the turn its prompt names, once: the harness offers that tool and the call has no result yet. Else the default answer. */
export function subagentReply(body: FakeRequest, id: string): Response | undefined {
  const prompt = (body.messages ?? []).filter((message) => message.role === 'user').flatMap(({ content }) =>
    typeof content === 'string' ? [content] : content.filter((block) => block.type === 'text').map((block) => block.text ?? '')
  ).join('\n')
  const answered = JSON.stringify(body.messages ?? [])
  const turn = TURNS.find(({ prompt: words, tool }) => prompt.includes(words) && !answered.includes(`"tool_use_id":"${tool.id}"`)
    && body.tools?.some(({ name }) => name === tool.name))
  if (!turn) return
  return new Response(fakeMessage(body.model ?? 'claude-haiku-5-5', turn.tool, id), { headers: { 'content-type': 'text/event-stream' } })
}

export const startSubagentProvider: typeof startFakeProvider = (onMessage, browserTurn, mailReply) =>
  startFakeProvider(onMessage, browserTurn, mailReply, subagentReply)
