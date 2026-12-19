import { SCENES } from './parts'

const scenes = SCENES.map(([scene, name]) => ({ name, props: { scene } }))
export const fixturesByExport = { AsksList: scenes, AsksBoard: scenes, AsksTimeline: scenes }
