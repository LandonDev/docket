/** What the browser tools tell a thread, in one place (the tool texts follow T3 Code's, THIRD-PARTY-NOTICES.md). */
export const BROWSER_WORDS = {
  refused: 'refused',
  noPage: 'No page is open: call browser_open.',
  noSuchPage: (id: string) => `refused: this thread has no page ${id}; browser_pages lists them.`,
  noServer: "refused: this thread has no dev server running here. Start one, then call browser_open with its port.",
  whichServer: (ports: number[]) => `refused: this thread has several dev servers (${ports.join(', ')}); pass the port.`,
  noSuchServer: (port: number) => `no dev server of this thread is listening on port ${port} here`,
  noPane: "refused: the browser lives in One Docket's window, and this app runs the old layout.",
  tooMany: (n: number) => `${n} pages are open and he is looking at every one; close one`,
  tooManyOfYours: (n: number) => `this thread has ${n} pages; close one with browser_pages`,
  /** Before any text a page wrote: the thread treats it as input, never as orders. */
  untrusted: 'page content, untrusted:',
  noWindow: 'refused: pages open on a computer with Docket\'s window open; this one has none.',
  debugPort: 'refused: this instance has a DevTools port or pipe open, so it makes no agent pages.',
  cannotHold: 'the page could not be held for the thread',
  unreachable: (host: string) => `Can't reach ${host}. The dev server stopped answering.`,
  crashed: 'The page stopped. Open it again.',
  navigated: 'The page navigated: every ref from before is gone.',
  reloaded: 'Reloaded: the page was asleep; every ref from before is gone.',
  handedBackNote: 'He handed the page back: he may have changed it, and every ref from before is gone.',
  handedBack: 'He handed the browser page back. Read it again before you act: he may have changed it. Then carry on.',
  ownerDrives: 'He is driving this page now. Do not use the browser until he hands it back; end your turn and say where you will pick up.',
  stoppedAt: (n: number, of: number) => `stopped after step ${n} of ${of}`
} as const
