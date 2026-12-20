import { describe, expect, it, vi } from 'vitest'
import { classOfAddress, FENCE_WORDS, navigationRefusal, requestRefusal, routeOf, type FenceFacts } from './fence'

/** A thread with a dev server on 127.0.0.1:5173, on a computer whose Docket answers at docket.example. */
const facts: FenceFacts = { server: (port) => (port === 5173 ? '127.0.0.1' : null), own: (url) => new URL(url).hostname === 'docket.example', self: () => false, near: () => false }
const none: FenceFacts = { server: () => null, own: () => false, self: () => false, near: () => false }

describe("the browser's fence", () => {
  it('knows this computer, his networks and the public internet apart, in every spelling of an address', () => {
    for (const a of ['127.0.0.1', '127.8.9.1', '::1', '[::1]', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1']) expect(classOfAddress(a), a).toBe('loopback')
    for (const a of [
      '0.0.0.0', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '100.127.255.254', '169.254.169.254', '169.254.0.1', '192.0.0.8', '198.18.0.1', '224.0.0.251', '255.255.255.255',
      '::', 'fe80::1', 'fe80::1%en0', 'fd00:ec2::254', 'fc00::1', 'ff02::1', '2001:db8::1', '2002:7f00:1::', '2001:0:1::1', '::ffff:10.0.0.1', '::ffff:169.254.169.254', '64:ff9b::a00:1', '::10.0.0.1', 'fec0::1'
    ])
      expect(classOfAddress(a), a).toBe('private')
    for (const a of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8', '64:ff9b::808:808']) expect(classOfAddress(a), a).toBe('public')
    for (const a of ['example.com', 'localhost', '127.1', '300.1.1.1', '']) expect(classOfAddress(a), a).toBeNull()
  })

  it('lets a page ask the public web, and its own data', () => {
    for (const url of ['https://example.com/a', 'http://example.com:8080/', 'wss://example.com/socket', 'https://93.184.216.34/', 'data:text/plain,hi', 'blob:https://example.com/1f', 'about:blank']) expect(requestRefusal(url, none), url).toBeNull()
  })

  it('refuses every scheme but the web: no file, no app page, no asset, no browser page', () => {
    for (const url of ['file:///etc/passwd', 'tempcode-app://app/index.html', 'tempcode-asset://file/t/x.png', 'chrome://gpu', 'devtools://devtools/bundled/inspector.html', 'ftp://example.com/', 'view-source:https://example.com', 'filesystem:https://example.com/temporary/x', 'javascript:alert(1)'])
      expect(requestRefusal(url, facts), url).toBe(FENCE_WORDS.scheme)
    expect(requestRefusal('not a url', facts)).toBe(FENCE_WORDS.address)
  })

  it('refuses this computer: every loopback port and name, in every spelling, but the thread\'s own dev server at its literal address', () => {
    // Docket's local server, its gateway, its app tools, the dev renderer, another thread's server: all only "a loopback port"
    for (const url of [
      'http://127.0.0.1:8787/', 'http://localhost:5174/', 'ws://127.0.0.1:9224/devtools/browser', 'http://[::1]:5173/', 'http://127.0.0.2:5173/', 'http://2130706433:8787/', 'http://0x7f.0.0.1:8787/', 'http://127.1:8787/',
      'http://[::ffff:127.0.0.1]:5173/', 'http://app.localhost:8787/', 'http://localhost.:8787/', 'https://127.0.0.1/'
    ])
      expect(requestRefusal(url, facts), url).toBe(FENCE_WORDS.local)
    expect(requestRefusal('http://127.0.0.1:5173/checkout', facts)).toBeNull()
    expect(requestRefusal('ws://127.0.0.1:5173/hmr', facts)).toBeNull()
    expect(requestRefusal('http://localhost:5173/checkout', facts)).toBeNull()
    // a thread with no server reaches no port at all
    expect(requestRefusal('http://127.0.0.1:5173/', none)).toBe(FENCE_WORDS.local)
  })

  it('refuses his LAN, his tailnet, link-local and the cloud metadata address', () => {
    for (const url of ['http://192.168.1.1/', 'http://10.0.0.5:3000/', 'http://100.101.102.103:8443/', 'http://169.254.169.254/latest/meta-data/', 'http://[fd00:ec2::254]/', 'http://[fe80::1]/', 'http://0.0.0.0:8787/', 'http://[::]:8787/', 'ws://172.20.0.2/'])
      expect(requestRefusal(url, facts), url).toBe(FENCE_WORDS.network)
  })

  it("refuses this computer's own public addresses as it refuses loopback: they reach every listener bound to all of them", () => {
    const mine: FenceFacts = { ...facts, near: () => false, self: (a) => a === '2601:db8:1:2::abcd' || a === '2601:0db8:0001:0002:0000:0000:0000:abcd' || a === '203.0.113.9' || a === '8.8.4.4' }
    expect(requestRefusal('http://[2601:db8:1:2::abcd]:3000/', mine)).toBe(FENCE_WORDS.local)
    expect(requestRefusal('http://8.8.4.4:5000/', mine)).toBe(FENCE_WORDS.local)
    expect(routeOf('mine.example', 3000, ['2601:db8:1:2::abcd'], mine)).toBeNull()
    expect(routeOf('mixed.example', 443, ['93.184.216.34', '8.8.4.4'], mine)).toBeNull()
    expect(routeOf('8.8.4.4', 22, ['8.8.4.4'], mine)).toBeNull()
    expect(routeOf('example.com', 443, ['93.184.216.34'], mine)).toEqual(['93.184.216.34'])
  })

  it('reads this computer\'s own addresses from its interfaces, in every spelling', async () => {
    const { networkInterfaces } = await import('node:os')
    const { isOwnAddress } = await import('./fence')
    const all = Object.values(networkInterfaces()).flatMap((rows) => rows ?? [])
    for (const row of all) expect(isOwnAddress(row.address.split('%')[0]!), row.address).toBe(true)
    expect(isOwnAddress('93.184.216.34')).toBe(all.some((r) => r.address === '93.184.216.34'))
  })

  it("refuses his own networks, IPv6 too: any address inside a prefix of this computer's own interfaces", async () => {
    const { networksOf, withinNetworks } = await import('./fence')
    // 2001:db8::/32 is the documentation range, refused whatever the network; a public prefix shows the rule itself
    const nets = networksOf([{ cidr: '2a0e:1:2:3::abc/64' }, { cidr: '192.168.7.20/24' }, { cidr: '127.0.0.1/8', internal: true }, { cidr: 'fe80::1/128' }])
    const home: FenceFacts = { ...facts, self: () => false, near: (a) => withinNetworks(a, nets) }
    expect(requestRefusal('http://[2a0e:1:2:3::1]/', home)).toBe(FENCE_WORDS.network)
    expect(routeOf('x.example', 80, ['2a0e:1:2:3::99'], home)).toBeNull()
    expect(routeOf('x.example', 80, ['93.184.216.34', '2a0e:1:2:3::99'], home)).toBeNull()
    expect(routeOf('x.example', 80, ['2a0e:1:2:9::1'], home)).toEqual(['2a0e:1:2:9::1'])
    expect(requestRefusal('http://[2a0e:1:2:9::1]/', home)).toBeNull()
    expect(requestRefusal('http://[2001:db8:1:2::1]/', home)).toBe(FENCE_WORDS.network)
    expect(withinNetworks('192.168.7.1', nets)).toBe(true)
    expect(withinNetworks('192.168.8.1', nets)).toBe(false)
  })

  it('reads every spelling of an IPv4 address inside IPv6 as that address, for his networks and this computer alike', async () => {
    const { networksOf, withinNetworks } = await import('./fence')
    const nets = networksOf([{ cidr: '203.0.113.2/24' }])
    for (const a of ['203.0.113.9', '::ffff:203.0.113.9', '::ffff:0:203.0.113.9', '64:ff9b::203.0.113.9', '[::ffff:cb00:7109]']) expect(withinNetworks(a, nets), a).toBe(true)
    expect(withinNetworks('::ffff:203.0.114.9', nets)).toBe(false)
    // this computer's own public IPv4 address, as one interface row says it
    vi.resetModules()
    vi.doMock('node:os', async (original) => ({
      ...(await original<typeof import('node:os')>()),
      networkInterfaces: () => ({ en0: [{ address: '93.184.216.34', cidr: '93.184.216.34/24', family: 'IPv4', internal: false, netmask: '255.255.255.0', mac: '00:00:00:00:00:00' }] })
    }))
    try {
      const fresh = await import('./fence')
      for (const a of ['93.184.216.34', '::ffff:93.184.216.34', '::ffff:0:93.184.216.34', '64:ff9b::93.184.216.34', '::ffff:5db8:d822']) expect(fresh.isOwnAddress(a), a).toBe(true)
      const bare: FenceFacts = { server: () => null, own: () => false }
      expect(fresh.routeOf('x.test', 80, ['::ffff:93.184.216.34'], bare)).toBeNull()
      // a neighbour in his v4 network, in IPv6's spelling
      expect(fresh.routeOf('x.test', 80, ['::ffff:93.184.216.77'], bare)).toBeNull()
      expect(fresh.routeOf('x.test', 80, ['8.8.8.8'], bare)).toEqual(['8.8.8.8'])
    } finally {
      vi.doUnmock('node:os')
      vi.resetModules()
    }
  })

  it('takes an IPv4-translated address as the IPv4 address it holds', () => {
    expect(classOfAddress('::ffff:0:7f00:1')).toBe('loopback')
    expect(classOfAddress('::ffff:0:a00:1')).toBe('private')
    expect(classOfAddress('::ffff:0:808:808')).toBe('public')
  })

  it("refuses Docket's own pages by their public names", () => {
    expect(requestRefusal('https://docket.example/ui', facts)).toBe(FENCE_WORDS.docket)
    expect(requestRefusal('wss://docket.example/video/s1', facts)).toBe(FENCE_WORDS.docket)
  })

  it("holds a page's own frame to web pages: never a data: or blob: document in an address's place", () => {
    expect(navigationRefusal('https://example.com/', facts)).toBeNull()
    expect(navigationRefusal('about:blank', facts)).toBeNull()
    expect(navigationRefusal('http://127.0.0.1:5173/', facts)).toBeNull()
    for (const url of ['data:text/html,<script>1</script>', 'blob:https://example.com/1f', 'file:///Users/x/.ssh/id_rsa', 'tempcode-app://app/index.html', 'about:srcdoc']) expect(navigationRefusal(url, facts), url).toBe(FENCE_WORDS.scheme)
    expect(navigationRefusal('http://127.0.0.1:8787/', facts)).toBe(FENCE_WORDS.local)
  })

  it('routes a name only when every address it resolved to is public', () => {
    expect(routeOf('example.com', 443, ['93.184.216.34', '2606:2800:220:1::1'], facts)).toEqual(['93.184.216.34', '2606:2800:220:1::1'])
    // DNS rebinding: a public name that answers this computer, his LAN, or both kinds at once
    expect(routeOf('rebind.example', 80, ['127.0.0.1'], facts)).toBeNull()
    expect(routeOf('rebind.example', 5173, ['127.0.0.1'], facts)).toBeNull()
    expect(routeOf('rebind.example', 80, ['93.184.216.34', '192.168.1.1'], facts)).toBeNull()
    expect(routeOf('rebind.example', 80, ['169.254.169.254'], facts)).toBeNull()
    expect(routeOf('rebind.example', 80, ['::ffff:10.0.0.1'], facts)).toBeNull()
    expect(routeOf('nothing.example', 80, [], facts)).toBeNull()
    expect(routeOf('docket.example', 443, ['93.184.216.34'], facts)).toBeNull()
  })

  it("routes this computer only to the asker's own dev server, at the literal its listener answers on", () => {
    expect(routeOf('127.0.0.1', 5173, ['127.0.0.1'], facts)).toEqual(['127.0.0.1'])
    // `localhost` needs no resolver: it is pinned to the listener's own literal
    expect(routeOf('localhost', 5173, [], facts)).toEqual(['127.0.0.1'])
    expect(routeOf('localhost', 8787, [], facts)).toBeNull()
    expect(routeOf('127.0.0.1', 8787, ['127.0.0.1'], facts)).toBeNull()
    expect(routeOf('::1', 5173, ['::1'], facts)).toBeNull()
    expect(routeOf('127.0.0.1', 5173, ['127.0.0.1'], none)).toBeNull()
    expect(routeOf('192.168.1.1', 80, ['192.168.1.1'], facts)).toBeNull()
  })
})
