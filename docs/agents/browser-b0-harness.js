// B0 measurement harness: one Electron launch per experiment (B0_EXP), results to out/<exp>-s<scale>.json.
const { app, BaseWindow, WebContentsView, nativeImage } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const EXP = process.env.B0_EXP || 'capture';
const SCALE = Number(process.env.B0_SCALE || 1);
const PORT = Number(process.env.B0_DEBUG_PORT || 0);
const VW = Number(process.env.B0_VW || 1440), VH = Number(process.env.B0_VH || 900);
if (SCALE !== 1) app.commandLine.appendSwitch('force-device-scale-factor', String(SCALE));
if (PORT) app.commandLine.appendSwitch('remote-debugging-port', String(PORT));
app.setPath('userData', path.join('/tmp/b0/ud', EXP + '-' + SCALE));

const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
const result = { exp: EXP, scale: SCALE, electron: process.versions.electron, chrome: process.versions.chrome, t: new Date().toISOString() };
const log = (...a) => console.log('[b0]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now();
function stats(a) {
  const s = [...a].sort((x, y) => x - y);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))];
  return { n: s.length, min: +s[0].toFixed(2), p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), max: +s[s.length - 1].toFixed(2) };
}

// ---------- local pages ----------
const TYPICAL = (n) => `<!doctype html><html><head><title>Typical app</title><style>
body{font:14px system-ui;margin:0;background:#fafafa} header{padding:12px;background:#234;color:#fff} main{display:grid;grid-template-columns:240px 1fr}
nav a{display:block;padding:4px 12px} .row{display:flex;gap:8px;padding:6px 12px;border-bottom:1px solid #eee} #busy{display:none}
</style></head><body><header><h1>Orders</h1><input id="q" placeholder="Search orders" aria-label="Search"> <button id="add">Add item</button> <span id="count">0</span>
<input type="file" id="file" aria-label="Upload"></header><main><nav>${Array.from({ length: 40 }, (_, i) => `<a href="#s${i}">Section ${i}</a>`).join('')}</nav>
<section><table><thead><tr><th>Id</th><th>Name</th><th>Status</th><th>Action</th></tr></thead><tbody>${Array.from({ length: n }, (_, i) => `<tr><td>${i}</td><td>Customer ${i}</td><td><select aria-label="status ${i}"><option>open</option><option>closed</option></select></td><td><button>Edit ${i}</button></td></tr>`).join('')}</tbody></table><ul id="list"></ul></section></main>
<script>let c=0;document.getElementById('add').onclick=()=>{c++;document.getElementById('count').textContent=c;const li=document.createElement('li');li.textContent='Item '+c;document.getElementById('list').appendChild(li)};
if(location.hash==='#busy'){setInterval(()=>{const t=performance.now();while(performance.now()-t<150){}},250)}</script></body></html>`;
const FRAMEHOST = (port) => `<!doctype html><html><body><h1>Host</h1><button>Top button</button><iframe src="http://localhost:${port}/child" width="600" height="300"></iframe></body></html>`;
const CHILD = `<!doctype html><html><body><h2>Child frame</h2><button id="cb">Child button</button><input aria-label="Child input"></body></html>`;
const ANIM = `<!doctype html><html><body style="margin:0;overflow:hidden"><div id="d" style="position:absolute;width:300px;height:300px;background:linear-gradient(45deg,red,blue);animation:m 2s linear infinite"></div>
<style>@keyframes m{0%{transform:translate(0,0) rotate(0)}50%{transform:translate(900px,500px) rotate(180deg)}100%{transform:translate(0,0) rotate(360deg)}}</style></body></html>`;
const COLOR = (c) => `<!doctype html><html><body style="margin:0;background:${c}"><h1 style="font:40px system-ui">color page</h1></body></html>`;
const OVERLAY = `<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden"><div id="p" style="position:absolute;width:18px;height:18px;border-radius:9px;background:#e33;left:0;top:0;will-change:transform"></div>
<script>window.mv=(x,y)=>{document.getElementById('p').style.transform='translate('+x+'px,'+y+'px)';return performance.now()}</script></body></html>`;

let server, port;
function startServer() {
  return new Promise((res) => {
    server = http.createServer((req, rsp) => {
      rsp.setHeader('content-type', 'text/html');
      const u = req.url.split('?')[0];
      if (u === '/typical') return rsp.end(TYPICAL(300));
      if (u === '/host') return rsp.end(FRAMEHOST(port));
      if (u === '/child') return rsp.end(CHILD);
      if (u === '/anim') return rsp.end(ANIM);
      if (u === '/overlay') return rsp.end(OVERLAY);
      if (u.startsWith('/color/')) return rsp.end(COLOR(decodeURIComponent(u.slice(7))));
      rsp.end('<html><body>blank</body></html>');
    });
    server.listen(0, '127.0.0.1', () => { port = server.address().port; res(); });
  });
}
const L = (p) => `http://127.0.0.1:${port}${p}`;
const HEAVY = {
  wikipedia: 'https://en.wikipedia.org/wiki/United_States',
  github: 'https://github.com/microsoft/vscode',
  vscodedev: 'https://vscode.dev/',
};

