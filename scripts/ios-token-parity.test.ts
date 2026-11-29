import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { themes } from '../src/renderer/src/lib/colourMath'
import { COLOUR_ASSETS, colourSet, CSS_PATH, render, swiftColour, swiftName, SWIFT_PATH, tokenChannels, TOKENS } from './gen-ios-tokens'

/* The phone holds the desktop's colours once, in TokenValues.swift, written by
 * scripts/gen-ios-tokens.ts from index.css (docs/IOS-DESIGN.md "Visual system").
 * This fails when the file differs from what the generator would write, so a
 * desktop token the phone has not taken shows here: run `bun run gen:ios-tokens`. */
const css = readFileSync(CSS_PATH, 'utf8')

describe("the phone's colour tokens", () => {
  it('are what the generator writes from index.css', () => {
    expect(readFileSync(SWIFT_PATH, 'utf8')).toBe(render(css))
  })

  it("give the app's AccentColor the primary and its LaunchGround the page's ground, both themes", () => {
    for (const asset of COLOUR_ASSETS) expect(readFileSync(asset.path, 'utf8'), asset.name).toBe(colourSet(css, asset.token))
    const set = JSON.parse(colourSet(css, 'background'))
    expect(set.colors[0].color.components).toEqual({ alpha: '1.000', blue: '1.000', green: '1.000', red: '1.000' })
    expect(set.colors[1].appearances).toEqual([{ appearance: 'luminosity', value: 'dark' }])
    // #141516
    expect(set.colors[1].color.components).toEqual({ alpha: '1.000', blue: (0x16 / 255).toFixed(3), green: (0x15 / 255).toFixed(3), red: (0x14 / 255).toFixed(3) })
  })

  it('take the values of the standard, in both themes', () => {
    const { dark, light } = themes(css)
    const hex = (theme: typeof dark, name: string) => swiftColour(tokenChannels(theme, name))
    expect(hex(dark, 'background')).toBe('TokenColor(0x141516)')
    expect(hex(light, 'background')).toBe('TokenColor(0xffffff)')
    expect(hex(dark, 'foreground')).toBe('TokenColor(0xe7e8ea)')
    expect(hex(light, 'muted-foreground')).toBe('TokenColor(0x545860)')
    expect(hex(dark, 'faint-foreground')).toBe('TokenColor(0x737478)')
    expect(hex(dark, 'primary')).toBe('TokenColor(0xf2f2f2)')
    expect(hex(light, 'accent')).toBe('TokenColor(0x0d63d3)')
    // A var() followed through the theme: dark's selected group step is muted.
    expect(hex(dark, 'sidebar-group-selected')).toBe(hex(dark, 'muted'))
    // A hairline stays thin; it is laid over whatever ground it crosses.
    expect(hex(dark, 'border')).toBe('TokenColor(0xffffff, alpha: 0.09)')
    expect(hex(light, 'input')).toBe('TokenColor(0x0f172a, alpha: 0.18)')
    // color-mix toward transparent keeps the colour and thins its alpha.
    expect(hex(light, 'skeleton')).toBe('TokenColor(0x13161c, alpha: 0.08)')
    expect(hex(dark, 'del-bg')).toBe('TokenColor(0xf87171, alpha: 0.12)')
  })

  it('name every token once, by the Swift spelling of its index.css name', () => {
    const names = TOKENS.flatMap((group) => group.names)
    expect(new Set(names).size).toBe(names.length)
    expect(swiftName('sidebar-group-hover')).toBe('sidebarGroupHover')
    expect(swiftName('add-bg-soft')).toBe('addBgSoft')
  })

  it('round each channel to a byte and an alpha to three places', () => {
    expect(swiftColour([0, 0.5, 1, 1])).toBe('TokenColor(0x0080ff)')
    expect(swiftColour([1, 1, 1, 0.12345])).toBe('TokenColor(0xffffff, alpha: 0.123)')
    // A channel out of gamut is clamped, never wrapped.
    expect(swiftColour([1.2, -0.1, 0.5, 1])).toBe('TokenColor(0xff0080)')
  })

  it('fail on a token index.css does not have', () => {
    expect(() => tokenChannels(themes(css).dark, 'no-such-token')).toThrow('index.css has no --no-such-token')
  })
})
