import { expect, it } from 'vitest'
import { proofEnv } from './proofEnv'

it('keeps the run’s marks, sign-ins, keys and folders out of a proof’s instance', () => {
  const kept = { PATH: '/bin', LANG: 'C', USER: 'u', NODE_ENV: 'test', AGENT_CLI_CREDENTIAL_STORE: 'file' }
  const leftOut = [
    'TEMP_CODE_HUB_TOKEN', 'TEMP_CODE_THREAD', 'CLAUDECODE', 'CLAUDE_CONFIG_DIR', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'OPENAI_API_KEY',
    'CODEX_HOME', 'ALIAX_SHIM_PORT', 'XDG_CONFIG_HOME', 'XDG_RUNTIME_DIR', 'SENTRY_AUTH_TOKEN', 'LINEAR_API_KEY', 'LINEAR_API_KEY_OTHER', 'GH_TOKEN', 'INVOCATION_ID'
  ]
  expect(proofEnv({ ...kept, ...Object.fromEntries(leftOut.map((k) => [k, 'x'])) })).toEqual(kept)
})