let win;
function makeWindow(show = true) {
  win = new BaseWindow({ width: 1440, height: 900, x: 40, y: 40, show: false, useContentSize: true });
  if (show) win.showInactive();
  return win;
}
function makeView(opts = {}) {
  const v = new WebContentsView({ webPreferences: { backgroundThrottling: false, ...(opts.webPreferences || {}) } });
  if (opts.bg) v.setBackgroundColor(opts.bg);
  if (opts.add !== false) win.contentView.addChildView(v);
  v.setBounds(opts.bounds || { x: 0, y: 0, width: VW, height: VH });
  return v;
}
async function load(v, url, settle = 1500) {
  const t = now();
  try { await v.webContents.loadURL(url); } catch (e) { log('load err', url, e.message); }
  const ms = now() - t;
  await sleep(settle);
  return ms;
}
function cdp(wc) {
  const d = wc.debugger;
  if (!d.isAttached()) d.attach('1.3');
  const handlers = [];
  d.on('message', (_e, method, params, sessionId) => handlers.forEach((h) => h(method, params, sessionId)));
  return {
    send: (m, p = {}, s) => (s ? d.sendCommand(m, p, s) : d.sendCommand(m, p)),
    on: (h) => handlers.push(h),
    waitFor: (m, ms = 5000) => new Promise((res, rej) => {
      const to = setTimeout(() => rej(new Error('timeout ' + m)), ms);
      handlers.push((mm, p, s) => { if (mm === m) { clearTimeout(to); res({ params: p, sessionId: s }); } });
    }),
  };
}
// compact outline with short refs, the way an agent read would look
function outline(nodes) {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const lines = [];
  let ref = 0;
  const skip = new Set(['none', 'generic', 'InlineTextBox', 'LineBreak', 'StaticText']);
  const walk = (n, depth) => {
    if (!n) return;
    const role = n.role && n.role.value;
    const name = n.name && n.name.value;
    const show = !n.ignored && role && !skip.has(role);
    if (show) lines.push(`${'  '.repeat(Math.min(depth, 12))}${role}${name ? ' "' + String(name).slice(0, 80) + '"' : ''} [e${++ref}]`);
    for (const c of n.childIds || []) walk(byId.get(c), show ? depth + 1 : depth);
  };
  walk(nodes[0], 0);
  return lines;
}
function diffLines(a, b) {
  const strip = (s) => s.replace(/ \[e\d+\]$/, '');
  const A = new Map(); a.forEach((l) => A.set(strip(l), (A.get(strip(l)) || 0) + 1));
  const added = [];
  b.forEach((l) => { const k = strip(l); const c = A.get(k) || 0; if (c > 0) A.set(k, c - 1); else added.push(l); });
  let removed = 0; A.forEach((c) => (removed += c));
  return { added: added.length, removed };
}
function metricsFor(pid) {
  const m = app.getAppMetrics().find((x) => x.pid === pid);
  return m ? { type: m.type, cpu: +m.cpu.percentCPUUsage.toFixed(2), wsMB: +(m.memory.workingSetSize / 1024).toFixed(1), peakMB: +(m.memory.peakWorkingSetSize / 1024).toFixed(1) } : null;
}
function allMetrics() {
  return app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, name: m.name, serviceName: m.serviceName, cpu: +m.cpu.percentCPUUsage.toFixed(2), wsMB: +(m.memory.workingSetSize / 1024).toFixed(1) }));
}
function rssOf(pid) { try { return +(Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)]).toString().trim()) / 1024).toFixed(1); } catch { return null; } }
function cpuOf(pid) { try { return Number(execFileSync('ps', ['-o', '%cpu=', '-p', String(pid)]).toString().trim()); } catch { return null; } }
function pixelProbe(img) {
  const { width, height } = img.getSize();
  if (!width) return { empty: true };
  const bmp = img.toBitmap();
  const px = (x, y) => { const i = (y * img.getSize({ scaleFactor: 1 }).width + x) * 4; return [bmp[i + 2], bmp[i + 1], bmp[i]]; };
  // sample centre-ish and a corner in bitmap pixel space
  const w = bmp.length / 4 / height;
  const at = (x, y) => { const i = (Math.floor(y) * w + Math.floor(x)) * 4; return [bmp[i + 2], bmp[i + 1], bmp[i], bmp[i + 3]]; };
  let nonzero = 0; for (let i = 0; i < bmp.length; i += 4 * 997) if (bmp[i] || bmp[i + 1] || bmp[i + 2]) nonzero++;
  return { w: width, h: height, bmpW: w, corner: at(5, height - 5), mid: at(w / 2, height / 2), nonzeroSampleFrac: +(nonzero / (bmp.length / 4 / 997)).toFixed(3) };
}

