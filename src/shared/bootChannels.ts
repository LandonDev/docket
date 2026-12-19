/**
 * The IPC channels main's boot shell answers before the server's half of main has loaded (src/main/index.ts,
 * docs/agents/launch-code-caches.md "The boot shell"). A window's preload sends these at once; any other channel waits
 * until `boot:handlers` answers, which main does once serverMain.ts has registered every handler of its own, so a
 * window that asks early is never told no handler exists (src/preload/ipc.ts). scripts/bootChannels.test.ts holds
 * each name here to a registration in the shell's own files.
 */
export const BOOT_HANDLERS = 'boot:handlers'
export const LAUNCH_SNAPSHOT_READ = 'launch-snapshot:read'
/** The window painted its first frame: main loads the server's half now (index.ts). */
export const LAUNCH_FIRST_PAINT = 'launch:first-paint'
/** A window saved its layout: the launch snapshot is written again a little later (serverMain.ts). */
export const LAUNCH_SNAPSHOT_TOUCH = 'launch-snapshot:touch'

/** This boot's secret for the window's own socket (src/shared/windowProof.ts): asked beside the server's port. */
export const WINDOW_SECRET = 'window-secret'

export const BOOT_CHANNELS: ReadonlySet<string> = new Set([
  BOOT_HANDLERS,
  LAUNCH_SNAPSHOT_READ,
  LAUNCH_FIRST_PAINT,
  'launch-mirror:read',
  'server-port',
  WINDOW_SECRET,
  // windows.ts registerWindows
  'window:minimize',
  'window:fullScreen',
  'window:keyboardHold',
  'window:toggle-maximize',
  'window:close',
  'window:is-maximized',
  'window:is-focused',
  'window:set-title',
  'window:close-subscribe',
  'app:quit-subscribe',
  'window:persisted',
  'app:restart',
  'app:confirm-quit',
  'app:quit-declined',
  'window:hide',
  'window:destroy',
  'window:new',
  'window:stage-transfer',
  'window:take-transfer',
  'window:buttons-visible',
  'appearance:scheme',
  'window:set-zoom',
  'app:dock-badge',
  // notice.ts registerNotices, through registerWindows
  'app:notice',
  'app:notice-close',
  // menu.ts registerMenu
  'menu:state',
  'menu:run',
  // dialogs.ts registerDialogs
  'dialog:open',
  'dialog:ask',
  'dialog:message',
  'shell:open-url',
  'full-editor:open',
  'app:version',
  'app:home-dir',
  'app:default-cwd'
])
