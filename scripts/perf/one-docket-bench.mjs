#!/usr/bin/env node
/**
 * Repeatable One Docket real-data performance benchmark.
 * Drives an isolated proof window via CDP (scripts/one-docket-proof/proof)
 * and measures boot, workspace/master/face/thread/Overview/Resources/Reviews
 * navigation, host RPC latencies, and typing/hover/frame responsiveness under
 * a live streaming burst. Prints one JSON summary line `BENCH_RESULT {...}`
 * with zero private names.
 *
 * Usage: node one-docket-bench.mjs <window-dir> <label> <spawn-epoch-ms>
 */
import { once } from 'node:events'
import http from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import WebSocket from 'ws'

const dir = process.argv[2]
const label = process.argv[3] || 'run'
const spawnEpochMs = Number(process.argv[4] || Date.now())
if (!dir) throw new Error('usage: one-docket-bench.mjs <window-dir> <label> [spawn-epoch-ms]')

const OVERRIDE_BIG_MASTER_ID = process.env.OD_BENCH_MASTER_ID || ''
const OVERRIDE_ALT_MASTER_ID = process.env.OD_BENCH_ALT_MASTER_ID || ''

function httpGet(path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath: dir + '/in.sock', path, method: 'GET' }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve(body))
    })
    req.on('error', reject)
    req.end()
  })
}

async function connect() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = JSON.parse(await httpGet('/json/list'))
      const t = list.find((x) => x.type === 'page' && x.url.includes('index.html'))
      if (t) {
        const ws = new WebSocket(`ws+unix://${dir}/in.sock:/devtools/page/${t.id}`)
        await once(ws, 'open')
        let seq = 0
        const pending = new Map()
        ws.on('message', (buf) => {
          const msg = JSON.parse(String(buf))
          if (msg.id && pending.has(msg.id)) {
            const p = pending.get(msg.id)
            pending.delete(msg.id)
            clearTimeout(p.timer)
            if (msg.error) p.reject(new Error(msg.error.message))
            else p.resolve(msg.result)
          }
        })
        const call = (method, params = {}, timeoutMs = 20000) =>
          new Promise((resolve, reject) => {
            const id = ++seq
            const timer = setTimeout(() => {
              pending.delete(id)
              reject(new Error(`CDP timeout(${timeoutMs}ms): ${method}`))
            }, timeoutMs)
            pending.set(id, { resolve, reject, timer })
            ws.send(JSON.stringify({ id, method, params }))
          })
        const evalJs = async (expression, timeoutMs = 20000) => {
          const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs)
          if (r.exceptionDetails) {
            throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
          }
          return r.result?.value
        }
        return { ws, call, evalJs }
      }
    } catch {}
    await sleep(200)
  }
  throw new Error('Could not connect to CDP')
}

