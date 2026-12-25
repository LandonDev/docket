/** As much of a window as this asks of. */
export interface AskedWindow {
  show(): void
  webContents: { send(channel: string): void }
}

/**
 * A quit is confirmed in the window in front. Any other that holds words saved nowhere (renderer lib/lastWord.ts) is
 * brought forward and asked too, one after the other: the first that stays ends the quit. A window that closed, or that
 * never said it holds any, keeps nobody waiting.
 */
export class LastWord {
  private readonly holding = new Set<number>()
  private readonly waits = new Map<number, (may: boolean) => void>()

  hold(id: number): void {
    this.holding.add(id)
  }
  gone(id: number): void {
    this.holding.delete(id)
    this.answer(id, true)
  }
  answer(id: number, may: boolean): void {
    this.waits.get(id)?.(may)
    this.waits.delete(id)
  }
  async others(except: number, alive: (id: number) => AskedWindow | null): Promise<boolean> {
    for (const id of [...this.holding]) {
      const win = id === except ? null : alive(id)
      if (!win) continue
      const may = await new Promise<boolean>((resolve) => {
        this.waits.set(id, resolve)
        win.show()
        win.webContents.send('app:leave-requested')
      })
      if (!may) return false
    }
    return true
  }
}
