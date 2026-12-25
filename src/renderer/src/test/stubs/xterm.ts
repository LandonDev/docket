/** `@xterm/xterm` for the dom project: a terminal that renders nothing. */
const nothing = (): { dispose: () => void } => ({ dispose: () => {} })

export class Terminal {
  element: HTMLElement | undefined
  cols = 80
  rows = 24
  options: Record<string, unknown> = {}
  buffer = { active: { type: 'normal', cursorY: 0, cursorX: 0, viewportY: 0, baseY: 0, length: 0, getLine: () => undefined } }
  parser = { registerCsiHandler: nothing, registerEscHandler: nothing, registerDcsHandler: nothing, registerOscHandler: nothing }
  open(parent: HTMLElement): void {
    this.element = parent
  }
  write(_data?: unknown, done?: () => void): void {
    done?.()
  }
  writeln(): void {}
  resize(cols: number, rows: number): void {
    this.cols = cols
    this.rows = rows
  }
  focus(): void {}
  blur(): void {}
  clear(): void {}
  reset(): void {}
  dispose(): void {}
  loadAddon(): void {}
  attachCustomKeyEventHandler(): void {}
  attachCustomWheelEventHandler(): void {}
  registerLinkProvider = nothing
  onBinary = nothing
  onRender = nothing
  onScroll = nothing
  onSelectionChange = nothing
  registerMarker(): undefined {
    return undefined
  }
  scrollToLine(): void {}
  getSelectionPosition(): undefined {
    return undefined
  }
  hasSelection(): boolean {
    return false
  }
  getSelection(): string {
    return ''
  }
  clearSelection(): void {}
  onData(): { dispose: () => void } {
    return { dispose: () => {} }
  }
  onResize(): { dispose: () => void } {
    return { dispose: () => {} }
  }
  onKey(): { dispose: () => void } {
    return { dispose: () => {} }
  }
}
