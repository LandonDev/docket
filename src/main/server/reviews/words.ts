import { clockWords } from '@shared/etaWords'

/** A time as a thread reads it: "3:10 PM", another day "Tue 9:15 AM". In the host's zone, 12-hour. */
export const etaClockless = (at: number, now: number): string => clockWords(at, now)
