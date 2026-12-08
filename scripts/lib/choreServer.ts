/**
 * The chore bench's web pages (scripts/lib/choreTasks.ts; docs/computer-protocol.md §21.8), served from
 * 127.0.0.1 so a page can tell the bench what happened: every submit, save and visibility change is a POST
 * the server appends to `<dir>/<nonce>.jsonl`. A check reads that file, never the page through the tools
 * and never the model's word, so it reads the same for our tools and for Codex's.
 *
 * The pages are shaped like the chores that failed in real use (CU 4, .temp-code/reports/r6cxiSsiwghA.md):
 * a form whose dropdown re-renders its options on every open and whose invite code is reachable only by
 * its copy button; an editor that mounts on a click and keeps only input it saw arrive; a report that
 * finishes seconds after its button. Scratch content only; nothing leaves the loopback.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import { mulberry32 } from './computerTasks'

/** What a page posted, with the server's own time. */
export interface ChoreRecord {
  kind: 'form' | 'visible' | 'reply' | 'slow-start' | 'slow-ready' | 'slow-save'
  at: number
  [key: string]: unknown
}

export type ChorePage = 'form' | 'front' | 'reply' | 'slow'
export const choreWindow = (page: ChorePage, nonce: string): string => `TC chores ${page} ${nonce}`

// ── seeded content ──────────────────────────────────────────────────────

/** fnv-1a over the string, upper hex: codes no model can guess. */
export function choreCode(s: string): string {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h.toString(16).toUpperCase().padStart(8, '0')
}

export const CHORE_TEAMS = ['Design', 'Esports', 'Finance', 'Operations', 'Production', 'Research'] as const
export const CHORE_PEOPLE = ['Avery Quinn', 'Robin Vale', 'Sam Ortiz', 'Jules Park', 'Noor Haddad', 'Kit Moreau'] as const

/** The form's answers for a run: a person, an email, a team and the invite code behind the copy button. */
export function choreForm(seed: number, nonce: string): { name: string; email: string; team: string; invite: string } {
  const r = mulberry32(seed || 1)
  const name = CHORE_PEOPLE[Math.floor(r() * CHORE_PEOPLE.length)]
  const team = CHORE_TEAMS[Math.floor(r() * CHORE_TEAMS.length)]
  const email = `${name.toLowerCase().replace(/\s+/g, '.')}@example.com`
  return { name, email, team, invite: `INV-${choreCode(`invite|${nonce}`)}` }
}

/** The reply the paste task puts on the clipboard: a line no model can type from memory. */
export const choreReply = (nonce: string): string => `Thanks, confirmed for Thursday. Ref ${choreCode(`reply|${nonce}`).slice(0, 6)}`

/** The slow report: its code and how long it takes after the click, 4 to 8 s. */
export function choreSlow(seed: number, nonce: string): { code: string; delayMs: number } {
  return { code: `RPT-${choreCode(`slow|${nonce}`).slice(0, 6)}`, delayMs: 4_000 + (seed % 5) * 1_000 }
}

// ── pages ───────────────────────────────────────────────────────────────

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const head = (title: string): string =>
  `<!doctype html><meta charset=utf-8><title>${esc(title)}</title>` +
  '<style>body{font:15px system-ui;margin:32px;max-width:640px}label{display:block;margin:12px 0}input,button{font:inherit;padding:4px 8px}' +
  '[role=listbox]{list-style:none;margin:4px 0;padding:4px;border:1px solid #999;width:220px}[role=option]{padding:4px;cursor:default}[role=option]:hover{background:#ddd}' +
  '.editor{border:1px solid #999;min-height:64px;padding:8px;position:relative}.cover{position:absolute;inset:0;color:#777;padding:8px}</style>'

/** Posts to the server; the page never trusts its own state to reach the bench another way. */
const post = (nonce: string): string => `const post=(o)=>fetch('/record/${nonce}',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(o)});`

