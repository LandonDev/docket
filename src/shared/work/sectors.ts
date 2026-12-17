import { z } from 'zod'

export const LEGACY_SECTORS = ['cosmic', 'hypixel', 'purdue', 'ref', 'unify', 'life'] as const
export const builtInSector = (key: string): boolean => LEGACY_SECTORS.some((k) => k === key)
const custom = z.string().regex(/^s_[0-9a-f]{24}$/)
const key = z.union([z.enum(LEGACY_SECTORS), custom])
const revision = z.number().int().nonnegative()
export const sectorLabel = z
  .string()
  .max(320)
  .refine(
    (value) =>
      !/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}\p{Cs}]/u.test(value) &&
      /[\p{L}\p{N}\p{P}\p{S}]/u.test(value) &&
      [...value.trim().normalize('NFC')].length <= 80
  )
const row = z.object({
  key,
  label: sectorLabel,
  order: revision,
  taskPrefix: z.string().min(1).max(16),
  builtIn: z.boolean(),
  archivedAt: revision.nullable()
})
export const directorySchema = z.object({
  version: z.literal(1),
  ownerId: z.string().min(1),
  revision: revision.nullable(),
  canManage: z.boolean(),
  rows: z.array(row).max(128)
})
export const accountSchema = z
  .object({
    issuer: z.string().min(1),
    ownerId: z.string().min(1),
    session: z.string().min(1)
  })
  .strict()
export const snapshotSchema = directorySchema.extend({ issuer: z.string().min(1), session: z.string().min(1) })
export const sectorChange = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('create'), label: sectorLabel }).strict(),
  z.object({ kind: z.literal('rename'), key, label: sectorLabel }).strict(),
  z.object({ kind: z.literal('reorder'), keys: z.array(key).max(128) }).strict(),
  z.object({ kind: z.literal('archive'), key: custom }).strict(),
  z.object({ kind: z.literal('restore'), key: custom }).strict()
])
export const editSchema = z
  .object({
    version: z.literal(1),
    account: accountSchema,
    operationId: z.string().uuid(),
    baseRevision: revision,
    change: sectorChange
  })
  .strict()
export const receiptSchema = z.object({
  version: z.literal(1),
  operationId: z.string().uuid(),
  revision,
  key: key.nullable()
})
export const sectorErrors = z.enum([
  'conflict',
  'operation-reused',
  'invalid-label',
  'duplicate-label',
  'invalid-order',
  'invalid-request',
  'protected',
  'invalid-state',
  'archived',
  'limit',
  'not-found',
  'invalid-sectors',
  'unauthenticated',
  'forbidden',
  'unsupported-version',
  'sector-version-required',
  'repair-required',
  'unreachable'
])
export type SectorError = z.infer<typeof sectorErrors>
export type SectorAccount = z.infer<typeof accountSchema>
export type SectorSnapshot = z.infer<typeof snapshotSchema>
export type SectorEdit = z.infer<typeof editSchema>
export type SectorChange = SectorEdit['change']
export type SectorReceipt = z.infer<typeof receiptSchema>
export type SectorResult<T> = { ok: true; value: T } | { ok: false; code: SectorError }
export const accountOf = ({ issuer, ownerId, session }: SectorAccount): SectorAccount => ({ issuer, ownerId, session })
export const sameAccount = (a: SectorAccount, b: SectorAccount): boolean =>
  a.issuer === b.issuer && a.ownerId === b.ownerId && a.session === b.session

export function validDirectory(d: z.infer<typeof directorySchema>): boolean {
  const active = d.rows.filter((r) => r.archivedAt === null)
  return (
    d.canManage === (d.revision !== null) &&
    new Set(d.rows.map((r) => r.key)).size === d.rows.length &&
    d.rows.every(
      (r, i) => r.builtIn === builtInSector(r.key) && (i < active.length ? r.archivedAt === null && r.order === i : !r.builtIn && d.canManage)
    )
  )
}
