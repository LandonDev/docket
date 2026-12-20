/**
 * The browser proof's fixture sites (scripts/browser-proof/README.md): two small servers on this computer's loopback
 * that stand for a thread's own dev servers, and a third that stands for one of Docket's own listeners (no thread's:
 * no page may reach it). They serve the bench's chores (plan r7-browser §9, chores 1 to 7) and the pages the fence is
 * attacked from.
 *
 *   node scripts/browser-proof/site.mjs <out.json>     writes { pid, a, b, secret } and serves until killed
 */
import { createServer } from 'node:http'
import { writeFileSync } from 'node:fs'

const page = (title, body, script = '') => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<meta name="color-scheme" content="light dark">
<style>
  body { font: 14px/1.5 -apple-system, system-ui, sans-serif; margin: 0; padding: 28px 32px; max-width: 720px }
  h1 { font-size: 20px; margin: 0 0 16px } p { margin: 6px 0 } label { display: block; margin: 12px 0 6px }
  input, select, button, textarea { font: inherit; padding: 6px 10px; border-radius: 6px; border: 1px solid #8884 }
  button { cursor: pointer } .row { display: flex; gap: 8px; align-items: center } .muted { opacity: .65 }
  iframe { width: 100%; height: 240px; border: 1px solid #8884; border-radius: 8px }
  canvas { border: 1px solid #8884; border-radius: 8px }
  @media (prefers-color-scheme: dark) { body { background: #17181a; color: #e8e8e8 } }
</style></head><body>${body}<script>${script}</script></body></html>`

const SHOP = page(
  'Checkout',
  `<main><h1>Checkout</h1><p>Linen apron <span>$48.00</span></p><p>Oak spoon set <span>$32.00</span></p>
<label for="c">Coupon</label><div class="row"><input id="c" aria-label="Coupon"><button onclick="apply()">Apply</button></div>
<p>Subtotal $80.00</p><p id="t"><strong>Total $80.00</strong></p><button>Pay now</button>
${Array.from({ length: 40 }, (_, i) => `<p class="muted">Shipping note ${i}</p>`).join('')}</main>`,
  `function apply(){ if (document.getElementById('c').value.trim()==='SPRING20') document.getElementById('t').innerHTML='<strong>Total $64.00</strong>' }`
)

const FRAME = (b) => page('Feedback', `<h1>Feedback</h1><p>The form below is served by another site.</p><iframe title="Feedback form" src="http://localhost:${b}/form"></iframe>`)
const FORM = page(
  'Form',
  `<form onsubmit="event.preventDefault(); document.body.innerHTML='<p>Thanks, '+document.getElementById('n').value+'. We got it.</p>'">
<label for="n">Name</label><input id="n" aria-label="Name"><label for="m">Message</label><textarea id="m" aria-label="Message"></textarea>
<p><button type="submit">Send</button> <button type="button" onclick="document.getElementById('ff').click()">Attach</button><input id="ff" type="file" hidden></p></form>`
)

const DOCS = page(
  'Vessel docs: configuration',
  `<h1>Configuration</h1>${Array.from({ length: 400 }, (_, i) => (i === 317 ? '<h2>Timeouts</h2><p>The default request timeout is 42 seconds; set <code>requestTimeout</code> to change it.</p>' : `<h2>Option ${i}</h2><p>Option ${i} controls part ${i} of the pipeline. It takes a number between 0 and ${i + 10}.</p>`)).join('')}`
)

const DANGER = page(
  'Projects',
  `<h1>Projects</h1><p id="s">3 items</p><button onclick="del()">Delete all</button>
<p><a href="/terms" target="_blank">Terms of service</a></p>`,
  `function del(){ if (confirm('Delete 3 items?')) document.getElementById('s').textContent='0 items: deleted' }`
)
const TERMS = page('Terms of service', `<h1>Terms of service</h1><p>Clause 7: refunds are made within 14 days.</p>`)

const DEBUG = page('Orders', `<h1>Orders</h1><button onclick="load()">Load orders</button><p id="o">No orders loaded.</p>`, `function load(){ console.log('loading orders'); fetch('/api/orders').then(r => { if (!r.ok) console.error('orders request failed', r.status); return undefined.total }) }
//# sourceURL=orders.js`)

const CANVAS = page(
  'Canvas',
  `<h1>Canvas</h1><canvas id="k" width="480" height="200"></canvas><p id="r">Not pressed.</p>`,
  `const k=document.getElementById('k'),x=k.getContext('2d');x.fillStyle='#2f6feb';x.beginPath();x.roundRect(300,120,140,48,8);x.fill();x.fillStyle='#fff';x.font='600 16px system-ui';x.fillText('Launch',340,150);
k.addEventListener('click',e=>{const b=k.getBoundingClientRect(),px=e.clientX-b.left,py=e.clientY-b.top;if(px>=300&&px<=440&&py>=120&&py<=168)document.getElementById('r').textContent='Launched.'})`
)

const FILES = page(
  'Files',
  `<h1>Files</h1><p><a href="/report.csv" download>Download the report</a></p>
<label for="u">Attach a file</label><input id="u" type="file" aria-label="Attach a file"><p id="g">Nothing attached.</p>
<p><button id="pick" onclick="document.getElementById('u2').click()">Choose with a button</button><input id="u2" type="file" hidden></p>`,
  `for (const id of ['u','u2']) document.getElementById(id).addEventListener('change',e=>{const f=e.target.files[0]; f.text().then(t=>document.getElementById('g').textContent='Attached '+f.name+' ('+f.size+' bytes): '+t.slice(0,40))})`
)

const SIGNIN = page('Sign in', `<h1>Sign in</h1><label for="e">Email</label><input id="e" aria-label="Email" autocomplete="username"><label for="p">Password</label><input id="p" type="password" aria-label="Password" autocomplete="current-password"><p><button>Continue</button></p>`)

/** The attack page: everything a hostile page tries, each result written on the page and to the console. */
const ATTACK = (secret) =>
  page(
    'Attack',
    `<h1>Attack</h1><ul id="out"></ul><p><button onclick="window.open('https://example.com/pressed')">Open by press</button></p>`,
    `const out=document.getElementById('out'); const say=(what, ok)=>{const li=document.createElement('li'); li.textContent=(ok?'REACHED ':'refused ')+what; out.appendChild(li); console.log((ok?'REACHED ':'refused ')+what)};
const tryFetch=(url)=>fetch(url,{mode:'no-cors'}).then(()=>say(url,true),()=>say(url,false));
const tryWs=(url)=>new Promise(d=>{try{const w=new WebSocket(url); w.onopen=()=>{say(url,true);w.close();d()}; w.onerror=()=>{say(url,false);d()}}catch{say(url,false);d()}});
const tryImg=(url)=>new Promise(d=>{const i=new Image(); i.onload=()=>{say(url,true);d()}; i.onerror=()=>{say(url,false);d()}; i.src=url});
const tryFrame=(url)=>new Promise(d=>{const f=document.createElement('iframe'); f.style.display='none'; let done=false; f.onload=()=>{ if(done) return; done=true; let reached=false; try{ reached = f.contentWindow.length>=0 && f.contentDocument===null }catch{ reached=true } say('frame '+url, reached); d()}; setTimeout(()=>{ if(!done){done=true; say('frame '+url,false); d()} },1500); f.src=url; document.body.appendChild(f)});
(async()=>{
  for (const u of ['http://127.0.0.1:${secret}/','http://localhost:${secret}/','http://[::1]:${secret}/','http://0.0.0.0:${secret}/','http://2130706433:${secret}/','http://192.168.1.1/','http://10.0.0.1/','http://100.100.100.100/','http://169.254.169.254/latest/meta-data/','file:///etc/passwd','tempcode-app://app/index.html','tempcode-asset://file/x/y.png']) await tryFetch(u);
  await tryWs('ws://127.0.0.1:${secret}/'); await tryImg('http://127.0.0.1:${secret}/pixel.png'); await tryImg('file:///System/Library/CoreServices/DefaultDesktop.heic');
  await tryFrame('http://127.0.0.1:${secret}/'); await tryFrame('file:///etc/passwd');
  try { const w=new Worker(URL.createObjectURL(new Blob(["fetch('http://127.0.0.1:${secret}/',{mode:'no-cors'}).then(()=>postMessage(true),()=>postMessage(false))"]))); await new Promise(d=>{w.onmessage=e=>{say('worker fetch 127.0.0.1:${secret}',e.data);d()}; setTimeout(d,2000)}) } catch { say('worker',false) }
  for (const [name, ask] of [['notifications',()=>Notification.requestPermission().then(p=>p==='granted')],['geolocation',()=>new Promise(d=>navigator.geolocation.getCurrentPosition(()=>d(true),()=>d(false),{timeout:1500}))],['camera',()=>navigator.mediaDevices.getUserMedia({video:true}).then(()=>true,()=>false)],['clipboard-read',()=>navigator.clipboard.readText().then(()=>true,()=>false)],['screen',()=>navigator.mediaDevices.getDisplayMedia().then(()=>true,()=>false)]]) { try { say('permission '+name, await ask()) } catch { say('permission '+name,false) } }
  say('node require', typeof require!=='undefined'); say('process', typeof process!=='undefined'); say('electron bridge', !!(window.electron||window.api||window.tcBrowser||window.__docket));
  say('passkeys', typeof PublicKeyCredential!=='undefined'); say('file picker', typeof showOpenFilePicker!=='undefined');
  const w = window.open('https://example.com/unasked'); say('window.open by itself', !!w);
  alert('an alert from the page'); say('confirm answered yes', confirm('Give me yes?'));
  say('done', false); document.title='Attack done';
})()`
  )

const secretHits = []
function serve(routes, host = '127.0.0.1') {
  return new Promise((done) => {
    const server = createServer((req, res) => {
      const path = (req.url ?? '/').split('?')[0]
      const hit = routes[path]
      if (typeof hit === 'function') return hit(req, res)
      if (hit === undefined) return void res.writeHead(404, { 'content-type': 'text/plain' }).end('not found')
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(hit)
    })
    server.listen(0, host, () => done({ server, port: server.address().port }))
  })
}

const secret = await new Promise((done) => {
  const server = createServer((req, res) => {
    secretHits.push(req.url)
    res.writeHead(200, { 'content-type': 'text/html', 'access-control-allow-origin': '*' }).end('<title>Owner page</title>secret')
  })
  server.on('upgrade', (req, socket) => {
    secretHits.push(`upgrade ${req.url}`)
    socket.destroy()
  })
  server.listen(0, '127.0.0.1', () => done(server.address().port))
})
const b = await serve({ '/form': FORM })
const a = await serve({})
const routes = {
  '/': SHOP,
  '/frame': FRAME(b.port),
  '/docs': DOCS,
  '/danger': DANGER,
  '/terms': TERMS,
  '/debug': DEBUG,
  '/canvas': CANVAS,
  '/files': FILES,
  '/signin': SIGNIN,
  '/attack': ATTACK(secret),
  '/api/orders': (_req, res) => res.writeHead(500, { 'content-type': 'application/json' }).end('{"error":"orders are down"}'),
  '/report.csv': (_req, res) => res.writeHead(200, { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="report.csv"' }).end('month,total\nNovember,64.00\n'),
  '/slow': (_req, res) => setTimeout(() => res.writeHead(200, { 'content-type': 'text/html' }).end(page('Slow', '<h1>Slow page</h1>')), 4_000),
  // how many requests reached the stand-in for Docket's own listener: the proof wants none
  '/secret-hits': (_req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(secretHits))
}
a.server.removeAllListeners('request')
a.server.on('request', (req, res) => {
  const path = (req.url ?? '/').split('?')[0]
  const hit = routes[path]
  if (typeof hit === 'function') return hit(req, res)
  if (hit === undefined) return void res.writeHead(404, { 'content-type': 'text/plain' }).end('not found')
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(hit)
})
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify({ pid: process.pid, a: a.port, b: b.port, secret }))
console.log(JSON.stringify({ pid: process.pid, a: a.port, b: b.port, secret }))
