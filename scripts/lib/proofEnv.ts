/** Keys a proof's instance never takes from the shell or service that runs the gate: the app's own (a hub token, the
 *  thread's marks), the model providers', folders that would lead past the instance's HOME, any token or key, and the
 *  mark of a systemd service (loopWatch.ts). */
const LEFT_OUT = /^(TEMP_CODE_|CLAUDE|ANTHROPIC_|OPENAI_|CODEX_|ALIAX_|XDG_|INVOCATION_ID$)|(TOKEN|SECRET|PASSWORD|API_KEY|_KEY)(_|$)/

export const proofEnv = (from: NodeJS.ProcessEnv = process.env): Record<string, string> =>
  Object.fromEntries(Object.entries(from as Record<string, string>).filter(([k]) => !LEFT_OUT.test(k)))