async function waitOneDocket(cdp) {
  let cur = cdp
  let reloaded = false
  let reloadAt = spawnEpochMs
  for (let i = 0; i < 90; i++) {
    try {
      const st = await cur.evalJs(`(() => {
        const isOn = localStorage.getItem('docket.oneDocket.enabled.v2') === 'true';
        if (!isOn) {
          localStorage.setItem('docket.oneDocket.enabled.v2', 'true');
          localStorage.removeItem('docket.layout.launch');
          location.reload();
          return { state: 'reloading' };
        }
        const oneWin = !!document.querySelector('.one-window');
        const metas = window.__docket?.sessionStore?.metas?.().length ?? 0;
        const marks = performance.getEntriesByType('mark').map(m => [m.name, Math.round(m.startTime)]);
        const ready = performance.getEntriesByName('tc:ready')[0]?.startTime ?? null;
        const rail = performance.getEntriesByName('tc:rail-complete')[0]?.startTime ?? null;
        const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null;
        const scripts = performance.getEntriesByType('resource').filter(r => r.initiatorType === 'script' || r.name.endsWith('.js'));
        const scriptKB = Math.round(scripts.reduce((s, r) => s + (r.encodedBodySize || r.transferSize || 0), 0) / 1024);
        const tabs = document.querySelectorAll('.one-window header button').length;
        return {
          state: oneWin && metas > 10 && ready !== null ? 'ready' : 'waiting',
          oneWin,
          metas,
          tabs,
          timeOrigin: performance.timeOrigin,
          now: performance.now(),
          fcp: fcp !== null ? Math.round(fcp) : null,
          readyMs: ready !== null ? Math.round(ready) : null,
          railMs: rail !== null ? Math.round(rail) : null,
          scriptCount: scripts.length,
          scriptKB,
          marks: marks.slice(0, 20),
        };
      })()`)
      if (st?.state === 'reloading') {
        reloaded = true
        reloadAt = Date.now()
        await sleep(600)
        try { cur.ws.terminate() } catch {}
        cur = await connect()
        continue
      }
      if (st?.state === 'ready') {
        const usableAt = Date.now()
        // Wait up to 4s for tc:rail-complete if not yet marked
        let railMs = st.railMs
        if (railMs === null) {
          for (let j = 0; j < 20; j++) {
            await sleep(200)
            railMs = await cur.evalJs(`(() => { const e = performance.getEntriesByName('tc:rail-complete')[0]; return e ? Math.round(e.startTime) : null; })()`)
            if (railMs !== null) break
          }
        }
        return {
          cdp: cur,
          boot: {
            reloaded,
            spawnToNavMs: Math.round(st.timeOrigin - reloadAt),
            fcpMs: st.fcp,
            readyMs: st.readyMs,
            readyFromStartMs: Math.round(st.timeOrigin - reloadAt + (st.readyMs ?? 0)),
            usableFromStartMs: Math.round(usableAt - reloadAt),
            railMs,
            metasAtReady: st.metas,
            scriptCount: st.scriptCount,
            scriptKB: st.scriptKB,
          },
        }
      }
    } catch {
      try { cur.ws.terminate() } catch {}
      cur = await connect()
    }
    await sleep(250)
  }
  throw new Error('One Docket did not become ready')
}

async function installHarness(cdp) {
  return cdp.evalJs(`(() => {
    window.__bench = { calls: [], longTasks: [], roLoops: 0 };
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        window.__bench.longTasks.push({ dur: Math.round(e.duration), at: Math.round(e.startTime) });
      }
    });
    try { po.observe({ type: 'longtask', buffered: false }); } catch {}
    window.addEventListener('error', (e) => {
      if (String(e.message || '').includes('ResizeObserver')) window.__bench.roLoops++;
    });

    // Find FramePorts via React fiber
    const findPorts = () => {
      const el = document.querySelector('.one-window');
      if (!el) return null;
      const fk = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      let cur = el[fk];
      while (cur?.return) cur = cur.return;
      const q = [cur];
      const seen = new Set();
      while (q.length) {
        const f = q.shift();
        if (!f || seen.has(f)) continue;
        seen.add(f);
        if (f.memoizedProps?.ports?.navigate && f.memoizedProps?.ports?.getRoute) return f.memoizedProps.ports;
        if (f.child) q.push(f.child);
        if (f.sibling) q.push(f.sibling);
      }
      return null;
    };
    window.__benchPorts = findPorts();

    // Wrap registry links
    const reg = window.__docket?.registry;
    const wrap = (link) => {
      if (!link || link.__benchWrap) return;
      link.__benchWrap = true;
      const orig = link.request.bind(link);
      link.request = function(method, params, opts) {
        const rec = { method, at: performance.now(), ms: null, ok: null };
        window.__bench.calls.push(rec);
        const p = orig(method, params, opts);
        p.then(
          () => { rec.ms = Math.round(performance.now() - rec.at); rec.ok = true; },
          () => { rec.ms = Math.round(performance.now() - rec.at); rec.ok = false; },
        );
        return p;
      };
    };
    if (reg) {
      for (const l of reg.links()) wrap(l);
      reg.onLink(wrap);
    }

    window.__benchReset = () => {
      window.__bench.calls = [];
      window.__bench.longTasks = [];
      window.__bench.roLoops = 0;
    };
    window.__benchSnap = () => {
      const calls = window.__bench.calls;
      const byMethod = {};
      for (const c of calls) byMethod[c.method] = (byMethod[c.method] || 0) + 1;
      const dupes = Object.fromEntries(Object.entries(byMethod).filter(([, n]) => n > 1));
      const lts = window.__bench.longTasks;
      const maxLt = lts.reduce((m, x) => Math.max(m, x.dur), 0);
      const tbt = lts.reduce((s, x) => s + Math.max(0, x.dur - 50), 0);
      return {
        callCount: calls.length,
        byMethod,
        dupes,
        slowCalls: calls.filter(c => (c.ms ?? 0) >= 80).map(c => ({ m: c.method, ms: c.ms })),
        longTaskCount: lts.length,
        maxLongTaskMs: maxLt,
        tbtMs: tbt,
        roLoops: window.__bench.roLoops,
      };
    };
    return {
      hasPorts: !!window.__benchPorts,
      links: reg ? reg.links().map(l => ({ env: l.environmentId, connected: l.connected, profile: l.profile })) : [],
      metas: window.__docket?.sessionStore?.metas?.().length ?? 0,
    };
  })()`)
}