// capturePage with a timeout: a view outside any window never answers
const capT = (wc, rect, opts, ms = 3000) => Promise.race([wc.capturePage(rect, opts).catch((e) => { log('capture rejected:', e.message); result.captureRejections = (result.captureRejections || []).concat(e.message); return null; }), sleep(ms).then(() => null)]);
// ---------- experiments ----------
const WALKER = `(() => {
  const vpOnly = __VP__;
  const T0 = performance.now();
  const IMPL = {A:'link',BUTTON:'button',INPUT:'textbox',SELECT:'combobox',TEXTAREA:'textbox',H1:'heading',H2:'heading',H3:'heading',H4:'heading',H5:'heading',H6:'heading',IMG:'img',NAV:'navigation',MAIN:'main',HEADER:'banner',FOOTER:'contentinfo',FORM:'form',TABLE:'table',TR:'row',TD:'cell',TH:'columnheader',UL:'list',OL:'list',LI:'listitem',P:'paragraph',DIALOG:'dialog',SUMMARY:'button',LABEL:'label'};
  const INTER = new Set(['link','button','textbox','combobox','checkbox','radio','tab','menuitem','option','switch','slider','searchbox']);
  const out = []; let ref = 0; const refs = (window.__refs = new Map());
  const H = innerHeight, W = innerWidth;
  const walk = (el, depth) => {
    if (el.nodeType !== 1) return;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEMPLATE') return;
    if (el.getAttribute('aria-hidden') === 'true') return;
    let role = el.getAttribute('role') || IMPL[tag];
    if (tag === 'INPUT') { const t = el.type; role = t === 'checkbox' ? 'checkbox' : t === 'radio' ? 'radio' : t === 'button' || t === 'submit' ? 'button' : t === 'hidden' ? null : 'textbox'; }
    let shown = true;
    if (role) {
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) shown = false;
      else if (vpOnly && (r.bottom < 0 || r.top > H || r.right < 0 || r.left > W)) shown = false;
    }
    let d = depth;
    if (role && shown) {
      let name = el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title') || (INTER.has(role) || role === 'heading' || role === 'paragraph' || role === 'cell' || role === 'listitem' ? (el.innerText || el.value || el.placeholder || '') : '');
      name = String(name).replace(/\\s+/g, ' ').trim().slice(0, 80);
      let line = '  '.repeat(Math.min(depth, 12)) + role + (name ? ' "' + name + '"' : '');
      if (INTER.has(role)) { const id = 'e' + (++ref); refs.set(id, el); line += ' [' + id + ']'; }
      out.push(line); d = depth + 1;
      if (role === 'paragraph' || role === 'link' || role === 'button' || role === 'heading') return;
    }
    for (const c of el.children) walk(c, d);
    if (el.shadowRoot) for (const c of el.shadowRoot.children) walk(c, d);
  };
  walk(document.body, 0);
  return { ms: performance.now() - T0, lines: out.length, text: out.join('\\n') };
})()`;
async function expAxfast() {
  makeWindow(true);
  const out = {}; result.axfast = out;
  for (const [label, url] of [['typical', L('/typical')], ['wikipedia', HEAVY.wikipedia], ['github', HEAVY.github]]) {
    const v = makeView(); await load(v, url, 2500);
    const wc = v.webContents;
    const r = {};
    for (const vp of [false, true]) {
      const code = WALKER.replace('__VP__', String(vp));
      const t = [], inner = []; let last;
      for (let i = 0; i < 12; i++) { const a = now(); last = await wc.executeJavaScriptInIsolatedWorld(777, [{ code }]); t.push(now() - a); inner.push(last.ms); }
      r[vp ? 'viewportOnly' : 'wholePage'] = { roundTrip: stats(t), inPage: stats(inner), lines: last.lines, KB: Math.round(last.text.length / 1024) };
    }
    // same via CDP Runtime.evaluate in an isolated world made by Page.createIsolatedWorld
    const c = cdp(wc); await c.send('Page.enable');
    const ft = await c.send('Page.getFrameTree');
    const iw = await c.send('Page.createIsolatedWorld', { frameId: ft.frameTree.frame.id, worldName: 'agent' });
    const t2 = [];
    for (let i = 0; i < 12; i++) { const a = now(); await c.send('Runtime.evaluate', { expression: WALKER.replace('__VP__', 'false'), contextId: iw.executionContextId, returnByValue: true }); t2.push(now() - a); }
    r.cdpIsolatedWorld = stats(t2);
    // act + diff on wikipedia with the walker: wheel then walk (viewport only)
    if (label !== 'typical') {
      const ad = []; let prev = null;
      for (let i = 0; i < 8; i++) {
        const a = now();
        await c.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 700, y: 450, deltaX: 0, deltaY: 600 });
        const res = await c.send('Runtime.evaluate', { expression: WALKER.replace('__VP__', 'true'), contextId: iw.executionContextId, returnByValue: true });
        const nl = res.result.value.text.split('\n'); if (prev) diffLines(prev, nl); prev = nl;
        ad.push(now() - a);
      }
      r.wheelPlusViewportWalkDiff = stats(ad);
    } else {
      // click + walk + diff on the typical page
      await c.send('DOM.enable');
      const doc = await c.send('DOM.getDocument', { depth: 0 });
      const bm = await c.send('DOM.getBoxModel', { nodeId: (await c.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#add' })).nodeId });
      const p = bm.model.content; const x = (p[0] + p[4]) / 2, y = (p[1] + p[5]) / 2;
      const ad = []; let prev = (await c.send('Runtime.evaluate', { expression: WALKER.replace('__VP__', 'false'), contextId: iw.executionContextId, returnByValue: true })).result.value.text.split('\n');
      for (let i = 0; i < 20; i++) {
        const a = now();
        await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
        await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
        const nl = (await c.send('Runtime.evaluate', { expression: WALKER.replace('__VP__', 'false'), contextId: iw.executionContextId, returnByValue: true })).result.value.text.split('\n');
        diffLines(prev, nl); prev = nl; ad.push(now() - a);
      }
      r.clickPlusWalkDiff = stats(ad);
    }
    // the CDP tree, but only the part under the viewport: getFullAXTree depth-limited already measured; try getPartialAXTree on body with fetchRelatives
    wc.debugger.detach();
    out[label] = r; log('axfast', label, JSON.stringify(r));
    win.contentView.removeChildView(v); wc.close();
  }
}

async function expCapture() {
  makeWindow(true);
  const out = {}; result.capture = out;
  for (const [label, url] of [['color', L('/color/rgb(0,128,255)')], ['typical', L('/typical')], ['wikipedia', HEAVY.wikipedia]]) {
    const v = makeView();
    await load(v, url, 2500);
    const wc = v.webContents;
    const r = {};
    for (const state of ['visible', 'setVisibleFalse', 'removed']) {
      if (state === 'setVisibleFalse') { win.contentView.addChildView(v); v.setVisible(false); }
      if (state === 'removed') { v.setVisible(true); win.contentView.removeChildView(v); }
      await sleep(400);
      const t = [], jpg = [], png = [], bmp = [], freeze = [];
      let first;
      for (let i = 0; i < 30; i++) {
        const t0 = now();
        const img = await capT(wc);
        const t1 = now();
        if (!img) { r[state] = { hang: true, note: 'capturePage did not resolve in 3 s' }; break; }
        t.push(t1 - t0);
        if (!first) first = img;
        if (i < 10) {
          let a = now(); img.toJPEG(80); jpg.push(now() - a);
          a = now(); img.toPNG(); png.push(now() - a);
          a = now(); img.toBitmap(); bmp.push(now() - a);
        }
        freeze.push(now() - t0 + (i < 10 ? jpg[i] : 0) * 0); // capture alone; jpeg reported separately
      }
      if (r[state] && r[state].hang) { log(label, state, 'HANG'); const a = now(); const s2 = await capT(wc, undefined, { stayHidden: true }); r[state].stayHidden = s2 ? { ms: +(now() - a).toFixed(1), probe: pixelProbe(s2) } : 'hang'; continue; }
      // does it repaint while in this state? change colour, then capture
      let repaint = null;
      if (label === 'color') {
        await wc.executeJavaScript('document.body.style.background="rgb(255,0,0)";1');
        await sleep(200);
        const img2 = await capT(wc);
        repaint = pixelProbe(img2);
        await wc.executeJavaScript('document.body.style.background="rgb(0,128,255)";1');
        await sleep(200);
      }
      // stayHidden variant
      let stay = null;
      if (state !== 'visible') {
        const a = now();
        const img3 = await capT(wc, undefined, { stayHidden: true });
        stay = img3 ? { ms: +(now() - a).toFixed(2), probe: pixelProbe(img3) } : 'hang';
      }
      r[state] = { capture: stats(t), toJPEG80: stats(jpg), toPNG: stats(png), toBitmap: stats(bmp), probe: pixelProbe(first), afterChange: repaint, stayHidden: stay, visibleNow: wc.isBeingCaptured ? undefined : undefined };
      log(label, state, JSON.stringify(r[state].capture), JSON.stringify(r[state].probe));
    }
    // the freeze pipeline the menu path would use: capture + JPEG + hand to the window renderer as a data URL
    win.contentView.addChildView(v); v.setVisible(true); await sleep(300);
    const host = makeView({ bounds: { x: 0, y: 0, width: VW, height: VH } });
    await load(host, 'data:text/html,<body style=margin:0><img id=i style=width:'+VW+'px;height:'+VH+'px>', 300);
    const fz = [];
    for (let i = 0; i < 20; i++) {
      const a = now();
      const img = await capT(wc);
      const url = 'data:image/jpeg;base64,' + img.toJPEG(85).toString('base64');
      await host.webContents.executeJavaScript(`new Promise(r=>{const i=document.getElementById('i');i.onload=()=>requestAnimationFrame(()=>r(1));i.src=${JSON.stringify(url)}})`);
      fz.push(now() - a);
    }
    // cheaper path: bitmap kept in main, page hidden behind a still drawn by the host renderer from a blob via IPC-less paste is not possible; report raw capture as lower bound
    r.freezeCaptureJpegShow = stats(fz);
    win.contentView.removeChildView(host); host.webContents.close();
    win.contentView.removeChildView(v); v.webContents.close();
    out[label] = r;
  }
  // a view in a window that was never shown
  const w2 = new BaseWindow({ width: 1440, height: 900, show: false });
  const v2 = new WebContentsView({ webPreferences: { backgroundThrottling: false } });
  w2.contentView.addChildView(v2); v2.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
  await v2.webContents.loadURL(L('/color/rgb(0,200,0)')); await sleep(800);
  const a = now(); const img = await capT(v2.webContents); const ms = now() - a;
  const b = now(); const img2 = await capT(v2.webContents, undefined, { stayHidden: true }); const ms2 = now() - b;
  out.neverShownWindow = { ms: +ms.toFixed(2), probe: img ? pixelProbe(img) : 'hang', stayHiddenMs: +ms2.toFixed(2), stayHiddenProbe: img2 ? pixelProbe(img2) : 'hang' };
  // a view never attached to any window
  const v3 = new WebContentsView({ webPreferences: { backgroundThrottling: false } });
  v3.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
  await v3.webContents.loadURL(L('/color/rgb(200,200,0)')); await sleep(800);
  const c = now(); const img3 = await capT(v3.webContents); const d0 = now(); const img4 = await capT(v3.webContents, undefined, { stayHidden: true });
  out.neverAttached = { ms: +(d0 - c).toFixed(2), probe: img3 ? pixelProbe(img3) : 'hang', stayHidden: img4 ? pixelProbe(img4) : 'hang' };
  result.capture = out;
}

async function expCdp() {
  makeWindow(true);
  const out = {};
  // AX reads
  for (const [label, url] of [['typical', L('/typical')], ['wikipedia', HEAVY.wikipedia], ['github', HEAVY.github], ['vscodedev', HEAVY.vscodedev]]) {
    const v = makeView();
    await load(v, url, label === 'vscodedev' ? 5000 : 2500);
    const c = cdp(v.webContents);
    const cold0 = now(); const cold = await c.send('Accessibility.getFullAXTree'); const coldMs = now() - cold0;
    const raw = [], full = [], outl = [];
    let lines = [];
    for (let i = 0; i < 15; i++) {
      const a = now(); const r = await c.send('Accessibility.getFullAXTree'); const b = now();
      lines = outline(r.nodes); const d = now();
      raw.push(b - a); outl.push(d - b); full.push(d - a);
    }
    const bytes = JSON.stringify(cold).length;
    out[label] = { coldMs: +coldMs.toFixed(1), nodes: cold.nodes.length, jsonKB: Math.round(bytes / 1024), outlineLines: lines.length, outlineKB: Math.round(lines.join('\n').length / 1024), getFullAXTree: stats(raw), toOutline: stats(outl), readTotal: stats(full) };
    // the same read with interesting-only filter via queryAXTree is not equivalent; also try depth-limited read
    try { const a = now(); const r = await c.send('Accessibility.getFullAXTree', { depth: 8 }); out[label].depth8 = { ms: +(now() - a).toFixed(1), nodes: r.nodes.length }; } catch (e) { out[label].depth8 = 'err ' + e.message; }
    log('ax', label, JSON.stringify(out[label]));
    if (label === 'wikipedia') {
      // act + diff on a heavy page: wheel scroll then re-read
      const ad = [];
      let prev = lines;
      for (let i = 0; i < 8; i++) {
        const a = now();
        await c.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 700, y: 450, deltaX: 0, deltaY: 600 });
        const r = await c.send('Accessibility.getFullAXTree');
        const nl = outline(r.nodes); diffLines(prev, nl); prev = nl;
        ad.push(now() - a);
      }
      out[label].wheelPlusReadDiff = stats(ad);
    }
    v.webContents.debugger.detach();
    win.contentView.removeChildView(v); v.webContents.close();
  }
  // act + diff on the typical page: click a button, re-read, diff
  {
    const v = makeView();
    await load(v, L('/typical'), 1500);
    const c = cdp(v.webContents);
    await c.send('DOM.enable'); await c.send('Page.enable');
    const doc = await c.send('DOM.getDocument', { depth: 0 });
    const q = async (sel) => (await c.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel })).nodeId;
    const center = async (sel) => { const bm = await c.send('DOM.getBoxModel', { nodeId: await q(sel) }); const p = bm.model.content; return { x: (p[0] + p[4]) / 2, y: (p[1] + p[5]) / 2 }; };
    const btn = await center('#add');
    const click = async (p) => {
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
      await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    };
    let prev = outline((await c.send('Accessibility.getFullAXTree')).nodes);
    const act = [], actDiff = [], diffs = [];
    for (let i = 0; i < 20; i++) {
      const a = now(); await click(btn); const b = now();
      const nl = outline((await c.send('Accessibility.getFullAXTree')).nodes); const d = diffLines(prev, nl); prev = nl;
      act.push(b - a); actDiff.push(now() - a); diffs.push(d);
    }
    const count = await v.webContents.executeJavaScript('document.getElementById("count").textContent');
    out.clickTypical = { act: stats(act), actPlusReadDiff: stats(actDiff), lastDiff: diffs[diffs.length - 1], counterAfter20: count };
    // keys
    const qp = await center('#q'); await click(qp);
    const kt = now();
    for (const ch of 'hello') {
      await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, code: 'Key' + ch.toUpperCase(), windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
      await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code: 'Key' + ch.toUpperCase(), windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
    }
    const keyMs = now() - kt;
    const it = now(); await c.send('Input.insertText', { text: ' world, a longer string of forty chars' }); const insMs = now() - it;
    await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    const val = await v.webContents.executeJavaScript('document.getElementById("q").value');
    out.keys = { fiveKeysMs: +keyMs.toFixed(1), insertText40Ms: +insMs.toFixed(1), value: val };
    // file chooser interception
    try {
      await c.send('Page.setInterceptFileChooserDialog', { enabled: true });
      const fpath = '/tmp/b0/upload.txt'; fs.writeFileSync(fpath, 'hi');
      const fp = await center('#file');
      const wait = c.waitFor('Page.fileChooserOpened', 4000);
      const a = now(); await click(fp);
      const ev = await wait; const openMs = now() - a;
      await c.send('DOM.setFileInputFiles', { files: [fpath], backendNodeId: ev.params.backendNodeId });
      const name = await v.webContents.executeJavaScript('document.getElementById("file").files[0]?.name');
      out.fileChooser = { ok: name === 'upload.txt', eventMs: +openMs.toFixed(1), mode: ev.params.mode, name };
    } catch (e) { out.fileChooser = { ok: false, err: e.message }; }
    v.webContents.debugger.detach(); win.contentView.removeChildView(v); v.webContents.close();
  }
  // cross-site frames
  {
    const v = makeView();
    await load(v, L('/host'), 2000);
    const c = cdp(v.webContents);
    const attached = [];
    c.on((m, p) => { if (m === 'Target.attachedToTarget') attached.push(p); });
    let autoErr = null;
    try { await c.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }); } catch (e) { autoErr = e.message; }
    await sleep(800);
    const top = await c.send('Accessibility.getFullAXTree');
    const topNames = top.nodes.map((n) => n.name && n.name.value).filter(Boolean);
    const fr = attached.find((a) => a.targetInfo.type === 'iframe');
    let child = null;
    if (fr) {
      try {
        const a = now(); const r = await c.send('Accessibility.getFullAXTree', {}, fr.sessionId); const ms = now() - a;
        child = { ms: +ms.toFixed(1), nodes: r.nodes.length, names: r.nodes.map((n) => n.name && n.name.value).filter(Boolean).slice(0, 8) };
        // click inside the OOPIF through its own session? Input goes through the top page: coordinates are page coordinates
      } catch (e) { child = { err: e.message }; }
    }
    // does the top-level frame tree list the child
    const ft = await c.send('Page.getFrameTree');
    out.crossSite = { autoErr, attached: attached.map((a) => ({ type: a.targetInfo.type, url: a.targetInfo.url, hasSession: !!a.sessionId })), topSeesChildButton: topNames.includes('Child button'), child, frameTreeChildren: (ft.frameTree.childFrames || []).length, childProcessDiffers: null };
    log('crossSite', JSON.stringify(out.crossSite));
    v.webContents.debugger.detach(); win.contentView.removeChildView(v); v.webContents.close();
  }
  result.cdp = out;
}

