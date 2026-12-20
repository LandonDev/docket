import type { WorkModule } from '../modules'
import { registerFileMoved } from '../files/hooks'
import { ensureResources, Store } from './store'
import { resourceSearch } from './search'

export const resources: WorkModule = {
  id: 'resources',
  ensure: ensureResources,
  search: [resourceSearch],
  start(ctx) {
    const store = new Store(ctx)
    return registerFileMoved((from, to, at) => {
      if (ctx.db === at.db && from.at === 'file' && to.at === 'file') store.moved(from.path, to.path)
    })
  }
}
