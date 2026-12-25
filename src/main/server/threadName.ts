import { writeFileSync } from 'node:fs'

/**
 * A worker thread's own name on Linux, as `ps -L` and the watchdog's `loop-threads` line show it: every thread of the
 * app is called `electron` until it says who it is. A fixed word for the job, 15 letters at most (the kernel cuts the
 * rest), never a path, a title or a name of a person. Where there is no /proc it does nothing.
 */
export function nameThread(name: string): void {
  try {
    writeFileSync('/proc/thread-self/comm', name)
  } catch {
    // no /proc: the thread keeps the process's name
  }
}

/** The same as a line of JavaScript, for a worker made from a string. */
export const nameThreadLine = (name: string): string => `try { require('node:fs').writeFileSync('/proc/thread-self/comm', ${JSON.stringify(name)}) } catch {}\n`