async function expMemory() {
  makeWindow(true);
  const out = {};
  await sleep(500);
  out.baseline = allMetrics();
  const views = [];
  for (const [label, url] of [['blank', 'about:blank'], ['typical', L('/typical')], ['wikipedia', HEAVY.wikipedia], ['github', HEAVY.github], ['vscodedev', HEAVY.vscodedev]]) {
    const v = makeView();
    const loadMs = await load(v, url, 6000);
    const pid = v.webContents.getOSProcessId();
    getMetricsWarm();
    await sleep(3000);
    out[label] = { loadMs: Math.round(loadMs), pid, metric: metricsFor(pid), rssMB: rssOf(pid) };
    log('mem', label, JSON.stringify(out[label]));
    views.push(v);
  }
  out.allAfter = allMetrics(); result.memory = out;
  for (const v of views) { win.contentView.removeChildView(v); v.webContents.close(); }
  await sleep(1500);
  // Network.enable cost: load the heavy page 3x with debugger attached and Network off vs on (fresh partition each time to defeat cache)
  const net = { off: [], on: [] };
  for (let i = 0; i < 3; i++) {
    for (const mode of ['off', 'on']) {
      const v = makeView({ webPreferences: { partition: `n${mode}${i}` } });
      await v.webContents.loadURL('about:blank');
      const c = cdp(v.webContents);
      let events = 0, bytes = 0;
      c.on((m, p) => { if (m.startsWith('Network.')) { events++; bytes += JSON.stringify(p).length; } });
      if (mode === 'on') await c.send('Network.enable', { maxTotalBufferSize: 10_000_000, maxResourceBufferSize: 5_000_000 });
      const mainPid = process.pid;
      const cpu0 = process.cpuUsage();
      const t0 = now();
      const loadMs = await load(v, HEAVY.github, 4000);
      const cpu1 = process.cpuUsage(cpu0);
      const wall = now() - t0;
      const pid = v.webContents.getOSProcessId();
      net[mode].push({ loadMs: Math.round(loadMs), events, eventKB: Math.round(bytes / 1024), mainCpuMs: Math.round((cpu1.user + cpu1.system) / 1000), mainCpuPctOfWall: +(((cpu1.user + cpu1.system) / 1000 / wall) * 100).toFixed(1), renderer: metricsFor(pid), browserRssMB: rssOf(mainPid) });
      try { v.webContents.debugger.detach(); } catch {} win.contentView.removeChildView(v); v.webContents.close();
      log('net', mode, JSON.stringify(net[mode][net[mode].length - 1]));
      await sleep(800);
    }
  }
  out.networkEnable = net;
  result.memory = out;
}
function getMetricsWarm() { app.getAppMetrics(); }

