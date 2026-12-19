import { BoardLook } from './BoardLook'
import { ListLook } from './ListLook'
import { TimelineLook } from './TimelineLook'

// Looks only, on a scratch branch: one list of what he asked for, three ways.
// bun scripts/ui-preview.ts src/renderer/src/oneDocket/features/asks/Asks.preview.tsx#AsksList --fresh --width 1440 --out /tmp/asks-looks/raw
export const AsksList = ListLook
export const AsksBoard = BoardLook
export const AsksTimeline = TimelineLook
