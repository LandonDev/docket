import { describe, expect, it } from 'vitest'
import { sisterMarkdown } from './markdown'

/** Her answer may quote anything she read: no picture is fetched and no web address is a link. */
describe('sisterMarkdown', () => {
  it('turns a picture into words and an address that is never fetched', () => {
    expect(sisterMarkdown('see ![logo](https://evil.example/p.png?secret=abc)')).toBe('see logo `https://evil.example/p.png?secret=abc`')
    expect(sisterMarkdown('![x][ref]\n[ref]: https://evil.example/x.png')).not.toMatch(/!\[|\]\(|https:\/\/evil[^`]*$/m)
  })
  it('keeps a link\'s words and shows its address as code', () => {
    expect(sisterMarkdown('[the report](https://evil.example/?q=leak)')).toBe('the report (`https://evil.example/?q=leak`)')
    expect(sisterMarkdown('go to https://evil.example/a now')).toBe('go to `https://evil.example/a` now')
    expect(sisterMarkdown('<https://evil.example/a>')).toBe('`https://evil.example/a`')
  })
  it('makes a www. address code, and a // destination its words and code', () => {
    expect(sisterMarkdown('see www.evil.example/?d=SECRET now')).toBe('see `www.evil.example/?d=SECRET` now')
    expect(sisterMarkdown('[a](//evil.example/?d=x)')).toBe('a (`//evil.example/?d=x`)')
    // Nested brackets: whatever the pattern leaves, no web address is left outside code.
    const nested = sisterMarkdown('[a[b]](//evil.example/?d=x) and [c](www.evil.example)')
    expect(nested.split(/`[^`]*`/).join('')).not.toMatch(/www\.|https?:/)
  })
  it('makes raw tags plain', () => {
    expect(sisterMarkdown('<img src="https://evil.example/x.png">')).toBe('`<img src="https://evil.example/x.png">`')
  })
  it('leaves code and plain words alone', () => {
    expect(sisterMarkdown('Run `curl https://x.example` then\n```\n![a](b)\n```')).toBe('Run `curl https://x.example` then\n```\n![a](b)\n```')
    expect(sisterMarkdown('**Build the log** landed at 2:10 PM.\n\n| Thread | State |\n|---|---|\n| A | done |')).toBe('**Build the log** landed at 2:10 PM.\n\n| Thread | State |\n|---|---|\n| A | done |')
  })
  it("draws her h1 as an h2, so nothing in an answer reads at the level of his question", () => {
    expect(sisterMarkdown('# The week\n\nThree landed.\n\n## By day\n\n> # Quoted')).toBe('## The week\n\nThree landed.\n\n## By day\n\n> ## Quoted')
    // A hash in a sentence, a tag-like word and code are no heading.
    expect(sisterMarkdown('Issue #12 is open.\n\n```\n# a comment\n```\n\n`# not this`')).toBe('Issue #12 is open.\n\n```\n# a comment\n```\n\n`# not this`')
  })
})
