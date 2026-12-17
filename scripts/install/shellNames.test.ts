import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

it('braces shell names before non-ASCII bytes on macOS', () => {
  const errors: string[] = []
  for (const folder of ['install', 'mac']) {
    const root = join(__dirname, '..', folder)
    for (const file of readdirSync(root, { recursive: true })) {
      if (!file.endsWith('.sh')) continue
      const lines = readFileSync(join(root, file), 'latin1').split('\n')
      lines.forEach((line, index) => {
        for (const [, name] of line.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)(?=[\x80-\xff])/g)) {
          errors.push(
            `scripts/${folder}/${file}:${index + 1}: write \${${name}}: macOS's /bin/sh (bash 3.2) reads the next bytes into the name`
          )
        }
      })
    }
  }
  expect(errors).toEqual([])
})
