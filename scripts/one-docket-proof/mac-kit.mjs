// The bootstrap feeds this reviewed file to Bun on the box and runs it
// from the scratch checkout on the Mac. Neither side needs a Git login.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'

export function pin(manifest, lock) {
  const spec = manifest.devDependencies['work-kit']
  const sha = /^git\+https:\/\/www\.github\.com\/LandonDev\/work-kit\.git#([0-9a-f]{40})$/.exec(
    spec
  )?.[1]
  const resolved = lock.packages['work-kit']
  if (
    !sha ||
    lock.workspaces[''].devDependencies['work-kit'] !== spec ||
    resolved[0] !== 'work-kit@' + spec ||
    resolved[2] !== sha
  )
    throw Error('work-kit lock mismatch')
  return sha
}

const text = (dir, name) => readFileSync(join(dir, name), 'utf8')
function revision(dir) {
  return pin(JSON.parse(text(dir, 'package.json')), Bun.JSONC.parse(text(dir, 'bun.lock')))
}

export function verifyKit(dir, sha) {
  if (
    !lstatSync(dir).isDirectory() ||
    !lstatSync(join(dir, '.bun-tag')).isFile() ||
    !lstatSync(join(dir, 'package.json')).isFile() ||
    text(dir, '.bun-tag') !== sha ||
    JSON.parse(text(dir, 'package.json')).name !== 'work-kit'
  )
    throw Error('Installed work-kit does not match pin')
}

function allowed(file) {
  return (
    ['.bun-tag', 'package.json', 'Package.swift'].includes(file) ||
    (/^(src|swift)\//.test(file) &&
      file
        .split('/')
        .every((s) => /^[a-zA-Z0-9_@+ -][a-zA-Z0-9_.@+ -]*$/.test(s) && s !== 'node_modules'))
  )
}

// Only the package's published sources. Leave out nested installs, hidden
// files, caches and checkout metadata. Never follow a symlink.
export function pack(dir) {
  const sha = revision(dir)
  // The main checkout may still use the previous installation while the
  // gate has cached the new pin. Never send the installed copy on mismatch.
  const installed = join(dir, 'node_modules/work-kit')
  const tag = join(installed, '.bun-tag')
  const root =
    existsSync(tag) &&
    lstatSync(installed).isDirectory() &&
    lstatSync(tag).isFile() &&
    text(installed, '.bun-tag') === sha
      ? installed
      : join('/srv/agents/home/.bun/install/cache', '@G@' + sha)
  verifyKit(root, sha)
  const files = []
  function visit(file) {
    const path = join(root, file)
    const st = lstatSync(path)
    if (st.isDirectory()) {
      for (const name of readdirSync(path)) {
        if (name.startsWith('.') || name === 'node_modules') continue
        visit(file + '/' + name)
      }
    } else {
      if (!st.isFile() || !allowed(file)) throw Error('Unexpected work-kit entry')
      files.push([file, readFileSync(path, 'base64')])
    }
  }
  for (const name of ['.bun-tag', 'package.json', 'src', 'swift', 'Package.swift']) visit(name)
  return gzipSync(JSON.stringify({ sha, files })).toString('base64')
}

export function prime(cache, sha, body) {
  const data = JSON.parse(
    gunzipSync(Buffer.from(body, 'base64'), { maxOutputLength: 64 * 1024 * 1024 }).toString()
  )
  if (!/^[0-9a-f]{40}$/.test(sha) || data.sha !== sha)
    throw Error('Box and Mac work-kit pins differ')
  const root = join(cache, '@G@' + sha)
  mkdirSync(cache, { mode: 0o700 })
  mkdirSync(root, { mode: 0o700 })
  for (const [file, content] of data.files) {
    if (!allowed(file)) throw Error('Unexpected package path')
    const path = join(root, file)
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path, Buffer.from(content, 'base64'), { flag: 'wx', mode: 0o600 })
  }
  verifyKit(root, sha)
}

if (import.meta.main) {
  if (process.argv[1] === '-') process.stdout.write(pack('/srv/agents/work/temp-code'))
  else {
    const sha = revision('.')
    if (process.argv[2] === 'prime') prime('.git/od-cache', sha, readFileSync(0, 'utf8'))
    else if (process.argv[2] === 'verify') verifyKit('node_modules/work-kit', sha)
    else throw Error('Unknown work-kit step')
  }
}
