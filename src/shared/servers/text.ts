/**
 * A server's file as text an editor takes, and back to the bytes it was (docs/agents/servers.md "5. Files engine"). An
 * editor and a thread write `\n`; a file with Windows' line ends, or a mark of its encoding at the start, keeps them.
 */
export interface FileText {
  /** with `\n` alone, unless the file mixes the two: then as it is */
  text: string
  ends: '\n' | '\r\n' | 'mixed'
  /** it starts with UTF-8's mark */
  mark: boolean
}

const MARK = '\ufeff'

/** Null for what is no UTF-8 text: a picture, a program. It is copied, never edited. */
export function textOf(bytes: Uint8Array): FileText | null {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
  if (text.includes('\0')) return null
  const mark = text.startsWith(MARK)
  if (mark) text = text.slice(1)
  const windows = text.split('\r\n').length - 1
  const all = text.split('\n').length - 1
  if (windows === 0) return { text, ends: '\n', mark }
  if (windows < all) return { text, ends: 'mixed', mark }
  return { text: text.replaceAll('\r\n', '\n'), ends: '\r\n', mark }
}

/** The bytes to save, with the line ends and the mark the file had. */
export function bytesOf(text: string, was: Pick<FileText, 'ends' | 'mark'>): Uint8Array {
  const ended = was.ends === '\r\n' ? text.replace(/\r?\n/g, '\r\n') : text
  return new TextEncoder().encode((was.mark ? MARK : '') + ended)
}