async function waitPaint(cdp, predicateExpr, timeoutMs = 8000) {
  return cdp.evalJs(`new Promise((resolve) => {
    const t0 = performance.now();
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      requestAnimationFrame(() => requestAnimationFrame(() => resolve({ ok, ms: Math.round(performance.now() - t0) })));
    };
    const check = () => {
      try { if (${predicateExpr}) { finish(true); return true; } } catch {}
      return false;
    };
    if (check()) return;
    const mo = new MutationObserver(() => { if (check()) mo.disconnect(); });
    mo.observe(document.body, { childList: true, subtree: true, attributes: true });
    setTimeout(() => { mo.disconnect(); finish(false); }, ${timeoutMs});
  })`, timeoutMs + 3000)
}

function summarizeProfile(profile) {
  if (!profile?.nodes?.length || !profile?.samples?.length) return []
  const byId = new Map(profile.nodes.map((n) => [n.id, n]))
  const hits = new Map()
  const deltas = profile.timeDeltas || []
  let totalUs = 0
  for (let i = 0; i < profile.samples.length; i++) {
    const id = profile.samples[i]
    const us = Math.max(0, deltas[i] ?? 0)
    totalUs += us
    const node = byId.get(id)
    const cf = node?.callFrame
    if (!cf) continue
    const fn = cf.functionName || '(anonymous)'
    if (fn === '(idle)' || fn === '(program)') continue
    const file = (cf.url || '').split('/').pop() || ''
    const key = `${fn} @ ${file}:${cf.lineNumber}`
    hits.set(key, (hits.get(key) || 0) + us)
  }
  return [...hits.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([frame, us]) => ({ frame, ms: Math.round(us / 1000) }))
}

async function withProfile(cdp, fn) {
  try {
    await cdp.call('Profiler.enable')
    await cdp.call('Profiler.setSamplingInterval', { interval: 200 })
    await cdp.call('Profiler.start')
  } catch {
    return { result: await fn(), topFrames: [] }
  }
  const result = await fn()
  try {
    const { profile } = await cdp.call('Profiler.stop')
    return { result, topFrames: summarizeProfile(profile) }
  } catch {
    return { result, topFrames: [] }
  }
}