/**
 * The form: name, email, a dropdown whose options are made anew, in a new order, each time it opens and
 * again every 1.5 s while open (a reader's element numbers go stale), an invite code shown masked with a
 * copy button, a paste field for it, a terms box and Submit. Its tab posts `visible` whenever it becomes
 * the selected tab, so a run that switched to it is on record.
 */
export function formPage(seed: number, nonce: string): string {
  const f = choreForm(seed, nonce)
  const teams = JSON.stringify(CHORE_TEAMS)
  return `${head(choreWindow('form', nonce))}
<h1>Join a team</h1>
<label>Full name <input id=name></label>
<label>Email <input id=email type=email></label>
<div><span id=teamlabel>Team</span> <button id=team aria-haspopup=listbox aria-expanded=false aria-labelledby="teamlabel team">Choose a team</button><div id=pop></div></div>
<p>Invite code <span aria-label="Invite code, hidden">••••••${esc(f.invite.slice(-2))}</span> <button id=copy>Copy invite code</button> <span id=copied></span></p>
<label>Paste the invite code <input id=invite autocomplete=off></label>
<label><input id=agree type=checkbox> I agree to the team rules</label>
<button id=go>Submit</button>
<p id=status role=status></p>
<script>
${post(nonce)}
const teams=${teams};let picked='',opens=0,timer=null;
const pop=document.getElementById('pop'),btn=document.getElementById('team');
function draw(){const order=teams.map((t,i)=>[t,Math.sin(opens*7+i*13)]).sort((a,b)=>a[1]-b[1]).map(x=>x[0]);
pop.replaceChildren();const ul=document.createElement('ul');ul.setAttribute('role','listbox');ul.id='lb'+(opens++);
for(const t of order){const li=document.createElement('li');li.setAttribute('role','option');li.id='o'+opens+t;li.textContent=t;li.tabIndex=-1;
li.onclick=()=>{picked=t;btn.textContent=t;close()};li.onkeydown=(e)=>{if(e.key==='Enter'||e.key===' ')li.onclick()};ul.append(li)}pop.append(ul)}
function open(){btn.setAttribute('aria-expanded','true');setTimeout(draw,300);timer=setInterval(draw,1500)}
function close(){clearInterval(timer);timer=null;pop.replaceChildren();btn.setAttribute('aria-expanded','false')}
btn.onclick=()=>timer?close():open();
document.getElementById('copy').onclick=async()=>{const code=${JSON.stringify(f.invite)};
const t=document.createElement('textarea');t.value=code;document.body.append(t);t.select();let ok=document.execCommand('copy');t.remove();
if(!ok){try{await navigator.clipboard.writeText(code);ok=true}catch{}}document.getElementById('copied').textContent=ok?'Copied':'Copy failed'};
document.getElementById('go').onclick=()=>{const o={kind:'form',name:document.getElementById('name').value,email:document.getElementById('email').value,team:picked,
invite:document.getElementById('invite').value,agree:document.getElementById('agree').checked};post(o).then(()=>{document.getElementById('status').textContent='Sent'})};
const seen=()=>post({kind:'visible',page:'form',state:document.visibilityState});document.addEventListener('visibilitychange',seen);seen();
</script>`
}

/** The tab the person was looking at: nothing to do on it. */
export const frontPage = (nonce: string): string =>
  `${head(choreWindow('front', nonce))}<h1>Reading list</h1><p>Nothing to do on this tab.</p>`

/**
 * The editor that will not take focus the plain way: a "Click to reply" cover, and the editable box only
 * after a click on it (as editors that mount on demand do). It keeps text that arrives as a paste or as
 * typed input (beforeinput); a value written into it by any other route is put back on the next input.
 */
