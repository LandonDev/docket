import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * ios/TempCode/project.yml is what xcodegen writes Info.plist and the project
 * from at every build; these pins keep the iPhone Duo's contract
 * (docs/IOS-DESIGN.md "iPhone Duo") and the iPad's ("iPad"): a phone's
 * orientations and an iPad's, the 27.0 target, the iPhone and iPad family
 * said on every target, no UIRequiresFullScreen (Apple honours it, and
 * it would only shrink the app without opting it out of resizing), and
 * which target compiles the shared design files.
 */
const yml = readFileSync(resolve(import.meta.dirname, '../ios/TempCode/project.yml'), 'utf8')
const project = readFileSync(resolve(import.meta.dirname, '../ios/TempCode/TempCode.xcodeproj/project.pbxproj'), 'utf8')
const appPlist = readFileSync(resolve(import.meta.dirname, '../ios/TempCode/Info.plist'), 'utf8')
const targets = ['TempCode', 'TempCodeActivity', 'TempCodeNotificationService', 'TempCodeShare', 'TempCodeUITests']

describe('ios/TempCode/project.yml', () => {
  const phone = ['UIInterfaceOrientationPortrait', 'UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight']
  const pad = ['UIInterfaceOrientationPortrait', 'UIInterfaceOrientationPortraitUpsideDown', 'UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight']
  const ymlList = (key: string) => {
    const block = yml.match(new RegExp(`\\n {8}${key}:\\n((?: {10}- .*\\n)+)`))?.[1] ?? ''
    return block.split('\n').filter(Boolean).map((l) => l.trim().replace(/^- /, ''))
  }
  const plistList = (key: string) => {
    const block = appPlist.match(new RegExp(`<key>${key}</key>\\s*<array>([\\s\\S]*?)</array>`))?.[1] ?? ''
    return [...block.matchAll(/<string>(.*?)<\/string>/g)].map((m) => m[1])
  }

  it('a phone allows portrait and both landscapes, never upside down', () => {
    expect(ymlList('UISupportedInterfaceOrientations')).toEqual(phone)
    expect(plistList('UISupportedInterfaceOrientations')).toEqual(phone)
  })

  it('an iPad turns every way, in the yml and the checked-in plist', () => {
    expect(ymlList('UISupportedInterfaceOrientations~ipad')).toEqual(pad)
    expect(plistList('UISupportedInterfaceOrientations~ipad')).toEqual(pad)
  })

  it("targets iOS 27.0 (one minimum with work-kit's LifeKit)", () => {
    expect(yml).toMatch(/deploymentTarget:\n\s+iOS: "27\.0"/)
    expect(yml).toContain('IPHONEOS_DEPLOYMENT_TARGET: "27.0"')
  })

  it('names the iPhone and iPad family on every target, and nowhere a family of one', () => {
    for (const target of targets) {
      const block = yml.match(new RegExp(`^  ${target}:\\n([\\s\\S]*?)(?=^  [A-Za-z].*:\\n|^schemes:)`, 'm'))?.[1] ?? ''
      expect(block, target).toMatch(/\n {4}settings:\n {6}base:\n[\s\S]*? {8}TARGETED_DEVICE_FAMILY: "1,2"\n/)
    }
    expect(yml.match(/TARGETED_DEVICE_FAMILY/g)).toHaveLength(targets.length)
    // The generated project says the same: two configurations a target, and no project-level family of its own.
    const families = [...project.matchAll(/TARGETED_DEVICE_FAMILY = (.*?);/g)].map((m) => m[1])
    expect(families).toHaveLength(targets.length * 2)
    expect(new Set(families)).toEqual(new Set(['"1,2"']))
  })

  it("builds no x86_64 simulator slice (convex-swift has none) and names the accent asset LifeKit's ink reads", () => {
    expect(yml).toContain('EXCLUDED_ARCHS[sdk=iphonesimulator*]: x86_64')
    expect(yml).toContain('ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME: AccentColor')
    // Sources/Assets.xcassets/AppIcon.appiconset, made by `bun run icons`.
    expect(yml).toContain('ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon')
    expect(existsSync(resolve(import.meta.dirname, '../ios/TempCode/Sources/Assets.xcassets/AppIcon.appiconset/AppIcon.png'))).toBe(true)
  })

  it('links the shared tokens and their generated values to the client package in the Live Activity', () => {
    const activity = yml.match(/^  TempCodeActivity:\n([\s\S]*?)(?=^  [A-Za-z].*:\n)/m)?.[1] ?? ''
    expect(activity).toContain('path: Sources/Design/Tokens.swift')
    expect(activity).toContain('path: Sources/Design/TokenValues.swift')
    expect(activity).toMatch(/dependencies:\n[\s\S]*?- package: TempCodeClient\n\s+product: TempCodeClient/)
  })

  it("compiles the tokens and the root look (inks, tint, spinner) into Save to TempCode, and the tracked project says so", () => {
    const share = yml.match(/^  TempCodeShare:\n([\s\S]*?)(?=^  [A-Za-z].*:\n)/m)?.[1] ?? ''
    for (const file of ['Tokens.swift', 'TokenValues.swift', 'RootLook.swift']) expect(share).toContain(`path: Sources/Design/${file}`)
    const pbxproj = readFileSync(resolve(import.meta.dirname, '../ios/TempCode/TempCode.xcodeproj/project.pbxproj'), 'utf8')
    // One build file per target that compiles it: the app, the Live Activity and the share extension for the values; the app and the share for the root look.
    expect(pbxproj.match(/\/\* TokenValues\.swift in Sources \*\/ = \{isa = PBXBuildFile/g)?.length).toBe(3)
    expect(pbxproj.match(/\/\* RootLook\.swift in Sources \*\/ = \{isa = PBXBuildFile/g)?.length).toBe(2)
  })

  it('gives the Live Activity and Save to TempCode the glyphs, their catalog and the kit the share sheet draws with', () => {
    const activity = yml.match(/^  TempCodeActivity:\n([\s\S]*?)(?=^  [A-Za-z].*:\n)/m)?.[1] ?? ''
    for (const file of ['Glyphs.swift', 'Glyph.swift', 'Icon.swift']) expect(activity).toContain(`path: Sources/Design/${file}`)
    expect(activity).toContain('path: Sources/Icons.xcassets')
    const share = yml.match(/^  TempCodeShare:\n([\s\S]*?)(?=^  [A-Za-z].*:\n)/m)?.[1] ?? ''
    for (const file of ['Motion.swift', 'Icon.swift', 'Glyph.swift', 'Glyphs.swift', 'Lists.swift', 'Pressable.swift', 'Buttons.swift', 'Glass.swift', 'Controls.swift', 'Bones.swift']) {
      expect(share).toContain(`path: Sources/Design/${file}`)
    }
    expect(share).toContain('path: Sources/Icons.xcassets')
    // SheetShape.swift notes the app's layout probe, which the extension does not compile.
    expect(share).not.toContain('path: Sources/Design/SheetShape.swift')
  })

  it('never requires full screen', () => {
    expect(yml).not.toContain('UIRequiresFullScreen')
  })

  it('says why it asks for the microphone and speech recognition (the voice note), in the yml and the checked-in plist', () => {
    const plist = readFileSync(resolve(import.meta.dirname, '../ios/TempCode/Info.plist'), 'utf8')
    for (const key of ['NSMicrophoneUsageDescription', 'NSSpeechRecognitionUsageDescription']) {
      expect(yml).toMatch(new RegExp(`\\n\\s+${key}: \\S`))
      expect(plist).toContain(`<key>${key}</key>`)
    }
  })

  it('says why it asks for the camera (the receipt), in the yml and the checked-in plist', () => {
    const plist = readFileSync(resolve(import.meta.dirname, '../ios/TempCode/Info.plist'), 'utf8')
    expect(yml).toMatch(/\n\s+NSCameraUsageDescription: \S/)
    expect(plist).toContain('<key>NSCameraUsageDescription</key>')
  })

  it('says why it asks for Face ID (the check before an outward press), in the yml and the checked-in plist', () => {
    const plist = readFileSync(resolve(import.meta.dirname, '../ios/TempCode/Info.plist'), 'utf8')
    expect(yml).toMatch(/\n\s+NSFaceIDUsageDescription: \S/)
    expect(plist).toContain('<key>NSFaceIDUsageDescription</key>')
  })

  it('builds Save to TempCode as a share extension in the app group, linking the client and the contract and never LifeKit', () => {
    const share = yml.match(/^  TempCodeShare:\n([\s\S]*?)(?=^  [A-Za-z].*:\n)/m)?.[1] ?? ''
    expect(share).toContain('type: app-extension')
    expect(share).toContain('NSExtensionPointIdentifier: com.apple.share-services')
    expect(share).toContain('PRODUCT_BUNDLE_IDENTIFIER: dev.landon.tempcode.ios.share')
    expect(share).toMatch(/com\.apple\.security\.application-groups:\n\s+- group\.dev\.landon\.tempcode/)
    // Ten files or pictures and three movies, and nothing else wakes it.
    expect(share).toContain('NSExtensionActivationSupportsFileWithMaxCount: 10')
    expect(share).toContain('NSExtensionActivationSupportsImageWithMaxCount: 10')
    expect(share).toContain('NSExtensionActivationSupportsMovieWithMaxCount: 3')
    expect(share).not.toMatch(/SupportsText|SupportsWebURL|SupportsWebPage/)
    const deps = share.match(/dependencies:\n((?: {6}.*\n)+)/)?.[1] ?? ''
    expect(deps).toContain('product: TempCodeClient')
    expect(deps).toContain('product: TempCodeContract')
    expect(share).not.toMatch(/product: LifeKit/)
    // Its isolation is the app's: the target sets none of its own.
    expect(share).not.toContain('SWIFT_DEFAULT_ACTOR_ISOLATION')
    // The app embeds it and the scheme builds it.
    expect(yml).toMatch(/- target: TempCodeNotificationService\n\s+- target: TempCodeShare/)
    expect(yml).toContain('TempCodeShare: all')
    // The checked-in plist and entitlements say the same.
    const plist = readFileSync(resolve(import.meta.dirname, '../ios/TempCode/ShareExtension/Info.plist'), 'utf8')
    expect(plist).toContain('<string>com.apple.share-services</string>')
    expect(plist).toContain('<key>NSExtensionActivationSupportsMovieWithMaxCount</key>')
    expect(readFileSync(resolve(import.meta.dirname, '../ios/TempCode/ShareExtension/ShareExtension.entitlements'), 'utf8')).toContain('<string>group.dev.landon.tempcode</string>')
  })

  it("keeps the launch screen the Duo prepare page asks for, on the page's ground in both themes", () => {
    expect(yml).toMatch(/\n {8}UILaunchScreen:\n {10}UIColorName: LaunchGround\n/)
    const plist = readFileSync(resolve(import.meta.dirname, '../ios/TempCode/Info.plist'), 'utf8')
    expect(plist).toMatch(/<key>UILaunchScreen<\/key>\s*<dict>\s*<key>UIColorName<\/key>\s*<string>LaunchGround<\/string>\s*<\/dict>/)
    const set = JSON.parse(readFileSync(resolve(import.meta.dirname, '../ios/TempCode/Sources/Assets.xcassets/LaunchGround.colorset/Contents.json'), 'utf8'))
    expect(set.colors).toHaveLength(2)
    expect(set.colors[0].appearances).toBeUndefined()
    expect(set.colors[1].appearances).toEqual([{ appearance: 'luminosity', value: 'dark' }])
  })
})