async function expPointer() {
  makeWindow(true);
  const out = {};
  for (const busy of [false, true]) {
    const page = makeView();
    await load(page, L('/typical' + (busy ? '#busy' : '')), 1500);
    if (busy) { await page.webContents.executeJavaScript('location.hash="busy";1'); await page.webContents.reload(); await sleep(1200); }
    const pts = Array.from({ length: 60 }, (_, i) => ({ x: 100 + i * 15, y: 100 + Math.round(200 * Math.sin(i / 8)) }));
    // A1: a tiny native overlay view moved by setBounds
    const tiny = makeView({ bounds: { x: 0, y: 0, width: 20, height: 20 }, bg: '#00000000' });
    await load(tiny, L('/overlay'), 300);
    const a1 = [];
    for (const p of pts) { const a = now(); tiny.setBounds({ x: p.x, y: p.y, width: 20, height: 20 }); a1.push(now() - a); await sleep(16); }
    const tinyPid = tiny.webContents.getOSProcessId();
    const tinyMem = metricsFor(tinyPid);
    win.contentView.removeChildView(tiny); tiny.webContents.close();
    // A2: full-size transparent overlay view, pointer moved by JS in its own renderer
    const ov = makeView({ bg: '#00000000' });
    await load(ov, L('/overlay'), 300);
    const a2 = [];
    for (const p of pts) { const a = now(); await ov.webContents.executeJavaScript(`mv(${p.x},${p.y})`); a2.push(now() - a); await sleep(16); }
    const ovPid = ov.webContents.getOSProcessId();
    const ovMem = metricsFor(ovPid);
    // does the page's own capture include the overlay? (it should not)
    const capPage = pixelProbe(await page.webContents.capturePage({ x: pts[59].x, y: pts[59].y, width: 10, height: 10 }));
    win.contentView.removeChildView(ov); ov.webContents.close();
    // B: drawn inside the page in an isolated world, closed shadow root, aria-hidden
    await page.webContents.executeJavaScriptInIsolatedWorld(999, [{ code: `(()=>{const h=document.createElement('div');h.setAttribute('aria-hidden','true');h.style.cssText='position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none';const s=h.attachShadow({mode:'closed'});const p=document.createElement('div');p.style.cssText='width:18px;height:18px;border-radius:9px;background:#e33;will-change:transform';s.appendChild(p);document.documentElement.appendChild(h);window.__mv=(x,y)=>{p.style.transform='translate('+x+'px,'+y+'px)'};1})()` }]);
    const b = [];
    for (const p of pts) { const a = now(); await page.webContents.executeJavaScriptInIsolatedWorld(999, [{ code: `__mv(${p.x},${p.y})` }]); b.push(now() - a); await sleep(16); }
    // does the in-page pointer show up to the page or the AX tree?
    const pageSees = await page.webContents.executeJavaScript('document.documentElement.lastElementChild.tagName+"|"+document.querySelectorAll("div[aria-hidden]").length');
    const c = cdp(page.webContents);
    const ax = await c.send('Accessibility.getFullAXTree');
    const capWith = pixelProbe(await page.webContents.capturePage({ x: pts[59].x + 2, y: pts[59].y + 2, width: 10, height: 10 }));
    page.webContents.debugger.detach();
    out[busy ? 'busyPage' : 'idlePage'] = {
      tinyViewSetBounds: stats(a1), tinyViewRenderer: tinyMem,
      fullOverlayJsMove: stats(a2), fullOverlayRenderer: ovMem, pageCaptureUnderOverlay: capPage.mid,
      inPageIsolatedWorldMove: stats(b), pageSeesHost: pageSees, axNodes: ax.nodes.length, pageCaptureWithInPagePointer: capWith.mid,
    };
    log('pointer', busy, JSON.stringify(out[busy ? 'busyPage' : 'idlePage']));
    win.contentView.removeChildView(page); page.webContents.close();
    await sleep(500);
  }
  result.pointer = out;
}

