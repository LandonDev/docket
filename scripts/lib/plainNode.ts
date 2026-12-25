/**
 * The Node a test starts the Servers service with. Refused under Electron, even as Node (ELECTRON_RUN_AS_NODE): the
 * service is given none of that variable, so its program would start as a real Electron and ask for an item in his login
 * Keychain (it did on 2026-12-25). Run these tests with Node itself.
 */
export function plainNode(versions: { electron?: string } = process.versions): string {
  if (versions.electron) throw new Error('This test starts a program of its own and must run under Node, not Electron: on a Mac an Electron asks for his Keychain.')
  return process.execPath
}
