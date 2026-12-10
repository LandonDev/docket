import { runAddonChild } from './server/addons/addonChild'
import type { AddonWireMessage } from './server/addons/addonWire'
import { portWire, type PortLike } from './server/gatewayWire'
import { setupCgroupSplit } from './server/childPriority'
import { keepUtilityCompileCache } from './utilityCompileCache'

// Main handed its compile cache over in the environment (utilityCompileCache.ts): written once boot settles, kept from children.
keepUtilityCompileCache()

/**
 * Entry of the add-on host's utility process (addonHostSpawn.ts forks it):
 * main transfers one MessagePortMain, and the downstream MCP clients serve
 * over it until main is gone (addons/addonChild.ts). An error nothing
 * caught is logged redacted; it fails the add-on it names, else ends the
 * process and main respawns it.
 */
// The add-on host stays at the server's priority (it only relays tool calls); the MCP servers it starts join main's jobs cgroup when there is one.
setupCgroupSplit({ joinOnly: true })

process.parentPort.once('message', (e) => {
  const [port] = e.ports
  if (!port) process.exit(1)
  const child = runAddonChild(portWire<AddonWireMessage>(port as unknown as PortLike))
  process.on('uncaughtException', (error) => child.uncaught(error))
  process.on('unhandledRejection', (error) => child.uncaught(error))
})