async function expPort() {
  makeWindow(true);
  const out = { port: PORT };
  const a = makeView({ bounds: { x: 0, y: 0, width: 700, height: 450 } }); await load(a, L('/color/red'), 500);
  const b = makeView({ bounds: { x: 700, y: 0, width: 700, height: 450 }, webPreferences: { devTools: false } }); await load(b, L('/color/green'), 500);
  const c = makeView({ bounds: { x: 0, y: 450, width: 700, height: 450 }, webPreferences: { partition: 'persist:agent' } }); await load(c, L('/color/blue'), 500);
  // attach our own debugger to view a first, then see if an outside client can still drive it
  a.webContents.debugger.attach('1.3');
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  out.list = list.map((t) => ({ type: t.type, url: t.url, title: t.title, ws: !!t.webSocketDebuggerUrl }));
  const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  out.browserWs = !!ver.webSocketDebuggerUrl;
  // try driving each listed page from outside
  out.drive = {};
  for (const t of list.filter((x) => x.type === 'page')) {
    out.drive[t.url] = await new Promise((res) => {
      const ws = new WebSocket(t.webSocketDebuggerUrl);
      const to = setTimeout(() => { res('timeout'); try { ws.close(); } catch {} }, 3000);
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'document.body.style.background' } }));
      ws.onmessage = (e) => { clearTimeout(to); const m = JSON.parse(e.data); res(m.result ? 'drove: ' + JSON.stringify(m.result.result.value) : 'error: ' + JSON.stringify(m.error)); ws.close(); };
      ws.onerror = (e) => { clearTimeout(to); res('ws error ' + (e.message || '')); };
    });
  }
  // browser-level: Target.getTargets over the browser socket
  out.browserTargets = await new Promise((res) => {
    const ws = new WebSocket(ver.webSocketDebuggerUrl);
    const to = setTimeout(() => res('timeout'), 3000);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Target.getTargets' }));
    ws.onmessage = (e) => { clearTimeout(to); const m = JSON.parse(e.data); res(m.result ? m.result.targetInfos.map((t) => t.type + ' ' + t.url) : m.error); ws.close(); };
    ws.onerror = () => res('ws error');
  });
  result.port = out;
}

