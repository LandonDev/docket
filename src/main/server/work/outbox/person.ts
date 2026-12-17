import type { Caller } from '../modules'

export { mustBePerson, NOT_A_PERSON } from '../../ownerAccess'

/** Who a decision is recorded as: the owner at this host, or the owner through a paired device. */
export const person = (by: Caller): 'owner' | 'owner:remote' => (by.kind === 'local' ? 'owner' : 'owner:remote')
