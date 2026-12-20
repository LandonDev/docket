import { z } from 'zod'

// Picture sets (`.tcpics`, docs/agents/resources.md "Picture sets"): pictures in order, a caption each, and notes
// placed on a spot of a picture. He edits one in his window and a thread through `pictures_edit`; both send ops.
// The pictures reach the window only as `tempcode-asset://` URLs minted by the set's host, never as a path.

export const PICTURE_LAYOUTS = ['one', 'pair', 'walk'] as const
export type PictureLayout = (typeof PICTURE_LAYOUTS)[number]

/** What one set holds at most: pictures, notes, answers per note, and one added picture's bytes. */
export const SET_PICTURES_MAX = 200
export const SET_NOTES_MAX = 1000
export const NOTE_ANSWERS_MAX = 100
export const PICTURE_BYTES_MAX = 20 * 1024 * 1024

const id = z.string().min(1).max(64)
const words = (max: number) => z.string().trim().max(max)
const share = z.number().min(0).max(1)
const by = z.string().max(128)

export const SetPicture = z.object({
  id,
  entry: z.string().regex(/^pictures\/[a-f0-9]{64}\.(png|jpeg|gif|webp)$/),
  w: z.number().min(0).max(100_000).optional(),
  h: z.number().min(0).max(100_000).optional(),
  label: words(200).optional(),
  caption: words(4000).optional(),
  by,
  at: z.number()
})
export type SetPicture = z.infer<typeof SetPicture>
export const SetAnswer = z.object({ text: words(4000).min(1), by, at: z.number() })
export const SetNote = z.object({
  id,
  picture: id,
  x: share,
  y: share,
  text: words(4000).min(1),
  by,
  at: z.number(),
  rev: z.number().int().min(0),
  answers: z.array(SetAnswer).max(NOTE_ANSWERS_MAX).default([]),
  done: z.boolean().optional()
})
export type SetNote = z.infer<typeof SetNote>
/** `set.json` inside a `.tcpics` zip. Format 1 was R2's, read as format 2 (its caption is a label, its note a caption). */
export const PictureSetDoc = z.object({
  format: z.literal(2),
  title: z.string().max(200),
  layout: z.enum(PICTURE_LAYOUTS).catch('one'),
  pictures: z.array(SetPicture).max(SET_PICTURES_MAX),
  notes: z.array(SetNote).max(SET_NOTES_MAX).default([]),
  rev: z.number().int().min(0),
  private: z.boolean().optional()
})
export type PictureSetDoc = z.infer<typeof PictureSetDoc>

/**
 * One change. `add` takes `path` from a thread (fenced as `resource_file` is) and `data` (base64) from his window;
 * `remove` takes a picture or a note. An op on a picture or note that is gone is refused in words, and the whole
 * edit with it; otherwise the last writer wins each field.
 */
export const PictureOp = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('add'),
      path: z.string().min(1).max(4096).optional(),
      data: z.string().max(Math.ceil((PICTURE_BYTES_MAX * 4) / 3) + 4).optional(),
      label: words(200).optional(),
      caption: words(4000).optional(),
      at: z.number().int().min(0).optional()
    })
    .strict(),
  z.object({ op: z.literal('remove'), picture: id.optional(), note: id.optional() }).strict(),
  z.object({ op: z.literal('order'), pictures: z.array(id).max(SET_PICTURES_MAX) }).strict(),
  z.object({ op: z.literal('caption'), picture: id, label: words(200).optional(), caption: words(4000).optional() }).strict(),
  z.object({ op: z.literal('layout'), layout: z.enum(PICTURE_LAYOUTS) }).strict(),
  z.object({ op: z.literal('note'), picture: id, x: share, y: share, text: words(4000).min(1) }).strict(),
  z.object({ op: z.literal('answer'), note: id, text: words(4000).min(1) }).strict(),
  z.object({ op: z.literal('done'), note: id, done: z.boolean() }).strict()
])
export type PictureOp = z.infer<typeof PictureOp>
export const PictureOps = z.array(PictureOp).min(1).max(50)

/**
 * A set as his window reads it: `src` is a `tempcode-asset://` URL of the set's host; `by` is a thread id, `you`, or
 * `someone` where the host cannot vouch for who wrote it (a set written outside Docket). `layout` is the set's default;
 * switching layouts is the window's own choice and never a write.
 */
export type PictureSetView = {
  id: string
  title: string
  rev: number
  layout: PictureLayout
  private: boolean
  /** Whether his edits can be written here; false hides every edit, never offers one that will fail. */
  editable: boolean
  pictures: (Omit<SetPicture, 'entry'> & { src: string })[]
  notes: SetNote[]
  /** The threads named in `by`, by id. */
  names: Record<string, string>
}

/** A set changed on its host: the window that shows it reads it again. */
export type PicturesPush = { push: 'resources-pictures'; id: string; rev: number }

const resourceId = z.string().min(1).max(256)
export const ResourcesPicturesRequestSchemas = [
  // → PictureSetView. `watch` sends this socket `resources-pictures` pushes until it closes.
  z.object({ id: z.string(), method: z.literal('resources.pictures.get'), params: z.object({ id: resourceId, watch: z.boolean().optional() }) }),
  // → PictureSetView after the ops, as one write.
  z.object({ id: z.string(), method: z.literal('resources.pictures.edit'), params: z.object({ id: resourceId, ops: PictureOps }) }),
  // → { id }: a new set of his in the scope's house (a master's, else the project's or the workspace's own).
  z.object({
    id: z.string(),
    method: z.literal('resources.pictures.new'),
    params: z.object({
      scope: z.union([z.object({ master: resourceId }), z.object({ project: resourceId }), z.object({ workspace: resourceId })]),
      title: z.string().trim().min(1).max(200),
      ops: PictureOps
    })
  })
] as const
