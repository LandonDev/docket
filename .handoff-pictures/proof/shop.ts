// Scratch dev server for the B1 window proof: the shop's checkout, a second page, and a slow page.
const SHOP = `<!doctype html><title>Checkout, Fernhill</title><meta name="color-scheme" content="light dark">
<style>body{font:15px/1.5 -apple-system,sans-serif;margin:0;padding:32px 40px}h1{font:28px Georgia,serif}input,button{font:inherit;padding:6px 10px}
@media (prefers-color-scheme: dark){body{background:#101412;color:#e8ece9}}</style>
<main><p style="font:20px Georgia,serif">Fernhill</p><h1>Checkout</h1>
<p>Linen apron <span>$48.00</span></p><p>Oak spoon set <span>$32.00</span></p>
<label>Coupon <input aria-label="Coupon" id="c"></label> <button onclick="apply()">Apply</button>
<p id="t">Total $80.00</p><p id="keys">Keys: <span id="k"></span></p><a href="/other">Other page</a>
${Array.from({ length: 30 }, (_, i) => `<p>Shipping note ${i}</p>`).join('')}</main>
<script>function apply(){ if (document.getElementById('c').value.trim()==='SPRING20') document.getElementById('t').textContent='Total $64.00' }
addEventListener('keydown', e => { document.getElementById('k').textContent += (e.metaKey?'meta+':'')+(e.ctrlKey?'ctrl+':'')+e.key+' ' })</script>`
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.argv[2] ?? 5391),
  async fetch(req) {
    const path = new URL(req.url).pathname
    if (path === '/slow') await new Promise((r) => setTimeout(r, 4000))
    return new Response(path === '/other' ? '<!doctype html><title>Other</title><h1>Other page</h1><a href="/">Back</a>' : SHOP, { headers: { 'content-type': 'text/html' } })
  }
})
console.log(`shop on ${server.port} pid ${process.pid}`)
