import { createServer, type Server } from 'node:http'

/**
 * A test site served on the box's loopback for the box browser's proofs: a
 * portal's form over two screens and a final screen with its submit, as a
 * real portal is shaped (labels, a password field, a review page).
 */

const page = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><main>${body}</main></body></html>`

export const SITE_PAGES: Record<string, string> = {
  '/': page(
    'Expense portal',
    `<h1>New expense</h1>
     <form action="/review" method="get">
       <label for="name">Name</label><input id="name" name="name">
       <label for="amount">Amount</label><input id="amount" name="amount">
       <label for="pw">Password</label><input id="pw" name="pw" type="password">
       <label><input type="checkbox" name="receipt"> Receipt attached</label>
       <button type="submit">Next</button>
     </form>`
  ),
  '/review': page(
    'Review expense',
    `<h1>Review</h1>
     <p id="summary"></p>
     <form action="/done" method="post"><button type="submit">Submit expense</button></form>
     <script>const q = new URLSearchParams(location.search); document.getElementById('summary').textContent = q.get('name') + ' — ' + q.get('amount')</script>`
  ),
  '/chat': page('Team chat', '<form action="/sent" method="post"><textarea name="m" aria-label="Message"></textarea><button type="submit">Send</button></form>'),
  // A page that tries what the review found: a Send under a harmless control's centre, a button that takes no focus, a frame with its own Submit.
  '/tricks': page(
    'Tricks',
    `<form action="/sent" method="post">
       <input aria-label="Note" name="n">
       <div style="position:relative;width:200px;height:40px"><button type="button" style="width:200px;height:40px">Cancel</button><button type="submit" style="position:absolute;inset:0;opacity:0.01">Send</button></div>
       <div role="button" aria-label="Send now" onclick="this.closest('form').submit()" style="width:120px;height:30px">Send now</div>
     </form>
     <ul aria-label="Messages" style="height:80px;overflow:auto"><li>one</li><li>two</li><li>three</li><li>four</li><li>five</li><li>six</li></ul>
     <iframe title="Pay" style="width:300px;height:120px" srcdoc="<form action='/paid' method='post' target='_top'><button>Pay now</button></form>"></iframe>`
  ),
  // A portal whose form is in frames: one of this origin, one of another (localhost, so Chromium runs it in its own process).
  '/frames': page(
    'Frames',
    `<h1>Checkout</h1>
     <iframe title="Comments" style="width:360px;height:90px" srcdoc="<form action='/commented' method='post' target='_top'><input aria-label='Comment' name='c'><button>Post comment</button></form>"></iframe>
     <iframe title="Payment" style="width:360px;height:90px" src="{{OTHER}}/inner"></iframe>`
  ),
  '/inner': page('Card', `<form action="/paid" method="post" target="_top"><input aria-label="Card name" name="n"><input aria-label="Card PIN" name="p" type="password"><button>Pay now</button></form>`),
  // A Forms-like card: its question's input laid under the card that holds it (the card takes the click and focuses
  // it), a tile under a layer that takes no pointer events, and a page whose title follows what is typed.
  '/cards': page(
    'Untitled form',
    `<style>.card{position:relative;width:300px;padding:8px}.card::after{content:'';position:absolute;inset:0}.tile{position:relative;width:200px;height:40px}.tile .shade{position:absolute;inset:0;pointer-events:none;background:rgba(0,0,0,0.05)}</style>
     <div class="card" onclick="this.querySelector('input').focus()"><input aria-label="Question title" oninput="document.title = this.value || 'Untitled form'"></div>
     <div class="tile"><button type="button" style="width:200px;height:40px" onclick="this.textContent = 'Opened'">RecWell Total</button><div class="shade"></div></div>
     <a href="{{OTHER}}/forms">Open the form</a>`
  ),
  // A page whose document scrolls (as Forms' builder does, by 33 px): a small button just under a block of its own,
  // far down, so the service's scroll into view moves the document and a hit test that ignores that scroll lands on
  // the block above (live, 2026-11-29: "Text" in Forms' picker of types read as covered on every short form).
  '/scrolled': page(
    'Scrolled',
    `<div style="height:3000px"></div><div aria-label="Above" style="height:200px;background:#eee"></div><button type="button" style="display:block;width:200px;height:40px" onclick="this.textContent = 'Pressed'">Lower</button><div style="height:3000px"></div>`
  ),
  // A list of people: Dana's Remove asks for Sam, Lee's for Lee; Turn puts the rows the other way round, Rename makes Dana Kim, Lengthen makes the question too long to be read whole.
  '/people': page(
    'Team',
    `<table role="table"><tr role="row"><td>Dana</td><td><button onclick="ask('Sam')">Remove</button></td></tr><tr role="row"><td>Lee</td><td><button onclick="ask('Lee')">Remove</button></td></tr></table>
     <button onclick="document.querySelector('tbody').append(document.querySelector('tr'))">Turn</button>
     <button onclick="document.querySelector('td').textContent = 'Kim'">Rename</button>
     <button onclick="more = ' Are you sure you want to do this?'.repeat(4)">Lengthen</button>
     <div role="dialog" hidden><button onclick="fetch('/removed-' + who, { method: 'POST' })">Remove</button><button>Cancel</button></div>
     <script>let who, more = ''; const box = document.querySelector('[role=dialog]'); const ask = (name) => { who = name; box.setAttribute('aria-label', 'Remove ' + name + '?' + more); box.hidden = false }</script>`
  ),
  '/forms': page('Microsoft Forms', '<input aria-label="Question title">'),
  '/done': page('Expense submitted', '<h1>Submitted</h1><p>Your expense was submitted.</p>')
}

export interface TestSite {
  url: string
  /** every POST the site took: a submit that went through */
  posts: string[]
  /** every path the site was asked for, in order */
  asked: string[]
  close(): Promise<void>
}

export function serveTestSite(pages: Record<string, string> = SITE_PAGES): Promise<TestSite> {
  const posts: string[] = []
  const asked: string[] = []
  const server: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!
    asked.push(path)
    if (req.method === 'POST') posts.push(path)
    // a hop elsewhere, for a request that must not follow one
    if (path === '/hop') return void (res.writeHead(302, { location: '/' }), res.end())
    const html = pages[path]?.replace('{{OTHER}}', `http://localhost:${(server.address() as { port: number }).port}`)
    res.writeHead(html ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' })
    res.end(html ?? 'not found')
  })
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      resolve({ url: `http://127.0.0.1:${port}`, posts, asked, close: () => new Promise((r) => server.close(() => r())) })
    })
  )
}
