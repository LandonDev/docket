/**
 * Set-up steps for known MCP servers, read on demand by the addon_recipe
 * tool on every host and provider (docs/agents/add-ons.md "Threads set it
 * up"). Kept out of every always-loaded description: a thread reads one
 * only when it sets that server up.
 */

export interface AddonRecipe {
  name: string
  /** One line, for the list with no name. */
  summary: string
  text: string
}

const SLACK_SCOPES = [
  'search:read.public',
  'search:read.private',
  'search:read.im',
  'search:read.mpim',
  'search:read.files',
  'search:read.users',
  'channels:history',
  'groups:history',
  'im:history',
  'mpim:history',
  'channels:read',
  'groups:read',
  'im:read',
  'mpim:read',
  'chat:write',
  'users:read',
  'users:read.email',
  'canvases:read',
  'canvases:write'
]

const SLACK = `Slack's MCP server: https://mcp.slack.com/mcp. Slack lets no app register itself, so the person makes one app per Slack workspace and gives you its client ID. Never ask for a client secret.

1. The person makes the app. Tell them: open https://api.slack.com/apps → Create New App → From a manifest, pick the Slack workspace, paste this and create it; then under Agents turn on Slack Model Context Protocol (MCP) Server, and send back the Client ID from Basic Information:

display_information:
  name: Docket
oauth_config:
  redirect_urls:
    - http://localhost:3118/callback
  scopes:
    user:
${SLACK_SCOPES.map((s) => `      - ${s}`).join('\n')}
  pkce_enabled: true
settings:
  org_deploy_enabled: false
  socket_mode_enabled: false
  token_rotation_enabled: true

2. Call addon_add with: name "slack" ("slack-<workspace>" for a second one), transport "http", url "https://mcp.slack.com/mcp", auth "oauth", clientId <their Client ID>, clientPort 3118, scopes ${JSON.stringify(SLACK_SCOPES)}, scope "global" unless they want it for this workspace only. A person approves it.

3. Call addon_sign_in with name "slack". The person approves, then allows the app in the browser page that opens on their Mac. Call it again while it says waiting.

4. addon_list shows it ready; its tools are named slack__<tool>.

A second Slack workspace needs its own app and its own port, say 3119, in both the manifest's redirect URL and clientPort. Slack's refresh tokens end after 30 days unused: then addon_list says to sign in again.
If the sign-in fails with "does not let apps register", the add-on has no clientId: add it again with step 2.`

export const ADDON_RECIPES: readonly AddonRecipe[] = [{ name: 'slack', summary: 'Slack, through an app the person makes in their Slack workspace', text: SLACK }]

/** The recipe by name, or the list of names when none or an unknown one is asked for. */
export function addonRecipe(name?: string): string {
  const key = name?.trim().toLowerCase().replace(/^slack-.*$/, 'slack')
  const hit = key ? ADDON_RECIPES.find((r) => r.name === key) : undefined
  if (hit) return hit.text
  const list = ADDON_RECIPES.map((r) => `${r.name}: ${r.summary}`).join('\n')
  return `${key ? `No recipe for ${name}. ` : ''}Recipes:\n${list}\nFor another server, read its own docs for its command or address and how it signs in, then addon_add.`
}
