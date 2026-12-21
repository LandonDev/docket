import { createHash } from 'node:crypto'
import {
  directorySchema,
  editSchema,
  receiptSchema,
  sameAccount,
  sectorErrors,
  validDirectory,
  type SectorAccount,
  type SectorEdit,
  type SectorError,
  type SectorReceipt,
  type SectorResult,
  type SectorSnapshot
} from '@shared/work/sectors'
import { givenHost } from '../../devices/hostRules'
import { mustBePerson } from '../../ownerAccess'
import type { Caller } from '../modules'
import type { LifeosSession } from './session'

export function requireScreen(by: Caller, cap: 'admin' | 'approve'): void {
  mustBePerson(by, cap)
  if (by.fromThread || by.via || by.caps.includes('device') || givenHost.managed() || (by.kind === 'remote' && givenHost.current()))
    throw new Error('forbidden: use a direct owner connection')
}

function failure(error: unknown): SectorError {
  const code = (error as { data?: { code?: unknown } })?.data?.code
  if (code === 'invalid-token' || code === 'not-signed-in') return 'unauthenticated'
  const parsed = sectorErrors.safeParse(code)
  if (parsed.success) return parsed.data
  if (error instanceof Error && /could not find public function|unknown (method|function)|function not found/i.test(error.message))
    return 'unsupported-version'
  return 'unreachable'
}

/** A directory read never trusts a previously delivered subscription value. Only the
 * invalidation counter travels on the ordinary status channel. */
export class SectorDirectory {
  private stop?: () => void
  private last: number | null = null
  private serial = 0
  private flight?: { key: string; promise: Promise<SectorResult<SectorSnapshot>> }
  constructor(
    private session: LifeosSession,
    private issuer: string,
    private changed: () => void
  ) {
    session.onChange((state) => {
      if (state.state !== 'connected') {
        this.stop?.()
        this.stop = undefined
        this.last = null
        this.flight = undefined
        this.serial++
      }
    })
  }

  get generation(): number | undefined {
    return this.serial || undefined
  }

  account(): SectorAccount | null {
    const state = this.session.state()
    const id = this.session.ownSessionId()
    if (state.state !== 'connected' || !id || !this.session.localProof()) return null
    // An opaque session tag lets a restarted client match a pending edit without a credential.
    return { issuer: this.issuer, ownerId: state.ownerId, session: createHash('sha256').update(id).digest('hex') }
  }

  current(account: SectorAccount): boolean {
    const live = this.account()
    return !!live && sameAccount(live, account)
  }

  private invalidate(): void {
    this.flight = undefined
    this.serial++
    this.changed()
  }

  async read(watch = false): Promise<SectorResult<SectorSnapshot>> {
    const account = this.account()
    if (!account) return { ok: false, code: this.session.state().state === 'unreachable' ? 'unreachable' : 'unauthenticated' }
    const epoch = this.session.generation()
    const serial = this.serial
    const flightKey = `${epoch}:${serial}:${account.ownerId}:${account.session}:${watch ? 1 : 0}`
    if (this.flight?.key === flightKey) return this.flight.promise
    const live = () => this.session.generation() === epoch && this.current(account)
    let run!: Promise<SectorResult<SectorSnapshot>>
    run = (async (): Promise<SectorResult<SectorSnapshot>> => {
      try {
        const data = await this.session.authorized<{ version?: unknown }>('query', 'sectors:directory', { version: 1 })
        if (!live()) return { ok: false, code: 'unauthenticated' }
        if (data?.version !== 1) return { ok: false, code: 'unsupported-version' }
        const result = directorySchema.safeParse(data)
        if (!result.success || !validDirectory(result.data)) return { ok: false, code: 'repair-required' }
        if (result.data.ownerId !== account.ownerId) return { ok: false, code: 'forbidden' }
        if (watch && !this.stop) {
          this.last = result.data.revision
          this.stop = this.session.subscribe(
            'sectors:directory',
            { version: 1 },
            (value) => {
              if (!live()) return
              const next = directorySchema.safeParse(value)
              if (!next.success || next.data.ownerId !== account.ownerId || next.data.revision !== this.last || this.last === null) {
                this.last = next.success ? next.data.revision : null
                this.invalidate()
              }
            },
            () => {
              if (live()) this.invalidate()
            }
          )
        }
        return { ok: true, value: { ...result.data, ...account } }
      } catch (err) {
        return { ok: false, code: live() ? failure(err) : 'unauthenticated' }
      } finally {
        if (this.flight?.promise === run) this.flight = undefined
      }
    })()
    this.flight = { key: flightKey, promise: run }
    return run
  }

  async active(account: SectorAccount | undefined, key: string | null): Promise<() => void> {
    if (!account || !this.current(account)) throw new Error('LifeOS account changed. Review the sector again.')
    const epoch = this.session.generation()
    const result = await this.read()
    if (!result.ok || !result.value.canManage || (key && !result.value.rows.some((r) => r.key === key && r.archivedAt === null)))
      throw new Error('This LifeOS sector is unavailable. Refresh and try again.')
    const check = () => {
      if (this.session.generation() !== epoch || !this.current(account)) throw new Error('LifeOS account changed.')
    }
    check()
    return check
  }

  async apply(input: SectorEdit): Promise<SectorResult<SectorReceipt>> {
    const { account, ...edit } = editSchema.parse(input)
    if (!this.current(account)) return { ok: false, code: 'forbidden' }
    const epoch = this.session.generation()
    const live = () => epoch === this.session.generation() && this.current(account)
    const result = await this.read()
    if (!result.ok) return result
    const proof = this.session.localProof()
    if (!result.value.canManage || !live() || !proof) return { ok: false, code: 'forbidden' }
    // Even a stale base revision may be a successful replay. LifeOS checks its receipt first.
    try {
      const answer = await this.session.authorized('action', 'sectors:apply', { ...edit, ...proof }, 1)
      if (!live()) return { ok: false, code: 'unauthenticated' }
      const parsed = receiptSchema.safeParse(answer)
      const change = edit.change
      if (
        !parsed.success ||
        parsed.data.operationId !== edit.operationId ||
        (change.kind === 'create' ? !parsed.data.key?.startsWith('s_') : parsed.data.key !== (change.kind === 'reorder' ? null : change.key))
      )
        return { ok: false, code: 'unreachable' }
      this.invalidate()
      return { ok: true, value: parsed.data }
    } catch (err) {
      return { ok: false, code: live() ? failure(err) : 'unauthenticated' }
    }
  }
}
