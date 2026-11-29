/**
 * No provider CLI under a test server (TC_TEST_NO_HARNESS, on unless set to 0; scripts/ios-client-test-server.ts).
 * A real CLI there is a full harness with every MCP server of the machine's ~/.claude.json and
 * ~/.codex/config.toml, and its gateway, holding no saved account, hands it the machine's own login: on the
 * owner's Mac, 55 `claude` children under one proof server (2026-11-29). Three locks:
 *  - a fence on node:child_process (cliFence.ts), set when this module loads, so it must be the server's first
 *    import: any start of a provider CLI runs a stand-in that exits 127 and is logged. Node alone sees it through
 *    named imports (bun's builtins do not take the patch), and node is what the proofs run;
 *  - no warm harness and no catalog probe (TEMP_CODE_WARM_HARNESS=0, TEMP_CODE_NO_PROVIDER_CLI=1: catalogProbe.ts);
 *  - every built-in driver starts an idle handle (`idleDrivers`): sends are stored by the registry and go nowhere.
 */
import type { DriverHandle, HarnessDriver } from '../../src/main/server/drivers/types'
import { fenceProviderClis } from './cliFence'

process.env.TC_TEST_NO_HARNESS ??= '1'
export const noHarness = process.env.TC_TEST_NO_HARNESS === '1'
if (noHarness) {
  process.env.TEMP_CODE_WARM_HARNESS = '0'
  process.env.TEMP_CODE_NO_PROVIDER_CLI = '1'
  fenceProviderClis()
}

/** An idle handle behind every driver of the map. */
export function idleDrivers(drivers: Record<string, HarnessDriver>): void {
  const idle = async (): Promise<DriverHandle> => ({ send: async () => {}, interrupt: () => {}, alive: () => true, dispose: async () => {} })
  for (const id of Object.keys(drivers)) drivers[id] = { ...drivers[id]!, start: idle }
}