async function expVideo() {
  makeWindow(true);
  const out = {};
  for (const [label, url] of [['anim', L('/anim')], ['static', L('/typical')]]) {
    const v = makeView();
    log('video load', label); await load(v, url, 1200);
    const wc = v.webContents;
    log('video loaded', label, await wc.executeJavaScript('document.visibilityState'));
    // 1) beginFrameSubscription alone
    let frames = 0, size = null, cbMs = [];
    const cpu0 = process.cpuUsage(); const t0 = now();
    wc.beginFrameSubscription(false, (img) => { const a = now(); frames++; if (!size) size = img.getSize(); cbMs.push(now() - a); });
    await sleep(4000);
    wc.endFrameSubscription();
    const wall = now() - t0; const cpu = process.cpuUsage(cpu0);
    const sub = { fps: +(frames / (wall / 1000)).toFixed(1), size, mainCpuPct: +(((cpu.user + cpu.system) / 1000 / wall) * 100).toFixed(1) };
    // 2) subscription + toBitmap + pipe to ffmpeg h264_videotoolbox
    let ff = null, enc = { frames: 0, bmpMs: [] };
    const sz = size || { width: 1440 * SCALE, height: 900 * SCALE };
    let firstBmpW = null;
    const startFf = (w, h) => {
      ff = spawn('/opt/homebrew/bin/ffmpeg', ['-hide_banner', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${w}x${h}`, '-r', '60', '-i', '-', '-c:v', 'h264_videotoolbox', '-realtime', '1', '-b:v', '6M', '-f', 'h264', '/tmp/b0/out/' + label + '-' + VW + '.h264'], { stdio: ['pipe', 'ignore', 'inherit'] });
      ff.stdin.on('error', () => {});
    };
    const cpu2 = process.cpuUsage(); const t2 = now();
    let ffSamples = [];
    const gpuPid = app.getAppMetrics().find((m) => m.type === 'GPU').pid; const rPid = wc.getOSProcessId(); const gpuS = [], rS = [];
    const sampler = setInterval(() => { if (ff) ffSamples.push(cpuOf(ff.pid)); gpuS.push(cpuOf(gpuPid)); rS.push(cpuOf(rPid)); }, 1000);
    wc.beginFrameSubscription(false, (img) => {
      const a = now(); const bmp = img.toBitmap(); enc.bmpMs.push(now() - a);
      const { width, height } = img.getSize();
      const bw = bmp.length / 4 / height;
      if (!ff) { firstBmpW = bw; startFf(bw, height); }
      if (bw === firstBmpW) { ff.stdin.write(bmp); enc.frames++; }
    });
    await sleep(5000);
    wc.endFrameSubscription(); clearInterval(sampler);
    const wall2 = now() - t2; const cpuB = process.cpuUsage(cpu2);
    const ffPid = ff && ff.pid; const ffRss = ffPid ? rssOf(ffPid) : null;
    if (ff) { ff.stdin.end(); if (ff.exitCode === null) await Promise.race([new Promise((r) => ff.on('close', r)), sleep(15000)]); }
    let fileKB = null; try { fileKB = Math.round(fs.statSync('/tmp/b0/out/' + label + '-' + VW + '.h264').size / 1024); } catch {}
    log('video encoded', label);
    const encode = { fps: +(enc.frames / (wall2 / 1000)).toFixed(1), toBitmap: enc.bmpMs.length ? stats(enc.bmpMs) : null, mainCpuPct: +(((cpuB.user + cpuB.system) / 1000 / wall2) * 100).toFixed(1), ffmpegCpuPct: ffSamples.filter((x) => x != null), ffmpegRssMB: ffRss, gpuCpuPct: gpuS, rendererCpuPct: rS, h264KBper5s: fileKB, bitmapWidth: firstBmpW };
    // 3) CDP Page.startScreencast (JPEG frames) for comparison
    const c = cdp(wc); await c.send('Page.enable');
    let sc = 0, scBytes = 0;
    c.on((m, p) => { if (m === 'Page.screencastFrame') { sc++; scBytes += p.data.length; c.send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {}); } });
    const cpu3 = process.cpuUsage(); const t3 = now();
    await c.send('Page.startScreencast', { format: 'jpeg', quality: 70, everyNthFrame: 1 });
    await sleep(4000);
    await c.send('Page.stopScreencast');
    const wall3 = now() - t3; const cpuC = process.cpuUsage(cpu3);
    const screencast = { fps: +(sc / (wall3 / 1000)).toFixed(1), avgFrameKB: sc ? Math.round(scBytes / sc / 1024 * 0.75) : 0, mainCpuPct: +(((cpuC.user + cpuC.system) / 1000 / wall3) * 100).toFixed(1) };
    wc.debugger.detach();
    const rp = metricsFor(wc.getOSProcessId());
    out[label] = { subscriptionOnly: sub, subscriptionToVideoToolbox: encode, cdpScreencast: screencast, rendererNow: rp, gpu: allMetrics().find((m) => m.type === 'GPU') };
    log('video', label, JSON.stringify(out[label]));
    win.contentView.removeChildView(v); wc.close();
  }
  result.video = out;
}

app.whenReady().then(async () => {
  await startServer();
  const fn = { axfast: expAxfast, capture: expCapture, cdp: expCdp, memory: expMemory, pointer: expPointer, port: expPort, video: expVideo }[EXP];
  const hard = setTimeout(() => { result.error = 'hard timeout'; fin(); }, 400000);
  try { await fn(); } catch (e) { result.error = String(e.stack || e); log('ERR', e); }
  clearTimeout(hard);
  fin();
});
function fin() {
  fs.writeFileSync(path.join(OUT, `${EXP}-s${SCALE}-${VW}${PORT ? '-port' : ''}.json`), JSON.stringify(result, null, 1));
  log('done', EXP);
  app.exit(0);
}
