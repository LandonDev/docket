import type { WorkModule } from '../modules'
import { registerFileMoved } from '../files/hooks'
import { refuseRunWrites } from './runRecord'
import { ensureResources, Store } from './store'

export const resources: WorkModule = {
  id: 'resources',
  ensure: ensureResources,
  start(ctx) {
    const store = new Store(ctx)
    const moved = registerFileMoved((from, to, at) => {
      if (ctx.db === at.db && from.at === 'file' && to.at === 'file') store.moved(from.path, to.path)
    })
    const runs = refuseRunWrites()
    return () => {
      moved()
      runs()
    }
  }
}