async function main() {
  let cdp = await connect()
  try {
    const booted = await waitOneDocket(cdp)
    cdp = booted.cdp
    await sleep(1200)
    const harness = await installHarness(cdp)

    // Pick the two unarchived masters with the most children dynamically (with optional env overrides)
    // so the bench runs cleanly on any real-data copy without hardcoded personal session IDs.
    const pickedMasters = await cdp.evalJs(`(() => {
      const metas = window.__docket?.sessionStore?.metas?.() ?? [];
      const counts = new Map();
      for (const m of metas) {
        if (m.masterId && !m.archived) counts.set(m.masterId, (counts.get(m.masterId) || 0) + 1);
      }
      const masters = metas
        .filter((m) => m.isMaster && !m.archived)
        .map((m) => ({ id: m.id, children: counts.get(m.id) || 0 }))
        .sort((a, b) => b.children - a.children);
      return {
        big: ${JSON.stringify(OVERRIDE_BIG_MASTER_ID)} || masters[0]?.id || '',
        alt: ${JSON.stringify(OVERRIDE_ALT_MASTER_ID)} || masters[1]?.id || masters[0]?.id || '',
      };
    })()`)
    const BIG_MASTER_ID = pickedMasters.big
    const ALT_MASTER_ID = pickedMasters.alt

    // Measure 1: Host direct RPC timings on live proof host (cold & warm where applicable)
    const hostTimings = await cdp.evalJs(`(async () => {
      const reg = window.__docket?.registry;
      const ss = window.__docket?.sessionStore;
      const ws = window.__docket?.workspaceStore;
      const link = reg?.links?.().find((l) => l.connected && l.environmentId !== 'local') || reg?.links?.().find((l) => l.connected);
      if (!link) return { error: 'no connected link' };
      const time = async (method, params) => {
        const t0 = performance.now();
        try {
          const res = await link.request(method, params, { retry: false });
          return { ok: true, ms: Math.round(performance.now() - t0), size: JSON.stringify(res ?? null).length };
        } catch (e) {
          return { ok: false, ms: Math.round(performance.now() - t0), err: String(e?.message || e).slice(0, 80) };
        }
      };
      const out = {};
      out.boardBigCold = await time('batch.board', { masterId: '${BIG_MASTER_ID}' });
      out.boardBigWarm = await time('batch.board', { masterId: '${BIG_MASTER_ID}' });
      out.boardAltCold = await time('batch.board', { masterId: '${ALT_MASTER_ID}' });
      out.sisterCold = await time('sister.get', { masterId: '${BIG_MASTER_ID}' });
      out.sisterWarm = await time('sister.get', { masterId: '${BIG_MASTER_ID}' });
      out.runPlanGet = await time('runPlan.get', { masterId: '${BIG_MASTER_ID}' });
      out.sessionListLive = await time('session.list', { archived: false });
      out.sessionListArchPage1 = await time('session.list', { archived: true });
      out.resourcesListAll = await time('resources.listAll', {});
      out.reviewsList = await time('reviews.list', { scope: 'all', limit: 100 });
      const firstWs = ws?.getSnapshot?.().workspaces?.find(w => w.environmentId === link.environmentId) || ws?.getSnapshot?.().workspaces?.[0];
      if (firstWs) {
        out.wsIconCold = await time('workspace.icon', { workspaceId: firstWs.id });
        out.wsIconWarm = await time('workspace.icon', { workspaceId: firstWs.id });
      }
      out.doctorGet = await time('doctor.get', {});
      const localLink = reg?.links?.().find((l) => l.connected && l.environmentId === 'local') || link;
      const tDev = performance.now();
      try {
        const r = await localLink.request('devices.computers', {}, { retry: false });
        out.devicesComputers = { ok: true, ms: Math.round(performance.now() - tDev), size: JSON.stringify(r ?? null).length };
      } catch (e) {
        out.devicesComputers = { ok: false, ms: Math.round(performance.now() - tDev), err: String(e?.message || e).slice(0, 80) };
      }
      return out;
    })()`, 40000)

    // Measure 2: Open Overview (cold + warm)
    const overview = {}
    for (const pass of ['cold', 'warm']) {
      await cdp.evalJs(`window.__benchReset(); window.__benchPorts?.navigate({ version: 2, kind: 'overview' });`)
      const p = await waitPaint(cdp, `!!document.querySelector('.ov, [data-view="Running"]')`, 5000)
      await sleep(350)
      const s = await cdp.evalJs(`window.__benchSnap()`)
      overview[pass] = { ms: p.ms, ok: p.ok, ...s }
      if (pass === 'cold') {
        await cdp.evalJs(`window.__benchPorts?.navigate({ version: 2, kind: 'chats', workspaceKey: 'chats' });`)
        await sleep(300)
      }
    }

    // Measure 3: Switch between 3 workspace tabs + return to tab 0 (warm tab switch)
    const tabSwitches = await cdp.evalJs(`(async () => {
      const tabs = window.__benchPorts?.identity?.tabs?.slice(0, 3) ?? [];
      const seq = tabs.length > 1 ? [...tabs, tabs[0]] : tabs;
      const results = [];
      for (const tab of seq) {
        window.__benchReset();
        const t0 = performance.now();
        window.__benchPorts.navigate({ version: 2, kind: 'workspace', workspaceKey: tab.key });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const firstFrameMs = Math.round(performance.now() - t0);
        await new Promise((r) => setTimeout(r, 450));
        results.push({ firstFrameMs, snap: window.__benchSnap() });
      }
      return results;
    })()`, 15000)

    // Measure 4: Open 194-child master page, switch faces (Transcript <-> Sister <-> Resources), open child & Back
    const masterProf = await withProfile(cdp, () => cdp.evalJs(`(async () => {
      const ss = window.__docket.sessionStore;
      const meta = ss.metaOf('${BIG_MASTER_ID}');
      if (!meta) return { error: 'master not found' };
      const host = ss.hostIdOf(meta.environmentId) || meta.environmentId;

      // Navigate to master
      window.__benchReset();
      const t0 = performance.now();
      window.__benchPorts.navigate({ version: 2, kind: 'thread', thread: { host, sessionId: '${BIG_MASTER_ID}' } });
      // Wait for board rows to draw
      const boardReady = await new Promise((resolve) => {
        const check = () => document.querySelectorAll('[data-menu-id]').length >= 5;
        if (check()) return resolve(Math.round(performance.now() - t0));
        const mo = new MutationObserver(() => { if (check()) { mo.disconnect(); resolve(Math.round(performance.now() - t0)); } });
        mo.observe(document.body, { childList: true, subtree: true });
        setTimeout(() => { mo.disconnect(); resolve(-1); }, 8000);
      });
      await new Promise((r) => setTimeout(r, 500));
      const openMaster = { boardReadyMs: boardReady, snap: window.__benchSnap() };

      // Switch faces (Transcript, Sister, Resources)
      const faceResults = {};
      for (const faceName of ['Sister', 'Resources', 'Transcript', 'Sister']) {
        const btn = [...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent?.trim().startsWith(faceName));
        if (!btn) continue;
        window.__benchReset();
        const ft0 = performance.now();
        btn.click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const frameMs = Math.round(performance.now() - ft0);
        await new Promise((r) => setTimeout(r, 400));
        const key = faceResults[faceName + 'Cold'] ? faceName + 'Warm' : faceName + 'Cold';
        faceResults[key] = { frameMs, snap: window.__benchSnap() };
      }

      // Open a batch child thread from the master, then go Back
      const child = ss.metas().find((m) => m.masterId === '${BIG_MASTER_ID}' && !m.archived);
      let childOpen = null;
      let backToMaster = null;
      if (child) {
        window.__benchReset();
        const ct0 = performance.now();
        window.__benchPorts.navigate({ version: 2, kind: 'thread', thread: { host, sessionId: child.id } });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const childFrameMs = Math.round(performance.now() - ct0);
        await new Promise((r) => setTimeout(r, 500));
        childOpen = { frameMs: childFrameMs, snap: window.__benchSnap() };

        window.__benchReset();
        const bt0 = performance.now();
        window.__benchPorts.navigate({ version: 2, kind: 'thread', thread: { host, sessionId: '${BIG_MASTER_ID}' } });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const backFrameMs = Math.round(performance.now() - bt0);
        await new Promise((r) => setTimeout(r, 500));
        backToMaster = { frameMs: backFrameMs, snap: window.__benchSnap() };
      }
      return { openMaster, faceResults, childOpen, backToMaster };
    })()`, 25000))
    const masterNav = { ...masterProf.result, topFrames: masterProf.topFrames }

    // Measure 5: Open Reviews utility & Resources page (via sidebar Resources button on a workspace tab)
    const pagesNav = await cdp.evalJs(`(async () => {
      const out = {};
      // Reviews utility page
      window.__benchReset();
      const rt0 = performance.now();
      try {
        window.__benchPorts.navigate({ version: 2, kind: 'utility', utility: 'review' });
      } catch {}
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const reviewFrameMs = Math.round(performance.now() - rt0);
      await new Promise((r) => setTimeout(r, 500));
      out.reviews = { frameMs: reviewFrameMs, snap: window.__benchSnap() };

      // Navigate back to first workspace tab and open Resources overlay if present
      const firstTab = window.__benchPorts?.identity?.tabs?.[0];
      if (firstTab) {
        window.__benchPorts.navigate({ version: 2, kind: 'workspace', workspaceKey: firstTab.key });
        await new Promise((r) => setTimeout(r, 350));
      }
      const resBtn = [...document.querySelectorAll('.one-side button, aside button, nav button')].find((b) => /^Resources\b/i.test(b.textContent?.trim() || ''));
      if (resBtn) {
        window.__benchReset();
        const st0 = performance.now();
        resBtn.click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const resFrameMs = Math.round(performance.now() - st0);
        await new Promise((r) => setTimeout(r, 500));
        out.resources = { found: true, frameMs: resFrameMs, snap: window.__benchSnap() };
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await new Promise((r) => setTimeout(r, 150));
      } else {
        out.resources = { found: false };
      }
      return out;
    })()`, 15000)

    // Measure 6: Streaming burst responsiveness (Overview open, 40 live meta pushes/sec for 2s + hover + rAF jank)
    await cdp.evalJs(`window.__benchPorts?.navigate({ version: 2, kind: 'overview' });`)
    await sleep(400)
    const streamProf = await withProfile(cdp, () => cdp.evalJs(`(async () => {
      const ss = window.__docket.sessionStore;
      const sampleMetas = ss.metas().filter((m) => !m.archived).slice(0, 40);
      if (!sampleMetas.length) return { error: 'no metas' };
      window.__benchReset();
      const frameDeltas = [];
      let running = true;
      let lastFrame = performance.now();
      const rafLoop = (now) => {
        frameDeltas.push(now - lastFrame);
        lastFrame = now;
        if (running) requestAnimationFrame(rafLoop);
      };
      requestAnimationFrame(rafLoop);

      // Push 25 bursts (60ms apart = ~1500ms), updating 15 metas per burst (simulating 40 active streaming threads)
      const hoverLatencies = [];
      const buttons = [...document.querySelectorAll('.ov button, .one-window header button')].slice(0, 12);
      for (let tick = 0; tick < 25; tick++) {
        const batch = [];
        for (let j = 0; j < 15; j++) {
          const m = sampleMetas[(tick * 7 + j) % sampleMetas.length];
          batch.push({ ...m, status: 'running', activity: 'Step ' + tick + '-' + j, updatedAt: Date.now() });
        }
        ss.injectPush({ push: 'sessions', sessions: batch }, sampleMetas[0].environmentId);
        // Measure pointerover/pointermove dispatch latency on a row/tab
        const btn = buttons[tick % Math.max(1, buttons.length)];
        if (btn) {
          const ht0 = performance.now();
          btn.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false }));
          btn.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
          await new Promise((r) => setTimeout(r, 0));
          hoverLatencies.push(Math.round(performance.now() - ht0));
        }
        await new Promise((r) => setTimeout(r, 60));
      }
      running = false;
      await new Promise((r) => setTimeout(r, 150));
      const dropped = frameDeltas.filter((d) => d > 33).length;
      const maxFrameMs = Math.round(frameDeltas.reduce((m, d) => Math.max(m, d), 0));
      hoverLatencies.sort((a, b) => a - b);
      const p95HoverMs = hoverLatencies[Math.floor(hoverLatencies.length * 0.95)] ?? 0;
      const maxHoverMs = hoverLatencies.at(-1) ?? 0;
      return {
        frames: frameDeltas.length,
        droppedFramesOver33ms: dropped,
        maxFrameMs,
        p95HoverMs,
        maxHoverMs,
        snap: window.__benchSnap(),
      };
    })()`, 15000))
    const streaming = { ...streamProf.result, topFrames: streamProf.topFrames }

    // Measure 7: Typing latency under streaming on a thread composer
    const typingProf = await withProfile(cdp, () => cdp.evalJs(`(async () => {
      const ss = window.__docket.sessionStore;
      const meta = ss.metaOf('${BIG_MASTER_ID}');
      const host = meta ? (ss.hostIdOf(meta.environmentId) || meta.environmentId) : null;
      if (host) {
        window.__benchPorts?.navigate({ version: 2, kind: 'thread', thread: { host, sessionId: '${BIG_MASTER_ID}' } });
        await new Promise((r) => setTimeout(r, 500));
      }
      const input = document.querySelector('[data-composer-input], textarea, [contenteditable="true"]');
      if (!input) return { ok: false, why: 'no composer input' };
      const sampleMetas = ss.metas().filter((m) => !m.archived).slice(0, 20);
      window.__benchReset();
      input.focus();
      const keyLatencies = [];
      for (let i = 0; i < 20; i++) {
        // Interleave a streaming meta push every other keystroke
        if (i % 2 === 0 && sampleMetas.length) {
          const m = sampleMetas[i % sampleMetas.length];
          ss.injectPush({ push: 'session', session: { ...m, status: 'running', activity: 'Typing test ' + i, updatedAt: Date.now() } }, m.environmentId);
        }
        const kt0 = performance.now();
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
        document.execCommand?.('insertText', false, 'a');
        await new Promise((r) => requestAnimationFrame(r));
        keyLatencies.push(Math.round(performance.now() - kt0));
      }
      keyLatencies.sort((a, b) => a - b);
      return {
        ok: true,
        p50KeyMs: keyLatencies[Math.floor(keyLatencies.length * 0.5)] ?? 0,
        p95KeyMs: keyLatencies[Math.floor(keyLatencies.length * 0.95)] ?? 0,
        maxKeyMs: keyLatencies.at(-1) ?? 0,
        snap: window.__benchSnap(),
      };
    })()`, 15000))
    const typing = { ...typingProf.result, topFrames: typingProf.topFrames }

    // Measure 8: Warm reload boot with launch-mirror already saved (steady-state cold-window renderer boot)
    const mirrorReloadStart = Date.now()
    await cdp.evalJs(`location.reload()`).catch(() => {})
    await sleep(500)
    try { cdp.ws.terminate() } catch {}
    cdp = await connect()
    let warmBoot = null
    for (let i = 0; i < 60; i++) {
      try {
        const st = await cdp.evalJs(`(() => {
          const oneWin = !!document.querySelector('.one-window');
          const metas = window.__docket?.sessionStore?.metas?.().length ?? 0;
          const ready = performance.getEntriesByName('tc:ready')[0]?.startTime ?? null;
          const rail = performance.getEntriesByName('tc:rail-complete')[0]?.startTime ?? null;
          const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null;
          return {
            ok: oneWin && metas > 10 && ready !== null,
            fcpMs: fcp !== null ? Math.round(fcp) : null,
            readyMs: ready !== null ? Math.round(ready) : null,
            railMs: rail !== null ? Math.round(rail) : null,
            metas,
            usableMs: Math.round(Date.now() - ${mirrorReloadStart}),
          };
        })()`)
        if (st?.ok) { warmBoot = st; break }
      } catch {}
      await sleep(150)
    }

    const summary = {
      label,
      boot: booted.boot,
      warmBoot,
      harness,
      hostTimings,
      overview,
      tabSwitches,
      masterNav,
      pagesNav,
      streaming,
      typing,
    }
    console.log('BENCH_RESULT ' + JSON.stringify(summary))
  } finally {
    try { cdp.ws.close() } catch {}
  }
}

await main()