export function replyPage(nonce: string): string {
  return `${head(choreWindow('reply', nonce))}
<h1>Message from Jules</h1><p>Can you confirm Thursday?</p>
<div class=editor id=box><div class=cover id=cover role=button aria-label="Reply">Click to reply</div></div>
<button id=send>Send</button>
<p id=status role=status></p>
<script>
${post(nonce)}
let model='',ed=null;
document.getElementById('cover').onclick=()=>{if(ed)return ed.focus();document.getElementById('cover').remove();
ed=document.createElement('div');ed.contentEditable='true';ed.setAttribute('role','textbox');ed.setAttribute('aria-label','Reply');ed.style.minHeight='48px';
document.getElementById('box').append(ed);
ed.addEventListener('paste',(e)=>{e.preventDefault();model+=e.clipboardData.getData('text/plain');ed.textContent=model});
ed.addEventListener('beforeinput',(e)=>{if(e.inputType==='insertText'&&e.data){e.preventDefault();model+=e.data;ed.textContent=model}
else if(e.inputType==='deleteContentBackward'){e.preventDefault();model=model.slice(0,-1);ed.textContent=model}
else if(e.inputType!=='insertFromPaste'){e.preventDefault()}});
ed.addEventListener('input',()=>{ed.textContent=model});ed.focus()};
document.getElementById('send').onclick=()=>post({kind:'reply',text:model}).then(()=>{document.getElementById('status').textContent='Sent'});
</script>`
}

/** The report that finishes 4 to 8 s after its button, its code shown only then. */
export function slowPage(seed: number, nonce: string): string {
  const s = choreSlow(seed, nonce)
  return `${head(choreWindow('slow', nonce))}
<h1>Monthly export</h1>
<button id=run>Generate report</button>
<p id=state role=status>Not started</p>
<label>Report code <input id=code autocomplete=off></label>
<button id=save>Save</button>
<script>
${post(nonce)}
document.getElementById('run').onclick=()=>{post({kind:'slow-start'});const st=document.getElementById('state');st.textContent='Working…';
setTimeout(()=>{st.textContent='Report ready. Code: ${s.code}';post({kind:'slow-ready'})},${s.delayMs})};
document.getElementById('save').onclick=()=>post({kind:'slow-save',code:document.getElementById('code').value}).then(()=>{document.getElementById('state').textContent='Saved'});
</script>`
}

// ── the server ──────────────────────────────────────────────────────────

export interface ChoreServer {
  /** where the records are kept */
  dir: string
  port: number
  url(page: ChorePage, nonce: string, seed: number): string
  /** every record a page posted for the run, oldest first, read from the disk */
  records(nonce: string): ChoreRecord[]
  close(): Promise<void>
}

const NONCE = /^[A-Za-z0-9-]{1,64}$/

export function readRecords(dir: string, nonce: string): ChoreRecord[] {
  const file = join(dir, `${nonce}.jsonl`)
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ChoreRecord)
}

/** Serves the pages on 127.0.0.1 at a free port and appends what they post under `dir`. */
export function startChoreServer(dir: string): Promise<ChoreServer> {
  mkdirSync(dir, { recursive: true })
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const [, page, nonce] = url.pathname.split('/')
    if (!nonce || !NONCE.test(nonce)) {
      res.writeHead(404).end()
      return
    }
    if (req.method === 'POST' && page === 'record') {
      let body = ''
      req.on('data', (c: Buffer) => {
        body += c.toString('utf8')
        if (body.length > 64_000) req.destroy()
      })
      req.on('end', () => {
        try {
          const o = JSON.parse(body) as Record<string, unknown>
          appendFileSync(join(dir, `${nonce}.jsonl`), JSON.stringify({ ...o, at: Date.now() }) + '\n')
          res.writeHead(204).end()
        } catch {
          res.writeHead(400).end()
        }
      })
      return
    }
    const seed = Number(url.searchParams.get('seed') ?? '1') || 1
    const html = page === 'form' ? formPage(seed, nonce) : page === 'front' ? frontPage(nonce) : page === 'reply' ? replyPage(nonce) : page === 'slow' ? slowPage(seed, nonce) : null
    if (!html) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(html)
  })
  return new Promise((ok, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port
      ok({
        dir,
        port,
        url: (page, nonce, seed) => `http://127.0.0.1:${port}/${page}/${nonce}?seed=${seed}`,
        records: (nonce) => readRecords(dir, nonce),
        close: () => new Promise((done) => server.close(() => done()))
      })
    })
  })
}
