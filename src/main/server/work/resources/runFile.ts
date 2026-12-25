import { strToU8, zipSync } from 'fflate'

/** A run record's file: its parts by name, zipped. Read by the worker too (resourceWorker.ts), so it imports nothing of the app. */
export const zipRun = (files: Record<string, string>): Uint8Array =>
  zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])), { level: 6 })
