import { realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'

const inside = (path: string, root: string): boolean => {
  const r = relative(root, path)
  return r === '' || (r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r))
}

/**
 * The folder a project's ship step runs in (docs/agents/master-threads.md), from his words alone: the project's checkout
 * when he named none, his path from the root as he wrote it, or his path inside the checkout. A path inside the
 * checkout that climbs out, or that a link (which a thread can land) leads out of it, is refused, as is one that is
 * not there. The answer is the folder's real path, so the command starts where it was checked.
 */
export function shipFolder(checkout: string, cwd: string | undefined): { cwd: string } | { refused: string } {
  const wanted = cwd?.trim() ?? ''
  const target = !wanted ? checkout : isAbsolute(wanted) ? wanted : resolve(checkout, wanted)
  if (wanted && !isAbsolute(wanted) && !inside(target, checkout)) return { refused: `its folder ${wanted} climbs out of ${checkout}` }
  let real: string
  let root: string
  try {
    real = realpathSync(target)
    root = realpathSync(checkout)
  } catch {
    return { refused: `its folder ${target} is not there` }
  }
  if (inside(resolve(target), resolve(checkout)) && !inside(real, root)) return { refused: `its folder ${wanted || checkout} leads out of ${checkout} through a link` }
  return { cwd: real }
}
