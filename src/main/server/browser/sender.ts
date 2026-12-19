/**
 * Who may ask main for a browser page's channels (src/main/browserViews.ts): a window's own page, from its top frame.
 * Never a frame inside it, a `<webview>` guest, or an agent's page (a child view of the window): for those the window
 * found for the sender is none, or its own page is another `webContents`.
 */
export interface Asker {
  sender: { mainFrame: unknown }
  senderFrame: unknown
}

export function ownPage<W extends { webContents: unknown }>(event: Asker, windowOf: (sender: Asker['sender']) => W | null): W | null {
  if (event.senderFrame !== event.sender.mainFrame) return null
  const win = windowOf(event.sender)
  return win && win.webContents === event.sender ? win : null
}
