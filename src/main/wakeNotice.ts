/**
 * Tells each window that this machine woke or its screen was unlocked (`app:wake`), so its links are asked at once
 * instead of at their next heartbeat: a socket whose path went in the sleep still reads open
 * (src/renderer/src/lib/connection/wake.ts).
 */
export interface WakeSource {
  on(event: 'resume' | 'unlock-screen', listener: () => void): unknown
}

export function noticeWakes(monitor: WakeSource, windows: () => readonly { webContents: { send(channel: string, notice: string): void } }[]): void {
  const tell = (notice: 'resume' | 'unlock') => (): void => {
    for (const window of windows()) window.webContents.send('app:wake', notice)
  }
  monitor.on('resume', tell('resume'))
  monitor.on('unlock-screen', tell('unlock'))
}
