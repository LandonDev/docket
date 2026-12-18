# Work: guest links

One named person outside lets themselves into one LifeOS document or sheet,
or one TempCode document or sheet kept as a file (`.tcdoc`, `.tcsheet`), on
a web page, by its address alone or after proving an email ("Who can
open", "The code", "Sign-in"), to view, comment or edit, until the link ends or the
owner revokes it; or into one LifeOS project, to view ("A project's
link" below; "A file's link"). Milestone 31 built it; the approved page is
`.temp-code/prototypes/work-workspaces-2/guest.html`, and docs/DESIGN.md
("History and Share", "The guest's page") holds the look. This is the one
place people outside reach the owner's data: every rule below is a check
with a test.

## A link

- **A row on the host that serves LifeOS's documents** (the box):
  `work_guest_links` (guests/store.ts) holds the id, the SHA-256 of the
  secret, the guest's name, the item (`{at: 'lifeos', table: 'docs' | 'sheets' | 'projects', id}`),
  its title, the role, when it was made, when it ends, when it was revoked,
  and the thread that made it or asked for it (none for his own). The
  secret is 32 random bytes in the address's fragment:
  `https://share.landonhale.com/g/<id>#k=<secret>` (the box's own name,
  `https://docket.landonhale.com`, while no guest origin is set). No request
  or log holds it. The row keeps it sealed (`secret_sealed`, AES-256-GCM with
  the link's id bound in) by a key in this host's vault (guests/addressKey.ts,
  `~guest-address-key`, a bare sealed secret the account sync never sends), so
  his window can ask for the address again, every time, with
  `work.guests.address`. A stolen database alone holds no address; the
  database and this host's vault together hold them all. A link made before
  the key, or on a host whose vault could not be read, keeps none: Replace
  address… gives it one that can be shown again. A Mac-hosted workspace's LifeOS items are shared from the box
  as well (§19); any other host answers `served elsewhere: <env>` and the
  client asks that one (renderer/work/guests/api.ts).
- **Roles.** `view` reads. `comment` reads, comments on words it selects and
  replies; the service makes the comment and marks the words. `edit` writes
  the document or the sheet's cells live. A sheet's link is `view` or `edit`
  (sheets keep no comments); a document's is any of the three, kept in
  LifeOS or as a file ("Comments on a file's link" below); a project's is
  `view` (`guestRolesOf`,
  src/shared/work/guestRoles.ts). His role change on a live link
  (`work.guests.setRole`, approve) keeps the address: the link's tokens from
  before stop opening anything, as a new address's do (`retoken`), its open
  sockets close, and the page asks again and opens as the new role
  (`afterRevoked`, src/hosted/guest/ending.ts).
- **Ends** thirty days out unless he picks (1, 7, 30 or 90 days in the
  dialog; an hour to a year on the wire). An ended or revoked link stays in
  the lists a week, muted.
- **Shared.** While any live link names an item, its LifeOS row's `shared`
  is on (`docs:setShared`, `sheets:setShared`; a project's link marks more,
  below); revoking the last link, or
  its end passing, turns it off within 30 s. A link goes live only once
  LifeOS has taken its item's `shared`: if it does not, the link is not made
  (the held act fails as not sent), and a live link whose item LifeOS has not
  marked since a start stays out of what the service is told until a tick
  marks it. Agents' writes to a shared item
  become suggestions, as for any shared item.

## Who can open

A link opens for whoever holds its address, or only for people who prove an
email. The rule is the link's `access` (`GuestAccess`,
src/shared/work/guestAccess.ts; the column `work_guest_links.access`, null
for anyone):

- **Anyone with the link** (`{kind: 'anyone'}`, kept as null): the link as
  it always was. One guest, `guest:<link>`, the name he gave the link, and
  the code path unchanged: no pass is read, no person is made, main is
  asked nothing at open.
- **Named emails** (`{kind: 'emails', emails}`, 50 at most, 20 on a
  thread's link): an address fits only as typed. `ken+x@a.com` is not
  `ken@a.com`.
- **A domain** (`{kind: 'domain', domains}`, 5 at most): the whole part
  after the `@` must match. `mail.purdue.edu` and `purdue.edu.evil.com`
  are not `purdue.edu`. A mailbox domain anyone can get an address at
  (`PUBLIC_DOMAINS`: gmail.com, outlook.com and the like) is refused: it
  would be "anyone" under another word.

Emails and domains are read strictly before any match (`readEmail`,
`readDomain`: lower-cased ASCII, one `@`, no quoted local part), so a
look-alike in another script is no address at all. `accessRefusal` says in
words why a rule cannot stand; `accessOf` reads a kept rule back and a rule
that cannot be read is `NOBODY` (a named list with no name), never
"anyone": a gate that cannot be read stays shut. So a domain added to
`PUBLIC_DOMAINS` later shuts every link whose kept rule names it, for
everyone, until he sets the rule again.

A thread's own rule names 20 emails at most (`THREAD_EMAILS_MAX`;
`GuestRuntime.create` reads `bySession`), and the card he presses says who
the link opens for (`guestLinkKind.words`).

**The press that covers a link** (`work_guest_links.covered_at`, stamped
once): his own Create of a gated link, his own rule put on one, his Send of
a mail or message that carries its chip (`chipAddresses`, guests/fill.ts),
and Copy address in his own window (`work.guests.address`,
`GuestRuntime.cover`). A link a thread asked for is not covered by its
making, nor by his press on the thread's card: until one of the four, no
code is mailed for it ("The code").

A rule needs a way of proving ready on this computer
(`GuestRuntime.ways`): with none, `create` and `setAccess` refuse in
`GATE_WORDS.noWay` ("This computer cannot mail a code yet.") and the link
stays as it was. The mailed code is ready when the item's job has a mail
account that can send one that minute (`codeReady`, below). Google's and
Microsoft's sign-in are ways too, each only once he has turned it on
("Sign-in"); with one on, a gate can stand where no code can be mailed.

**Changing the rule** (`work.guests.setAccess`, approve; `GuestRuntime.setAccess`):

- A rule put on, or taken off, kills every token of the link as a new
  address does (`retoken`): each open page meets the gate, or opens again
  as the plain guest. Taking the rule off ends every pass.
- One rule changed for another ends only the people it leaves out: each is
  cut (below), and comes back, under the same row and name, on a later
  proof that fits. The others notice nothing.
- A named list that names a mailbox he removed lets it prove again.

A thread reads a link's rule and how many people proved an email
(`GuestLinkRow.access`, `peopleCount`; the line `guest_link_list` says
"opens for 2 people (1 proved)"). It never reads a person or a proven
address, and it changes no rule: `setAccess`, `removePerson`, `allowPerson`
and `who` are refused to a thread like every other change.

### Purdue

A Purdue job (LifeOS sector `purdue`, `PURDUE_SECTOR` in
src/shared/work/guestAccess.ts) gets four things no other job does:

- **The rule starts on purdue.edu.** His Share sheet, a project's Share and
  the phone's form start a new link on "Anyone at purdue.edu"
  (`PURDUE_DOMAIN`), and New link starts there again. He may pick anyone
  else; nothing stops him.
- **The line says what a code proves.** Beside Create link,
  `purdueLine(rule)` reads the rule as chosen. The domain purdue.edu alone
  says "Purdue's data: anyone who can read a purdue.edu mailbox can open
  this. A mailed code is not Purdue's sign-in."; addresses all at
  purdue.edu say "anyone who can read one of these purdue.edu mailboxes"
  in its place. Any other rule, anyone with the link included, and a rule
  no link could stand on, says "Purdue's data: this shares it outside
  Purdue." A mailed code proves the
  guest can read that mailbox now: not that they are who the university
  says, nor that they still work there, nor that no one else reads the
  box. The line does not soften until a sign-in Purdue runs exists.
- **A new proof lasts a week**, not 30 days (`PURDUE_PASS_MS`), so a person
  who leaves the university loses the link within a week of their mailbox
  once their pass was made in the Purdue job; a pass made before a file
  moved into Purdue keeps its own end. `links.admit` asks LifeOS for the
  link's job at each proof and waits 1.5 s at most; a job it cannot read in
  that time counts as Purdue, since the shorter pass is the safer one. It
  then reads the link again, so a rule tightened, a revoke or a new address
  (Replace address) during the wait holds: the proof makes no person and no
  pass.
- **Downloads start off** (`defaultDownloads`, "Downloads" below). The
  phone sends no downloads, so its links allow none.

How the window knows: each row of `work.guests.list` carries `sector`, the
job LifeOS names for its item (`GuestLinkRow.sector`, `sectorKept` in
links.ts). A job read serves ten minutes. One read per item runs at a time,
and every list shares it; a list waits on it 1.5 s at most and is answered
meanwhile with the job last read. A read that fails keeps that job and is
tried again in a minute, as is one still unanswered after a minute, whose
late answer is dropped; only LifeOS's answer of no job takes it away. A job
that changes pushes `work.guests`, so an open sheet reads its rows again.
Absent means no job holds the item or LifeOS has never answered. The
sheet reads `work.guests.forItem` too, whose rows carry the same `sector`:
a sheet opened without the word (Manage… from a chip whose list timed
out) becomes Purdue's when its rows say so, or when its caller's word comes
late. The rule and the downloads each follow the job until he picks them
(`whoPicked`, `downloadsPicked` in ShareSheet.tsx); New link, after Create
or after Replace address, clears both picks. At a proof, a
file LifeOS answers is in no job gets 30 days: that is an answer, not a
failure. A thread's rows and a key that is not his carry
no `sector` (`forThread`); a thread's answer reads the sector of its own
scope.

## A person under a link

A visitor who proved an email that fits becomes a **person** under the
link: a row in `work_guest_people` (id, the email as proved, its key, the
name, the way, when proved and last seen, removed when and why) and the
principal `guest:<link>.<person>` (`guestPrincipal`; `guestOf` is the one
reader of a guest principal, and a link id holds no dot). The email stays
on the host: no token, no socket, no answer to another guest and no
message to the Work service carries it.

- **One door.** Every way of proving ends in a `ProvenVisitor`
  (src/shared/work/guestProof.ts) handed to `admit` (guests/people.ts,
  `GuestRuntime.admit`), which checks the rule as it stands, the removal,
  the seats and the name, then finds or makes the person and gives this
  device a pass. A way never writes a person itself: a mailed code and a
  sign-in at Google or Microsoft make the same person, and `via` notes
  which. `via: 'hub'` is the seam for Purdue's sign-in, which is not built
  ("Sign-in").
- **One mailbox, one person.** The key drops a `+tag` (`personKey`), so
  plus-addresses fill no seats. A link holds `PEOPLE_MAX` (50) people who
  stand; the next proof is refused `full`.
- **The name** is typed at the first proof (or a sign-in's), 80 characters,
  and is never the owner's nor another person's on the link, compared with
  case, spacing and Unicode forms aside (`foldName`); a first proof with
  none is refused. The same mailbox proving again keeps the name first
  given. Their caret and comments carry that name by their token's
  principal, whatever the page claims (`presenceName`, `guestNameIn`).
- **The pass** is a device's proof: 32 random bytes the page keeps
  (`localStorage['tc-guest-pass:<link>']`), its hash in
  `work_guest_sessions`. It lasts 30 days from the proof
  (`GUEST_PASS_MS`), a week for a Purdue job's link (`PURDUE_PASS_MS`,
  "Purdue" below), never past the link's end, and does not slide. It
  opens nothing without the link's secret, and only its own link. It ends
  at Remove, at a rule that leaves its person out, at Replace address and
  at Revoke. A role change keeps it.
- **The token.** `POST /g/<id>/open {secret, pass}` is how a page gets a
  token and how it renews one: the service checks the secret, then asks
  main (`guest-ask` `who-open`), which checks the pass, the person and the
  rule as they stand that second and signs that person's own ten-minute
  token (`whoOpen`). A gated link's facts carry no token: there is none to
  hand out to a secret alone. The service reads every token by its
  principal (`claimLive`, service/serve.ts): a gated link takes only a
  person it was told stands, signed since their last cut; a plain link
  takes its one guest and no person.
- **Remove** (`work.guests.removePerson`, admin): the person is marked,
  every pass of theirs ends, and their tokens are dead from the next whole
  second (`cutEdge`; main tells the service the cut, kept 15 minutes, past
  any token's life). Their document sockets close when the list lands and
  their sheet sockets inside a second; `/open` with their pass answers 403
  `removed`. Under a named rule their mailbox also leaves the list, however
  it was spelled; a list left with no name opens for nobody. Proving the
  same mailbox again lets nobody back in.
- **Allow again** (`work.guests.allowPerson`, admin) clears the removal
  and, under a named rule, puts the email back. Nothing signed before lives
  again: they prove once more. A domain rule changed since the removal may
  leave their address out; then it is refused (`ALLOW_OUTSIDE`). Both are
  admin, as `who` is: a key that cannot read the people cannot press on
  them.
- **Who** (`work.guests.who {source}`, admin): principal to
  `{email, name}` for the people who stand under an item's live links, for
  his own window's names and faces. A sheet's answer also names the people
  of each live gated project link whose projection, as the service was last
  sent it, lists that sheet: they select cells there under the project
  link's principal. A sheet the project stops listing loses them at once
  (`projectLinks.test.ts` "who a project’s guest is"). The answer names
  every standing person under the item, to his admin window alone; the
  window keeps only those a view shows (below). It is answered by
  the host that serves the item (`servedHere`, as `forItem`): any other
  host answers `served elsewhere: <env>` and the window asks there. A
  thread is refused, and so is a key that speaks for a model
  (`audience: 'mcp'`), before the host says where the item is served. The
  service has no such route. `work.guests.list` and `.forItem` carry `people` to the same
  callers alone; any other gets the rule and `peopleCount`.
- **Limits.** A person who reads their proof out to someone else has let
  them in under their own name: the other shows as them, and Remove ends
  it. Other people on one link read each other's comments under the name
  each typed at their proof, never an email (`guestAuthorName`, wire.ts,
  from the link's `people` names in its facts); a person he removed, any
  guest of another link, and the plain visitor of a link that once had a
  rule, is "A guest". A caret's name in a live document or sheet is another
  matter, older than people: everyone in the item sees it, whatever their
  link, and it is the link's name or the name the person typed, never an
  email.

## The code

A guest proves an address by six digits mailed to it. Docket owns the
code: main makes it, keeps its hash and judges a typed one
(guests/codes.ts; the shapes all three sides read are
src/shared/work/guestCode.ts). LifeOS only carries the mail. The Work
service checks the secret and a caller's limits and passes the rest to
main (`guest-ask` `who-code`, `who-code-check`, `who-code-state`): it
knows no rule's addresses, so it cannot tell a named one from another.

- **The ask** (`askCode`). The page sends an email, a name and a handle:
  32 random bytes it made and keeps in `sessionStorage`. What is no address
  answers `email`; no name `noname`; the owner's own name `name`
  (`foldName`, below). Then one row in `work_guest_codes` for the link and
  the mailbox (`personKey`, so a `+tag` is the same mailbox): the hash of
  link, mailbox and digits, the hash of link and handle, ten minutes
  (`CODE_MS`). A new ask for the same mailbox replaces the row: the code
  before it is dead, and the window that asked for it says "A newer code
  was asked for in another window."
- **The check** (`checkCode`). The digits open only with the handle of the
  browser that asked; any other handle answers `replaced` and spends no
  try. Five wrong tries (`CODE_TRIES`) and the code is dead. The compare
  is constant-time. A right code is deleted and then goes through the one
  door (`admit`, "A person under a link"): it works once, and of two
  checks sent at the same moment one finds no code. If the name is in
  use on the link, or none was given, the answer is `name` or `noname` and
  the code is put back (unless a newer ask took its place), so the page
  asks for another name and checks again with the same digits. `full` and
  `removed` are said only here, after the mailbox is proven.
- **The state** (`codeState`), by the handle alone: `live` or `none`, and
  under a domain rule where the mail is (`queued`, `sent`, `failed`). The
  page reads it every two seconds while it waits.
- **The mail** is LifeOS's `guestPublic:sendCode`
  ([work-lifeos.md](work-lifeos.md) "The code mail of a guest link"): from
  the job's own account, in fixed words ("123456 is your code to open a
  file Landon Hale shared"), with no word a guest or a thread chose and no
  title. It skips the Outbox by rule ([work-outbox.md](work-outbox.md)
  "Guest links: made at once, sent on his press"): no person can press for a stranger's code in
  time, and the press that counts is the one that covered the link.
- **Ready** (`GuestRuntime.codeReady`): the item's job (a LifeOS row's
  sector, a file's by the Work workspace whose folder holds it) must have
  an account that sends: Gmail, or Outlook with its carrier up
  (`guestPublic:ready`). The answer is read fresh at every ask for a code
  and kept a minute for `ways`. Why not is one of `account`, `outlook`,
  `lifeos` (out of reach), `job` (a file in no job with mail), `capped`.
- **No mail, no entry.** A code that cannot be mailed answers
  `unavailable` (the page: "We can’t send a code right now. Try again
  later, or ask Landon Hale.") and nothing opens. There is no way round on
  the page: no skip, no "continue without". Meet's own skip stayed in
  Meet's wrapper (hosted/meet/gate/CodeStep.tsx). He is told once a day a
  job ("Tells").
- **A link he has not covered mails nobody**: `unavailable`, with no tell.
- **A person he removed is mailed nothing** until he allows them again. A
  domain rule still fits their address, so the ask is answered as any
  other at the domain is: `sent`, a row no digits open, a state of `sent`.
  Anyone can type an address, so only a proven mailbox is told `removed`:
  an open under the pass it holds, or a code asked before he removed them.
- **What is over is dropped** (`pruneCodes`): a code past its ten minutes,
  with the address in its row, and a count past its day. At every ask and
  at the guests' pass every 30 seconds (`tick`), so an address nobody
  proved is kept ten minutes and no longer.

**One answer under a named rule.** Under `{kind: 'emails'}` every address
that is an address gets `sent` ("If this address can open the link, a code
is on its way."), in the same work: an address the rule does not name gets
a row no digits open and no mail; its asks and its wrong tries count as a
named one's do; its state is `live` for the ten minutes and its typed code
answers `wrong` with the tries counting down. A named address's mail goes
without being waited for, and a mail that failed or met a cap still
answers `sent` (the row stays, opened by no digits a guest holds). So
nothing a holder of the address can ask says who is named. A domain rule
is said on the gate itself ("An address at purdue.edu."), so its answers
are plain: `domain` for an address at none of them, and the mail's true
state.

**The caps.** Main's are rows in `work_guest_code_log` (a day is the last
24 hours), so a restart forgets none (`CODE_CAPS`):

| What | The line | Past it |
|---|---|---|
| asks for one mailbox on one link | 3 in 15 minutes, 6 a day | `capped` |
| wrong codes for one mailbox on one link | 20 a day | every code for it answers `locked`, and a new ask `capped` |
| code mails one link sends | 30 an hour, 60 a day | `capped` under a domain rule, `sent` and no mail under a named one; he is told |
| asks a caller makes (the service, `LIMITS.codes`) | 6 in ten minutes | 429 |
| wrong codes a caller types | each counts as a failed secret does (`LIMITS.failures`: ten in ten minutes) | 429 on every guest call from there |
| LifeOS's own (a fault on the box cannot pass them) | 60 mails a link a day, 200 for all links, 5 to one address across links | `capped`; the address cap tells him nothing |

A field no person sees (`website`, off screen, out of the tab order) is
sent with the ask; an ask that filled it is answered `sent` and dropped,
with nothing asked of main.

**A typed name** is compared folded (`foldName`): case, spacing, Unicode
forms, accents and marks no eye sees are put aside, and the common
look-alikes are one letter (Cyrillic and Greek twins of Latin letters; `l`,
`I`, `1` and `|`; `0` and `o`). "Lаndon Hale" with a Cyrillic `а` is the
owner's name.

**A thread's gated link.** `guest_link` takes `emails` (20 at most) or one
`domain`; its answer says who the link opens for and how its guests
prove an address, as this computer reports the link's ways
(`provingWords`, src/shared/work/guestProof.ts: "by a mailed code", "by
signing in with Google", both), and that no code is mailed until he sends
the link only where the link can mail one. The chip in his draft and the
held mail's line say the rule ("opens for 2 people after proving their
address"): his window's row carries no way, so it names none.

## Sign-in

A guest may prove an address by signing in at Google or Microsoft in place
of a mailed code. It is **dark until he sets it**: with no client pasted,
no link's facts name a way, the gate draws no press, `/who/start` answers
409 and `/g/auth/callback` is 404. The shapes all sides read are
src/shared/work/guestSignin.ts; main's part is `guests/signin/`.

**What he sets** (Settings → Files → Guest sign-in,
renderer/work/guests/GuestSignin.tsx; `work.guests.signin.get` and `.set`,
admin, his own window alone: a thread, a key that speaks for a model and a
key that may not manage are refused, and so is an `own` computer's key,
as for the box's other credentials, `OWN_DENIED` in src/shared/ownCaps.ts:
he sets it from the giver's window or the box's own). For each way a client ID and a client
secret, on the computer that serves guest pages:

- The **client ID** is a row of that host's `settings`
  (`work.guests.signin.<way>.clientId`). It is public: every sign-in
  address shows it.
- The **client secret** is a bare sealed secret in that host's vault,
  `~guest-signin-<way>` (signin/settings.ts), with no profile entry, as
  `~guest-address-key` is: the account sync walks profiles and never sends
  it. It is in no settings row, no `ServiceConfig`, no link facts and no
  log, and no call answers it: `get` and `set` answer `secretSet` and
  nothing more. The host itself reads it in two places: to know whether a
  way is on (`signinClient`, once a pass over the links, and for
  `secretSet`), and at the code exchange, the one place it leaves main,
  for the provider's fixed token address. A secret is one client's: a new
  client ID is refused without its own (`signinWrite`, and the dialog's
  field).
- The **redirect** is one fixed address, `<guest origin>/g/auth/callback`
  (a link id is 16 characters, so it is no link's), which he gives each
  registration. A host whose guest pages have no origin of their own
  (`work.guests.origin` unset) answers `redirect: null`, takes no client,
  and offers no way: a registered redirect must not move.
- A way is **on** with an ID, a secret and the guest origin. Main then
  names it in each gated link's `ways` and sends `signin: {redirect,
  clients}` in the link's facts (`GuestRuntime.signinFacts`): the client
  IDs, never a secret, read from the vault once a pass over the links. An
  emptied ID takes the way off and forgets its secret; the dialog asks
  first ("Turn off Google sign-in?"). A change reaches every open gate at
  the next `/open`.

**The flow.** Authorization code with PKCE (S256) and a nonce; scopes
`openid email profile` and nothing more.

1. `POST /g/<id>/who/start {secret, way}`: the service checks the secret
   as `/open` does, makes a `state`, a verifier and a nonce (32 random
   bytes each), keeps them in memory ten minutes (`PendingSignins`,
   service/routes/guestSignin.ts; ten starts a caller in ten minutes,
   `LIMITS.signins`; 200 a link, that link's own oldest going first, so a
   flood on one link alone evicts no other link's guest; 5,000 over all,
   past which the oldest of any link goes first), and answers
   the provider's address, built from fixed endpoints (`SIGNIN_AUTHORIZE`)
   and the client ID main named. Main is asked nothing.
2. The page keeps its place: `{id, secret, hash, at}` in
   `sessionStorage['tc-guest-signin:<state>']` (`stashSignin`,
   hosted/guest/session.ts), then goes to the provider by script. A browser
   that can keep nothing is not sent away: "This browser can’t keep your
   place while you sign in. Use a code instead.", or, on a link whose only
   way is a sign-in, "… Open the link in another browser." (`noStash`).
3. The provider sends the browser to `/g/auth/callback?state=…&code=…`,
   which serves the same page. It finds its stash by `state`, spends it,
   and puts the address back to `/g/<id>#k=…` with `replaceState` before
   anything reads it (`signinArrival`, `arrived` in GuestApp.tsx). A
   callback with no stash in this tab (another browser, a forwarded
   address, a reload) opens nothing: "Open the link again". A guest who
   took more than the ten minutes is in their own tab with their stash:
   they are back at their link's gate with no code carried ("That sign-in
   didn’t go through. Try again."). Each new stash sweeps away those
   older than ten minutes.
4. `POST /g/<id>/who/finish {secret, state, code}`: the service spends
   the state (first use, whatever comes of it; a state of another link is
   spent too) and asks main `who-exchange` with the code, the verifier and
   the nonce. Main trades the code at the provider's fixed token address
   with the client's secret and its own redirect, checks the id token
   (below) and the provider's rule, and hands the `ProvenVisitor` to
   `admit`: the same person a mailed code makes, `via` noting the way, the
   provider's `iss`, `sub` and tenant on the row. The answer is
   `GuestSigninDone`: the pass, or why not.

**The id token** is checked by hand (signin/idToken.ts; no library): the
algorithm is RS256 and nothing else (never `none`, never a shared-secret
one keyed with the public key); the signature, by WebCrypto, against the
provider's published keys (`JwksCache`: kept an hour, read once more for a
key id not among them; one read of an address at a time, shared by every
sign-in that waits on it, and the provider asked at most once a minute, a
first read that failed counted too; a read that fails goes on with the
keys kept for six hours more, `JWKS_GRACE_MS`, refusing only when none
are kept); `iss` (Google's two
spellings; Microsoft's `https://login.microsoftonline.com/<tid>/v2.0` for
the token's own `tid`); for Microsoft the signing key's own `issuer`
(`microsoftKeyFits`: the keys at the `common` address serve every tenant
and cloud, so the key must name the token's issuer, exactly, with
`{tenantid}` filled by the signed `tid`; a key that names none signs for
nobody); `aud` our client ID alone, as text or a list of one (a second
audience is refused whoever the authorised party is), and `azp` ours
where there is one; `exp`, `iat` and `nbf` with a minute of skew, and
issued within ten minutes; the `nonce` this sign-in was started with. A failure
is logged by the check's name alone (`id token: aud`) and answered
`failed`.

**What each proves** (signin/google.ts, signin/microsoft.ts). A provider's
unverified address is refused (`unverified`), never taken with a warning:

| | Counts as a proven email when | Under a domain rule |
|---|---|---|
| Google | `email_verified` is `true`, and the address is Gmail's or `hd` equals the address's own domain | `hd` must be one of the rule's domains: the account is managed by that organisation. A personal Google account made on a work address has no `hd` and is refused, under any rule: "Use a code instead." |
| Microsoft | `xms_edov` is the Boolean `true` and nothing that reads like it (the tenant owns the address's domain). `email` alone is only what an admin typed; `preferred_username` is never read | the address's domain must fit; `tid` is kept as the person's `tenant` |
| A mailed code | the code came back | the address's domain must fit. It proves a mailbox, no second factor |

**After the proof.** `rule` (the address may not open this link), `full`
and `removed` are said only here, to someone who proved the address is
theirs. A name the link cannot take (the account's is his, or another
person's here, or the account gave none) leaves the proof **held**: main
keeps the `ProvenVisitor` ten minutes under a ticket only this page gets
(`GuestRuntime.held`, by the ticket's hash; 500 at most, eight names
tried), the gate asks for a name alone, and `/who/finish {secret, ticket,
name}` (`who-name`) finishes it. The provider's code is spent by then, so
nothing is traded again. The ticket is taken before the door is asked: of
two names sent at the same moment one finds nothing, and a held proof lets
in once. It is put back only when the name was the trouble again, with the
end and the count it had, so its ten minutes run from the proof. A proof
held when he turns its way off opens nothing (`failed`). Google's `hd`
under a domain rule is judged at the door (`letIn`), so a held proof
meets the rule as it stands when the name comes, as a fresh one does.

**Google's picture** is fetched by main at the sign-in
(signin/picture.ts, under the rules Mail's `faceOf` fetches by): https, a
`googleusercontent.com` host with no port and no credentials, no redirect
followed, JPEG, PNG, WebP or GIF, 2 MiB at most read under the cap. It is
kept on the person (`setPicture`) and served by its tag ("Whose face").
The pass does not wait for it (`GuestRuntime.picture`): a slow picture
host delays nobody, and the face shows when the fetch lands. A later
sign-in with the same picture address fetches nothing while the person
wears that picture (kept in memory, so once more after a restart of main).
One request a person at a time: the same address waits on the fetch under
way, and a new address makes the older answer nobody's, late or not.
A picture that cannot be fetched leaves what they had. Microsoft gives none:
its id token carries no picture, and reading one would take more than
sign-in's scopes.

**The gate's side** (hosted/guest/gate/Gate.tsx). Under the form's
Continue, "Continue with Google" and "Continue with Microsoft", each only
when its way is in `ways`; alone, with no form, where no code can be sent.
A sign-in that let nobody in comes back to the gate with one line over
Continue ("That account doesn’t prove its address. Use a code instead.",
"That sign-in didn’t go through. Try again, or use a code instead.", "Use
an address at purdue.edu."), the code's form standing under it. One
choice at a time on that screen: while a code is asked for the sign-in
presses hold, and while a sign-in starts Continue holds, until it fails
or the screen changes. The page goes only to an `https://` address.

**What only he can do.** Register a Google OAuth client (Web application)
and a Microsoft Entra app (any organisation and personal accounts; a Web
platform; a client secret, which expires; optional ID-token claims `email`
and `xms_edov`), each with the redirect the dialog shows, and paste each
ID and secret. Then test a Purdue account against each: Microsoft may need
an admin's approval, and a Purdue Google account may carry no `hd`.

**The hub's SSO, not built.** The seam, so adding it changes no table:

- The hub sends the visitor to `/g/<id>#k=…&p=<pass>`, where the pass is
  a short signed token with the claims `{iss, aud: 'docket-guest', sub,
  email, name, exp, jti}`: `exp` at most two minutes out, `jti` spent
  once.
- Main verifies it against the hub's public keys from one host setting,
  `work.guests.hub.jwks` (as `work.lifeos.jwks`), with a check of its own
  for a pass: RS256 and the signature as `verifyIdToken` does them, `iss`
  the hub's, `aud` `docket-guest` alone, `exp` no more than two minutes
  out, and the `jti` spent once. `verifyIdToken` itself does not fit: it
  asks for `iat` and a nonce, which a pass does not carry. Then it builds
  a `ProvenVisitor` with `via: 'hub'` and the hub's `iss` and `sub`, and
  calls `admit`.
- That is one new way file under `guests/signin/`, one `guest-ask` kind,
  one setting and `'hub'` in a link's `ways` (`GUEST_WAYS` already holds
  it). work-kit's issuer list is not touched. A link that takes only the
  hub's sign-in (a `strict` rule) is a later rule, not this seam.

## The gate, attacked

Each row is a check and a test. The tests are in
`guests/access.test.ts` unless named.

| Found | Now | Test |
|---|---|---|
| A forwarded address opens the link for whoever holds it | Under a rule the address shows only the gate: his name, the rule's kind, no title. No token is signed without a pass | "a right secret with no pass gets the gate and no token" |
| A probe without the secret learns a gate stands | A wrong secret answers the uniform 403 `gone`, on `/open` and on the three code routes | "a wrong secret never shows the gate"; "the code routes ask main for nothing a caller has no right to, and hold a caller to its limits" |
| A forwarded code is typed in another browser | A code works only with the handle of the browser that asked, once, for ten minutes | `codes.test.ts` "a code is refused without its asker’s handle", "proves the mailbox it was mailed to and is used once", "works for ten minutes" |
| A guessed code | Five tries a code, three codes in 15 minutes, 20 wrong a day a mailbox, ten wrong a caller in ten minutes; constant-time compare | `codes.test.ts` "the sixth guess finds no code", "the day’s wrong codes lock the address" |
| A reused pass | Bound to its link and person by hash; useless without the secret; ends at Remove, a tightened rule, Replace address, Revoke, 30 days, a week in a Purdue job (a job LifeOS cannot name in 1.5 s counts as Purdue; a file in no job gets 30 days; a pass made before a file moved into Purdue keeps its end) | "a pass opens only its own link", "an ended pass gets the gate", "a Purdue job's link holds a proof a week, never past the link's end", "a job LifeOS cannot name at the proof gets the week, the shorter pass", "a proof waits on LifeOS for the link's job no more than a moment, …" |
| A look-alike domain | Exact match on an ASCII domain; a non-ASCII one is no address | `guestAccess.test.ts`, the table of look-alikes |
| A plus-address | A named rule matches the address as typed; a person's key drops the `+tag` | `guestAccess.test.ts` "a plus-address is its mailbox"; "the 51st person is refused" |
| A mail that never arrives | The gate stays shut; resend after 30 seconds within the caps; "Use another address"; a failed mail says so; one tell a day | `codes.test.ts` "no mail, no entry"; `hosted/guest/gate/gate.dom.test.tsx` "the gate offers no way round" |
| A flood of code asks | The caps above, main's in its database | `codes.test.ts` "the caps hold across a restart", "a link mails thirty codes an hour and sixty a day", "an unnamed address is never mailed" |
| A named rule's list read by trying addresses | One answer for every address | "a named rule answers every address alike" |
| A code mail before any press of his | No code is sent for a link with no `covered_at` | "a thread’s link mails no code until its address is sent"; `codes.test.ts` "a link he has not covered mails nobody" |
| A link with no rule asked for a code | 403 `gone`, as an unknown link | `codes.test.ts` "a link with no rule, an ended one and a revoked one have no code" |
| Two tabs | One pass, shared; the newest code wins and the older tab says so; a pass written in one tab opens the other | `hosted/guest/session.test.ts` "a second tab takes the first tab's pass"; `codes.test.ts` "a new code replaces the one before it" |
| A role change mid-session | The person's tokens die with the link's `keyedAt`; `stands()` re-checks before each write | "a view person cannot comment after the change" |
| A removed person's live token | `cuts` in the link facts; `claimLive` refuses a token older than the cut; sockets close by principal; a code they hold opens nothing, and no new one is mailed | "a removed person’s socket closes and their token is refused"; `codes.test.ts` "a removed person’s code opens nothing, and a full link says so", "a person he removed is mailed no code, and is answered as anyone at the domain is" |
| One code checked twice at once | The row is deleted before the door is asked: one session | `codes.test.ts` "two checks of one code at once make one session" |
| An address nobody proved, kept | Dropped ten minutes after its ask, whoever asks next | `codes.test.ts` "a code nobody typed is dropped at the next pass, with its address" |
| A thread reads a code from his Sent mail and proves as a named guest | A code mail is a code to LifeOS's one rule for what a bot reads (`isCodeMail`, convex/functions.ts): no key reads the outbox row it went from (`system: 'guest-code'`), nor the thread, the message or the raw message his Sent folder brings, known by the mail's fixed words. His own window shows them | LifeOS `test/behaviour/guestPublic.test.ts` "gives a key no code: not the row it went from, nor the copy in his Sent mail" |
| A person's token handed to another | Ten minutes, renewed only with the secret and the pass | "a token renews only with its pass" |
| A typed name that copies his or another person's | Refused when it folds to the owner's name (before any mail) or a person's on that link (after the proof, the code kept) | "a typed name cannot be the owner’s"; `codes.test.ts` "a name in use is asked for again and the code still stands" |
| A client-sent picture or name | `guardPresence` writes only the host's name and image; a sheet's `SheetPerson.image` is the person's record's | work-kit `server.test.ts`; "a guest’s presence carries their own picture’s address and never an email, whatever the page sends"; `sheet.test.ts` "a client cannot set a picture" |
| A guest reads another guest's email | Presence carries no email; `work.guests.who` answers his own windows only | "who is refused to a thread and to the service’s routes"; "a guest’s presence carries their own picture’s address and never an email, whatever the page sends" |
| A guessed address of a person's picture | The tag is 18 random bytes on the person's row, checked by the service and again by main; every miss is one 404 | "a wrong tag is 404, and so are another link, a removed person, an ended link, a link with no rule and a person with no picture" |
| A guest reads who a picture's person is from its address | The address is the link and the tag, `/g/<id>/face/<tag>`: it names no person. The service finds the wearer in the link's facts | the same test ("it names no person"); `sheet.test.ts` "a client cannot set a picture" |
| A picture kept after its person left, or a refusal kept after they came back | New link facts drop every picture whose person no longer wears its tag; a refusal and an unanswered ask are never kept | "link facts that no longer name a tag drop its picture"; "a refusal is never kept"; "a rule taken off a link takes its pictures with it, warm or not" |
| The service's memory filled with pictures | 64 pictures and 16 MiB at most, the one read longest ago going first; a late refusal puts nothing back | "keeps at most so many pictures and so many bytes" |
| A picture that is a page (SVG, HTML) | Kept as none unless JPEG, PNG, WebP or GIF; served `nosniff` under `default-src 'none'; sandbox` | "a picture that is no image a page may draw is kept as none" |
| A directory photo from his Outlook shown to a guest | His window's faces are blobs in his window; presence carries only the guest-origin address of a sign-in picture | `faces.dom.test.tsx` "dresses the bar's guests with their address and LifeOS's picture, and drops the picture presence carried" |
| His window looks up a photo for someone it does not show, or by an address that no longer stands | The window keeps the address of a person only while a view shows them. It asks again on the serving host's `work.guests` push and when that host's link opens anew; the old answer stays on screen for that one round trip and is dropped by the new answer, a refusal or a failed ask. A face that left before Mail's batch went is not asked for | `faces.dom.test.tsx` "names only the people a view shows", "keeps the people of every open view", "when the host says the item's guests changed, the faces stay while it is asked again", "an answer from before an outage is not kept", "a refusal takes away what was told before it"; `boxFaces.dom.test.tsx` "asks for no address whose last face left before the batch went" |
| A link of several on one item ends and its people stay named | The guests' pass pushes `work.guests` when a live link left since the last pass, whatever the item's mark says | "his windows are told when one of an item’s links ends" |
| A reused sign-in answer, or a callback fed to another browser | `state` is spent on first use and lasts ten minutes, under its own link alone; the verifier goes from the service to main alone, with the code, and never to a page; a callback with no stash in this tab is refused | `signin/signin.test.ts` "a state is spent once", "a state lasts ten minutes, and the pending states are capped"; `hosted/guest/session.test.ts` "a callback with no stash is refused"; `GuestApp.dom.test.tsx` "a callback with no stash in this tab says Open the link again, and asks the host nothing" |
| A provider returns an unverified email | Google without `email_verified`, a personal Google account on a work address, an account another organisation manages, Microsoft without `xms_edov`: refused, and no person is made | `signin/signin.test.ts` "a provider returns an unverified email: Google without email_verified, a personal Google account on a domain rule, Microsoft without xms_edov", "each provider’s rule reads only what the provider vouches for" |
| A token signed for another app, a wrong issuer, a stale nonce, `alg` not RS256 | `aud` (our client alone: a second audience is refused), `iss`, `nonce`, `exp`, `iat` and the algorithm are each checked, after the signature | `signin/idToken.test.ts` (one test a check; "signed for another app is refused"); `signin/signin.test.ts` "a token signed for another app, from a wrong issuer, with a stale nonce or not RS256 lets nobody in" |
| A Microsoft key published for another tenant or cloud signs a token for this one | The signing key's own `issuer`, with `{tenantid}` filled by the signed `tid`, must equal `iss`; a key that names none is refused | `signin/signin.test.ts` "Microsoft’s signing key must be one it publishes for the token’s own issuer"; `signin/idToken.test.ts` "is refused when its signing key may not sign for its issuer, by the provider’s own rule for its keys" |
| A provider's key address down for a minute refuses every guest | The kept keys judge for six hours more; the provider is asked once a minute at most; nothing kept, nothing passes | `signin/idToken.test.ts` "a key read that fails goes on with the keys kept for some hours, and fails only with none kept" |
| The client's secret read by a thread, a key or the internet-facing process | In this host's vault alone, never read back, never in `ServiceConfig`, the link facts, a settings row or a log; never synced | `signin/signin.test.ts` "is never read back, never in what the service is told, never in a settings row", "is his alone to set and to ask after: never a thread, a key that speaks for a model, or a key that may not manage"; `signin/settings.test.ts` "is a bare secret of this host’s vault that the account sync never sends"; `awayHold.test.ts` |
| A sign-in where he turned none on | No way in `ways`, no start (409), no callback address (404) | `signin/signin.test.ts` "with no client pasted nothing of it shows: no way at the gate, no start, no callback address"; `hosted/guest/gate/gate.dom.test.tsx` "the buttons show only when a way is on" |
| A flood of sign-in starts, or a made-up finish | Ten starts a caller in ten minutes; a start asks main nothing; a finish reaches main only with a state this service made for this link, once; a link holds 200 pending states and evicts only its own | `signin/signin.test.ts` "the sign-in routes ask main for nothing a caller has no right to, and hold a caller to its limits", "a flood of starts on one link evicts that link’s own oldest, never another link’s guest" |
| A picture address that is not Google's, a redirect, a page dressed as an image, a body past its claimed size | Fetched only from `googleusercontent.com` over https, no redirect followed, raster types alone, 2 MiB read under the cap | `signin/signin.test.ts` "comes only from Google’s own picture host, over https", "is no picture when it is elsewhere, redirects, is no image a page may draw, or is too large" |
| A name copied from his, carried by a signed-in account | The proof is held and only a name is asked; the held ticket is this link's, ten minutes from the proof, eight names, used once | `signin/signin.test.ts` "a name the link cannot take is asked for with the proof held, once, under a ticket", "a held proof lasts ten minutes and eight names, and a name refused puts it back as it was" |
| One held proof finished twice at the same moment | The ticket is taken before the door is asked: one admission, one person, one pass | `signin/signin.test.ts` "a held proof lets in once: of two names sent at the same moment one finds no ticket" |
| A proof held past the moment he turned its way off | `who-name` asks whether the way's client still stands | `signin/signin.test.ts` "a held proof stops when he turns its way off" |
| Main out of reach | The gate stays shut and nothing counts against the caller. A service with no main answers 503 `starting`, and the page asks again. An ask or a check main took and did not answer is 504: main may have mailed or used the code, so the page asks once and says "cannot be reached" | "main out of reach leaves the gate shut and counts nothing"; `hosted/guest/gate/api.test.ts` "an ask or a check the host may have done is never sent twice" |

**Not stopped, and known:**

- A face address is a bearer key. Anyone who holds `/g/<id>/face/<tag>`
  reads that picture with no token, for as long as its person stands under
  the live link and keeps that picture. A guest he removed keeps every face
  address their page saw, so they can still fetch those pictures; a browser
  may also draw one from its own cache for an hour after it stops being
  served. What the address tells them is a link's id and a random tag: no
  person id, no principal, no email. The link is the pictured person's
  own, which on a sheet two links share can be another link than the
  viewer's: a peer learns that link's id, which opens nothing without its
  secret. A new picture, the person's removal, the link's end and the rule
  taken off all end the address. Allow again brings the same address
  back: the tag stays on the person's row, so a removed guest let in
  again, or anyone who kept the address, reads the picture once more.
  Nobody has a picture until the sign-in milestone lands.
- **A caret's label keeps the face it was first drawn with.** BlockNote
  builds a cursor's label once for each client and reuses the node, and
  work-kit's editor reads `faceFor` only then. A guest who puts a caret in
  before the lookup answers keeps initials on that caret for the session,
  and a caret that got a face keeps it after the person is removed, until
  they leave or the document is opened again. The bar and the comments
  follow the lookup. The fix is in work-kit (redraw each label when the
  face changes) and waits for its next pin; this milestone moves no pin.
- **A removed person's address lives one round trip in his window.** On a
  push or a reconnect the old answer stays on screen while the host is
  asked again, so no face blinks; the new answer, a refusal or a failed
  ask ends it. Between two pushes the window hears nothing: a link that
  ends is told at the guests' next pass, up to 30 seconds later.
- A guest of a document already reads the other guests' principals
  (`guest:<link>.<person>`) in the editor's awareness (`user.id`), and a
  sheet's edits carry `by`. That predates faces. A principal is no email.
- On the guest's sheet page the wire names no person (a presence's id is
  its socket's). The line groups faces by the picture's address where a
  person has one, else by name and hue. Past eight people hues repeat, so
  two people with no picture, one name and one hue draw as one initial.
  His own window is told the principal and never merges them.

- A person who reads their code to someone else has let them in under
  their own name. The other shows as them, and Remove ends it.
- **His Sent mail holds every code mail, and he reads it.** LifeOS gives
  no key a code mail (the row above), so a thread's mail tools read
  neither the digits nor the mail. Two things remain. An address a code
  went to is counted among the job's mail contacts as anyone he wrote to
  is, with nothing that says a code went there; under a domain rule a
  thread that lists contacts can so see an address that asked. And a
  reader outside LifeOS's keys still reads the mail: his own window, his
  mail provider's own site, a thread driving his mail client on his
  screen. Such a reader that also holds the link's address can ask for a
  code to an address the rule fits, read it, and open the link as that
  person; a code somebody else asked for opens nothing for it, since a
  code works only with the handle that asked. He sees the person in the
  link's people, and Remove ends it.
- Under a domain rule, someone who holds the link can make his account
  mail codes to made-up addresses at the domain: 60 a link a day at most,
  200 across links. The cost is bounced mail from his account, and real
  guests of that link wait out the day.
- Under a domain rule, a removed person's ask answers at once and a
  standing person's waits for LifeOS to take the mail. Someone who holds
  the link and times the two learns that an address they typed was
  removed, and nothing else.
- LifeOS mails one address five codes a day across links; main lets a
  mailbox ask six times on a link. Under a domain rule the sixth ask of a
  day answers `capped` from LifeOS's count, not main's.
- Under a named rule, the link's send cap is shared: someone who drives a
  named address's mails to the cap could, by what then arrives, learn
  that an address is named. It costs 30 mails to mailboxes they must hold
  or know.
- Someone who holds the link and knows a named address can use up its six
  asks a day and replace its code as it arrives. The named person waits a
  day or asks him; nothing opens.
- The look-alike fold covers the common letters, not every script.
- **Nothing tells him when a provider refuses the client.** A client
  secret that expired (Microsoft's do) or a client he deleted makes every
  exchange fail (`invalid_client`); each guest reads "That sign-in didn’t
  go through", and Settings still shows the way on. The only trace is the
  host's log line ("the token call answered 401"). A tell for it, once a
  day, needs a new tell kind with its words, its day key and its place in
  the digest: more than this milestone's last pass, and left for one of
  its own. Until then the mailed code is the way round, where the link
  has one.
- **His window names no way of proving.** The made link's sentence, the
  held mail's line and the chip say "once they prove their address": a
  link's row carries no `ways`. Naming the way there (as the thread's
  answer does, from the host) means the row, its hand-kept wire mirror
  and the phone's contract each gain a field.
- **Settings' search offers Guest sign-in where Files draws no row**: on
  a setup where no computer serves guest pages on their own origin, or
  from a window that may not manage it. The map's `needs` marks are known
  without asking a computer, and this one is not; `files.vm` is the same.
  The result opens Files, with no row to land on.
- A sign-in tells a proven address that it may not open the link (`rule`).
  Under a named rule that is one fact about an address the visitor owns,
  never a way to try someone else's.
- A provider's own account takeover is the provider's: whoever can sign in
  as a guest at Google or Microsoft is that guest here, until Remove.
- A sign-in mails nothing, so it needs no press that covers the link
  (`covered_at`): the address still reaches a person only by his Send.
- A send of his that fails after its chips were filled leaves the link
  covered.
- The time a code takes to reach a purdue.edu mailbox from the box's
  Outlook is not measured: no real mail is sent in a proof. If it is often
  past three minutes, a Purdue code should live longer than ten.
- A Share sheet opened on an item whose job LifeOS has not yet named in
  1.5 s, from a cold cache, starts as an ordinary job's; it moves to
  purdue.edu when the read lands and pushes, but a Create pressed before
  that makes the link on the ordinary default, which the line under the
  form does not flag. The phone reads a workspace still loading as no job,
  and its draft is fixed when Create is pressed, so a job learned during
  the owner check does not change the request.
- A proof's sync to the service asks LifeOS again whether each gated
  link's job can mail a code once that answer is over a minute old, one
  link at a time. A stalled LifeOS can hold that past the service's 15 s
  check, so the guest sees a timeout after their code was spent and must
  ask again.

## Budgets by person

Under a link that asks who its guest is, "A link's budget" is one person's
(`GATED`, service/routes/budget.ts):

| | A plain link | A gated link |
|---|---|---|
| Sockets | 8 a link | 4 a person, 60 a link |
| Sockets with no token yet | among the 8 | apart from the 60: 4 a caller, 32 a link, 10 seconds each, 64 KB each |
| Bytes sent | one bucket a link | one a person; over all, a link ceiling of four buckets (`LINK_BYTES`) |
| Comments | 20 a minute a link | 20 a minute a person |
| Downloads | ten a minute a link | the same, a link |

A socket is some person's only once its token is read, and it stays that
person's (`GuestSocket`, routes/guestSocket.ts): the route runs each frame
inside the socket's record, and the service's verifier names the person
there. The page says nothing of who it is.

The upgrade asks for no secret, so whoever knows a link's id can open a
socket. Until its token is read a gated link's socket waits
(`seen.waiting`, `WAITING` by caller): it holds none of the people's sixty
places, what it sends counts against its own 64 KB and never a person's
bucket or the link's ceiling, and after ten seconds it is let go. A caller
with many addresses can still fill the 32 waiting places; that delays a new
page and closes none that is open. A socket on a link that took a new
address closes by name at that push and is not asked its token's age at any
later one (`STANDING`, serve.ts). A person's fifth socket closes 1013,
which the page takes as a dropped line and retries paced; one person over
their bytes closes 4429 with the seconds to wait and the others go on.
His window reads each person's open pages (`GuestPersonRow.open`, from
`seen.people`).

## A file's link

A `.tcdoc` or `.tcsheet` on the host that serves guests (the box) takes a link
of its own (`{at: 'file', host, path}`; its row adds `table` and `id`, a
digest of the resolved path, `fileLinkId`, so the phone reads it as any row).
`GuestRuntime.resolve` holds it: the host that has the file (another answers
`served elsewhere`), the caller's reach (`ctx.reaches`; a thread's at its
ask), the file there, not in a place others open (`sharedOf`) and not a copy
of a Teams file (`madeFromShared`), then a host whose pages a guest can reach
(`servesPublic`): a file others open is told it is shared where it lives on
every host, never "the box only". Each refusal is one line of `SHARE_REFUSALS`
(guestRoles.ts), which the Share sheet shows in the form's place.

**Share in Teams** (decision 9 of the files pass). A file in a place others
open is shared from its own page, never by a guest link. The window asks the
workspace's host for that file's page with the existing read method
`work.office.live.address` (office/live/handle.ts `addressOf`: the library's
web folder from its sync, or the address he gave, through `liveAddress`; a
`.tcdoc` kept for a Word file, `work_files_word.doc`, answers the Word file's
page; the file is located for the caller, so a key that could not name it
learns nothing). A Files row in a library or his OneDrive offers "Share in
Teams" ("Share in OneDrive") for a document, sheet or deck: asked as its menu
opens, live once the page is known, else greyed with "Share it from Teams."
(`PageActs.shareIn`, `actsFor`'s `shareIn`). A document's or sheet's header
Share reads the same and opens the page where the host names one
(`ShareButton`'s `workspaceId`, `fileShareOf`). Where the file is in a library
whose page the host knows none of, the answer says where it is shared from
(`home: 'Teams' | 'OneDrive'`, an optional field of `OfficeLiveAddress`) and
the header's Share in Teams is greyed with "Share it from Teams.", as the row's
is; any other file keeps the sheet. Share is drawn at once; a press before the
answer, the button's or File → Share…'s or More's (`openShare`, held by the same
`hold`), waits for it, the button busy meanwhile (its glyph turns to the spinner, `BusyLabel`,
`aria-busy`), and then opens the page or the sheet, or, greyed, says "Share it
from Teams." in a toast (`sayHome`), as File → Share… and More do on the greyed
button from then on (`ShareRefused` hears `useShareAsked`), and
a press after an ask that got no answer (undefined) asks again, so one drop
never leaves Share on the sheet; only the host's own "none" greys Share in Teams. A document kept for a
Teams file, where the host knows no page, says "This document is a Teams file
opened here. Share it from Teams." (`teamsCopy`). Revoking the link the sheet
just made takes its address from the sheet, so it cannot be copied after. The page
opens in his browser (`openUrl`); TempCode makes no link and sends nothing.

### A file's link is for one file

A link names its file by path, and a path can come to hold another file: one
moved or saved over it, a folder link pointed elsewhere. So a link also
remembers which file it was made for (guests/fileIdent.ts). A `.tcdoc`
carries an id of its own in an entry `ident.json`, a `.tcsheet` in its
`meta.json`; every save of ours keeps it (the document store keeps every
entry it does not write, a sheet's meta goes back as read), and a copy of
the file carries the same id, since it is the same document. The Work
service, the file's one writer, makes the id when a file has none
(`/internal/guests/ident`; a new `.tcsheet` is made with one). The link's
row keeps it (`work_guest_links.file_uid`), and it is checked in three
places:

- main, before every list it sends the service (`fileServes`): another id, or
  none, ends the link for good, as a file that went does;
- the service, on every request and socket of the link (`guestLink` in
  routes/guests.ts reads `guest.file {path, uid}`): another file at the path
  opens for nobody from the first request, before main's next pass;
- his press on a thread's request: the held act carries the id the file had
  when the thread asked (`fileUid`), and Create refuses another file at that
  name (`SHARE_REFUSALS.moved`).

A link made before files carried an id takes the id its file has at the next
pass, once (`adoptIdents`). A path is taken as the file it reaches: an
absolute path only, and a name that links to a Word file or a workbook is
refused, since the service would open and write the file behind it.

Save As that keeps a document linked to another file first turns every edit
link to it into a view link (store.ts `endGuestEditOn`, called by
files/saveAs.ts): the sockets close and the pages open again as readers, so
nothing a guest types reaches the linked file. An edit link to a document
that is already linked is refused (`SHARE_REFUSALS.linkedOut`).

A token is held to what its link is now: the service refuses one signed for
a role the link no longer has, whenever it was signed (`claimLive`), and a
sheet socket's ops and what it hears are checked against the link as it
stands at each op, not as it stood at hello.

- **No LifeOS mark.** The live link is the file's mark: `fileLinked`
  (guests/store.ts) makes the docs pillar's `othersOpen` and the sheets
  pillar's `shared` true, so an agent's own write to it is a suggestion, as
  on a LifeOS row marked shared.
- **One document, one workbook.** The link's item is named as its pillar
  names it, so the guest and his editor are on one: a `.tcdoc` by
  `fileDocName` of its resolved path, its token carrying `file` (work-kit lets
  a guest's token name one); a `.tcsheet` by `fileSheetId` of its spelling,
  the link telling the service the file (`sheetFile`). The sheet route opens a
  file for this host's own token while a pass of his names it, or a guest's
  token of the link that names it (`opensFile`, service/routes/sheet.ts),
  checked at hello and each second.
- **Ended when it no longer fits.** At each pass over the list (every 30 s
  and on every change) a file's link stands only while the file is there,
  its spelling still reaches the same file, it is still his alone, and an
  Edit link's document is not linked out by Save As (`fileServes`); a link
  that fails ends for good (`endFileLinks`), so a file put in its place later
  is never shown under it. Between two passes a link follows its path.
- **Edit and Save As.** A document Save As keeps linked to another file
  (`linkedOut`, docs/target.ts) takes View links only: an Edit guest's words
  would reach that file after each pause. Create and `setRole` say so.
- **A thread's file.** `guest_link {path}` takes a file in the thread's own
  workspace folder alone (`threadFile`: no fence binds a thread on its own
  host), and the held act keeps the file's id (`fileId`): his press makes the
  link only if the path still reaches that file. The Outbox shows the file's
  folder ("In").
- **No comments.** The open answer says `comments: false`; the page draws
  none, `/threads` answers none and `/comment` refuses.
- **Tokens by role.** A link's token is kept by link and role, and a list
  signed while the role changed drops that link until the next sync, so an
  older role's token is never handed out; a sheet socket checks its link
  again before each batch of ops, not only each second.
- Tests: guests/fileLinks.test.ts (the real service, a guest's and his own
  client on one `.tcdoc` both ways, a `.tcsheet` held to its link, revoke and
  a role change inside a second, a link ended when its file goes, Edit refused
  on a linked-out document, a thread's request held to its workspace and its
  file). A read-only review by GPT-6.2 Sol of the whole change is in
  `.temp-code/plans/landed/F-share-guest-link/sol-review.md`.

## The methods and the tools

The reply to `guest_link` and the thread's note after the owner creates the
link word the expiry day in `hisZone(ctx)`.

`src/shared/contract-work-guests.ts`:

| Method | Cap | What |
|---|---|---|
| `work.guests.list {}` | read | every listed link, live first, with when the service last saw each opened and how many sockets it holds |
| `work.guests.forItem {source}` | read | one item's links, for its Share popover |
| `work.guests.create {source, title, name, role, expiresAt, access?, downloads?, attempt?}` | approve | his own link (`access`: who may open, anyone when left out); answers `{link, url}`; `work.guests.address` gives the address again. `attempt` (the phone's, 8 to 64 characters): a repeat of the key makes no second link (below) |
| `work.guests.attempt {attempt}` | approve | what became of a Create link by its key, read without making anything: `{state: none \| making \| made \| refused \| unknown, linkId?, words?}` |
| `work.guests.rekey {linkId, attempt?}` | approve | a new address for a live link; the one before opens nothing from then on. `attempt` (the phone's) is answered once on Create's rows (`rekeyOnce`): a repeat answers `{again: true}` with no address, and `work.guests.attempt` reads it back |
| `work.guests.revoke {linkId}` | operate | at once |
| `work.guests.setRole {linkId, role}` | approve | what a live link may do, at once; the address stays |
| `work.guests.setAccess {linkId, access}` | approve | who may open a live link, at once ("Who can open" above) |
| `work.guests.removePerson {linkId, personId}` | admin | one person out of a gated link, at once |
| `work.guests.allowPerson {linkId, personId}` | admin | a removed person may prove again |
| `work.guests.who {source}` | admin | principal to `{email, name}` for an item's people; his own window only |
| `work.guests.setDownloads {linkId, downloads}` | approve | the formats a live link's guest may download, at once (`[]`: none); a project's link takes none ("Downloads" below) |
| `work.guests.ticket {source, title}` | operate | the owner's hosted editor (below); `source` is a LifeOS row or `{at: 'item', itemId}` for a document or sheet kept as a file |
| `work.guests.address {linkId}` | approve | a live link's address, for his Copy address and Open, each time; `{url: null}` for one not live or whose secret was never kept |

A thread's call to any but the two reads is refused; it makes its links with
the tools ("A thread's link" below).

## A thread's link

His Unify job of 2026-11-30: asked to share two sheets and put the links in a
draft, the thread could only ask for held links and told him Docket had none.
Now:

- **`guest_link {docId | sheetId | projectId | path, name, role, days, emails? | domain?}`**
  makes the link at once, as his own Share would, for an item of the thread's
  sector (a file: one in its own workspace's folder, `threadFile`, and within
  its reach as `resolve` rules), and answers its chip, `[[guest:<id>]]`, with
  what to do: put the chip, as written, where the link should go (its reply,
  a mail draft, a chat reply, a document); he sees the link and its address
  goes in when he sends. A Purdue job's answer adds the Share sheet's line
  for the rule it made (`purdueLine`), and its `domain` field says to use
  purdue.edu unless he gives an address outside it; the tool's own default
  stays anyone.
  `emails` (20 at most, `THREAD_EMAILS_MAX`) or one `domain`, never both,
  makes it a gated link ("Who can open"); the answer then says who it opens
  for and that no code is mailed until he sends it. A thread sets a rule only
  here, at the making: it has no `setAccess`, reads no person, and its link
  mails nobody until his Send or his Copy address covers it ("The code").
  The chip (src/shared/work/guestChip.ts) is plain text on purpose: it
  survives a mail's html and text, a chat, markdown and a model's copying,
  and names only the link's id, which opens nothing.
- **`guest_link_list {}`** lists the job's links (a LifeOS item's of its
  sector, a file's in its folder, and any its own tree made): chip, who, what,
  what they can do, when it ends, opened or not, who made it. Never an
  address.
- **`guest_link_revoke {linkId}`** revokes one its own tree made or asked
  for. Widening a link or a later end is a new link.
- **No address reaches a thread.** `maskGuestAddresses` reads any
  `…/g/<id>#k=<secret>` (plain, URL-encoded or HTML-escaped) as its chip in
  every Work tool's answer and thrown words (work/ctx.ts), every add-on's
  answer, LifeOS's MCP among them (addons/downstream.ts), the app's own tools
  (`app_read_thread`, apptools.ts `text`), a child's reply to its parent
  (orchestration.ts), and the app's notices and whispers to a thread. LifeOS's
  own MCP masks the same way.
- **At his Send the chip becomes the address** (guests/fill.ts): his own Send
  and the hold's `mail.send` (the mail's text, html and subject; in html a
  chip in the words becomes a link that reads as its address, one in an href
  the address), Send later at his press, a chat reply. A chip whose link is
  revoked, ended, not on this host or broken stops the send in words, and
  LifeOS refuses any send still holding `[[guest:` on every road of its own
  (its app, the phone, the scheduler, the worker last). A mail carrying a
  chip fits no grant and Away releases none ([work-outbox.md](work-outbox.md)
  "Guest links: made at once, sent on his press").
- **Where he reads a chip it is the link.** In an answer, an inline chip
  (`GuestChip`, work/guests/GuestChip.tsx): "Q3 budget for Ken Ito" and
  "Edit, until Dec 29", muted and with no menu once it no longer opens; a
  press offers Copy address and Open, each asking the host for the address
  with his own key. In Mail's composer and the draft beside a chat, work-kit's
  chip (`MailKit.guestLink`, asked of each connected computer, `chipLinkOf`),
  in the link's ink; a click opens its popover: what it shares and with whom,
  the access and the end, the downloads in words, then Copy address, Open
  guest page, Manage… (this Share sheet, open on that link's menu:
  `manageAsk`, guests/ManageLinkHost.tsx), Revoke… (`confirmRevoke`, once)
  and Remove from draft (`MailKit.guestLinkActs`, guests/chipActs.ts;
  [work-mail.md](work-mail.md) "Links in a draft"). The composer never holds
  the address. A push of `work.guests` makes every chip on screen read again.
  LifeOS's own composer shows "Docket guest link" with Remove from draft
  alone. A held mail in the Outbox
  says each link it carries above its Send ("Shares: Q3 budget with Ken Ito:
  Edit, ends Dec 29", in warning when it no longer opens).
- **From before.** A `share.guestLink` still waiting (made by the old tool)
  is made by his Create as before; the thread is then told its chip, and the
  item's Copy address asks for the address every time. A thread is not stuck
  on one: `outbox_list` says of each "superseded by guest_link: make the link
  directly", `outbox_request` refuses one with the same words, and when the
  thread's own tree calls `guest_link` for the same thing and guest (name
  compared without case), the link is made and that old request is withdrawn
  (`HeldStore.supersede`: stale, dismissed by the host, out of his count,
  never run; `OutboxRequests.supersede`). Another guest's request stays.
- **Live on the box, 2026-11-30.** A Sonnet Work thread in the Life job made a
  dummy LifeOS sheet and its edit link with downloads; it got the chip, the
  owner's `work.guests.address` gave a share.landonhale.com address, the page
  opened and the Excel and CSV downloads held the rows. It first called
  `guest_link` without its schema (a deferred tool) and then with the canvas
  item id as a LifeOS id: `guest_link` now leads its description with
  "Creates the link now. No Outbox item, no Create press.", takes the item id
  as `item`, and says what to give for an id LifeOS lacks.
- **What else holds an address back.** A mail or Outlook mail that names a
  guest link anywhere (its words, the quote LifeOS puts under a reply), an
  Outlook forward (Outlook builds its original, unseen here) and a calendar
  invite naming one fit no grant; a read key's Outbox reads get chips; reports
  to a parent, thread references and digest files are masked. The mask matches
  the `/g/<id>#k=` core and walks back over the scheme and host by hand, so a
  12 MB answer costs one pass.
- **Not closed** (GPT-6.2 Sol's review, `.temp-code/plans/landed/F-guest-links-threads/sol-review.md`).
  A Work thread's shell on the box runs as the host's user: it can read the
  database, the vault's key file and reach the loopback socket as the owner,
  the same gap every Work thread has for every secret this host keeps
  (work-scope.md). A thread with computer use could read an address on screen;
  an address he pastes into a thread reaches its model. An approve key may read
  addresses, as it may make links. A mail taken back from Send later is a draft
  with its addresses in it (every read a thread makes is masked). Retry of a
  mail whose first send carried an address sends that address again.

## A project's link

A link's item may be a LifeOS project (`table: 'projects'`): one named
guest views the project until the link ends. It is made from Share on the
project's bar or in its settings, or asked for by an agent with
`guest_link {projectId, name, days}`, held as any other.
The guest's project facts start with its state. The sector and its comma stay out.

- **What the guest gets** is LifeOS's `projects:guestView`, the one place
  the cut is made: the project's name, state and description, its figures,
  its tasks that are not dropped (title, state, priority, due date, notes,
  place in the tree) and its LifeOS documents and sheets by title. Main
  reads the answer back key by key (`src/shared/work/guestProjection.ts`,
  `guestProjectionOf`, with `GUEST_PROJECTION_KEYS` naming every key that
  may pass) and sends nothing else on.
- **What the guest never gets**: a comment, a history line, whom a task
  waits on, where a task came from, a thread, an agent, another project, a
  markdown note, a link, a file or a linked item; and no route that writes.
- **A document is its text, never its room.** A document's own link joins
  the document's live room, whose state keeps the words that were deleted
  and the marks of his comments, and carries every reader's caret. A guest
  of a whole project is shown none of that: the service reads the
  document as it stands (`collab.read`) and hands its markdown. The first
  paint shows the words and table cells without markdown marks. Later,
  the rich text view draws the lists and tables. Main signs
  no token for a document of a project's link and the link has no document
  socket. A sheet keeps its socket (a sheet's state holds no history), on
  a view token.
- **Main** (`guests/links.ts`) keeps one live `projects:guestView` for
  each project a live link shows (`watch`), and tells the service each
  link's projection in a message of its own (`supervisor.setProject`,
  `{t: 'project', linkId, project}`; never inside `setLinks`), with a view
  token for each sheet the projection lists, signed for that link and that
  sheet (`principal: guest:<id>`, `link`, ten minutes, signed again with
  five left). The supervisor keeps the last one for each link, so a
  service started again is told them again. While LifeOS has been out of
  reach a minute (`STALE_VIEW_MS`) the read may be old, so the projection
  is taken away until LifeOS answers: the page is told to try again and
  the link's sheets close. A project LifeOS no longer has ends its links
  (`endIfGone`).
- **Shared marks.** The Work service judges an agent's document write by
  the LifeOS row's own `shared`. So a project's link marks the project
  (`projects:setShared`, which LifeOS answers `guestView` only after) and
  every document and sheet its projection lists, the description's
  document among them (`docs:setShared`, `sheets:setShared`). `settle`
  keeps them in step, one run at a time: the service first, so what left
  is handed no more before its mark comes off; then the marks
  (`reconcile`); then the service again, so a document that joined is
  sent only once LifeOS reads it shared. An agent adds none: a thread's
  link into a shared project is refused (`work/projects/link.ts`) and so
  is a document made there (`/internal/doc/create`). `reconcile` tells projects first
  and then tells every document a live link shows again, because LifeOS
  marks a project's description with the project, both ways, and says
  nothing of it; and it never takes a mark off a row the service was last
  sent, so a read that changed while the list was being signed waits for
  the next pass. A new link's own mark takes its turn with the passes
  (`inTurn`). A revoke goes to the service at once, ahead of any pass that
  waits on LifeOS. A mark comes off when no live link shows the row, a
  document with a link of its own keeps it, and the rows this host marked
  are kept in `work_guest_marks`, so what an ended link showed is still
  unmarked after a restart. An agent's write through `/internal/doc/write`
  to such a document is a suggestion; an agent's task writes show at once
  (decision 7 of the projects plan).
- **The service** (`service/routes/guests.ts`, `serve.ts`):

  | Route | What |
  |---|---|
  | `POST /g/<id>/open {secret}` | the link's facts and the projection; no token. 503 until the projection has landed, and while it is taken away |
  | `POST /g/<id>/item {secret, table, id}` | one document or sheet the projection lists: a document's markdown as it stands, a sheet's view token. Anything else answers 403 `gone`, as an unknown link does |
  | `GET /g/ws/<id>/sheets/<sheet>` | that sheet's socket, read only, while the projection lists it; it takes only a token of the link its address names. The link's bare socket and any other path answer 404 |

  `claimLive` is the one check of a guest's token on every route: its link
  stands, and for a project's link the token is a sheet's and the
  projection still lists that sheet. It runs in the collab verifier (so a
  project link's token opens no document's room on any route), in the
  sheet route's hello and its every-second look, and when a projection or
  the list changes: a sheet that leaves the project, a revoke and an end
  all close the sheet's sockets within a second, and a document is handed
  no more from that moment. A project link's token opens neither
  `/threads` nor `/comment`.
- **The page** (`src/hosted/guest/ProjectPage.tsx`): the shared project
  screens (work-kit/projects) on work-kit's read-only client
  (`createGuestProjectsClient`), which says no to every right, so no
  control is drawn and Activity is left out. The page line names the project
  once and holds the
  screens' List or Board switch; there is no way back to a list of
  projects. It asks `/open` again every 15 seconds and when the window
  comes forward, so a task an agent changed shows then, and so does a
  revoke ("This link no longer opens anything"). The description is its
  document's text (`Session.child`, read again with each of the project's
  reads), with the stored lead until it comes. A document or sheet opens
  in place (`ChildPage` in GuestApp.tsx) with the way back first in the
  line, and Escape goes back too. A task's page puts its way back in the
  same first place (the line's `data-project-lead`, before the glyph), with
  its key where the screens' crumb was. Faces wear the image outline, as
  the desktop's do. A document is shown as text (`DocText`), read again every 15 seconds; one the
  project no longer lists is closed at the page's next read, and a link
  that ended shows the end. One that did not open says "Couldn't open this
  document" (or sheet), "Try again in a minute.", with Retry, as the page's
  own failures are said. `GuestApp.preview.tsx` draws the page over a
  stand-in host: a project's link, that failure, and an Edit link's
  document and sheet as far as they draw with no socket.
- **The owner's hosted editor** has no project: `work.guests.ticket`
  refuses one.

## Main and the service

The Work service is the internet-facing process and holds no signing key.
Main tells it every live link and every open ticket through
`supervisor.setLinks` (guests/links.ts `sync`; the extra fields on
`ServiceLink` are typed in guests/wire.ts): the secret's hash, the guest's
and the owner's names, the title, and a collab token main signed for the
link's item (`principal: guest:<id>`, `link: <id>`, no file path, ten
minutes, signed again with five left on a 30 s tick; a project's link
carries none, and what it shows goes in a message of its own, above; a link
that asks who its guest is carries none either, and instead its gate, the
ways of proving, each standing person's id and name and each recent cut,
"A person under a link"; with a sign-in on, `signin`: the redirect and each
way's client ID, never a secret, "Sign-in"). A revoked or ended
link is not sent, so the service no longer knows it: its document sockets
close at once (`collab.closeWhere`), its sheet sockets at the sheet route's
next second, and every route answers it as gone.

### The guest origin

A guest's page, the owner's hosted editor and his TempCode web session
(`/ui`, `/ws`, `/api`) shared one origin, `https://tempcode.landonhale.com`.
His session cookie is `Path=/; SameSite=Lax`, and `/ws` takes any socket
whose `Origin` is that host: one script fault on a hosted page, opened in a
browser where he is signed in, would be his whole app, with only the page's
CSP between. So guest pages have a hostname of their own,
`https://share.landonhale.com`. The tunnel sends the whole host to the Work
service, whose closed route list answers 404 for everything else; the cookie
is host-only and never reaches it; the page's CSP (`connect-src 'self'`)
holds as it is, since the page and its socket share the new origin.
`docket.landonhale.com`, the app's new name, is an owner origin like
`tempcode.landonhale.com` (src/shared/publicHosts.ts), never a guest one: a
guest page asked for there is sent on to the guest origin as from the old
name.

- Which origin new links and tickets carry is one host setting,
  `work.guests.origin` (service/config.ts `GUEST_ORIGIN_SETTING`), unset by
  default: then `publicOrigin` as before. `guestOrigin(ctx)` (links.ts) reads
  it for a guest's address and for his own hosted editor's; every other
  address of the host (the full editor, forms) keeps `publicOrigin`.
- `work.guests.setOrigin {origin}` sets it (admin; a thread's call is
  refused): the origin must be `https://` and a name, and is taken only once
  `<origin>/w/healthz` answers this very service's start mark, so a name
  that reaches nothing, or another machine, cannot break links. `null` puts
  it back.
- Once it is set (the service is told with its origins,
  `ServiceOrigins.guest`): `GET /g/<id>` and `GET /w/open` reached on any
  other host answer 308 to the same path on the guest origin, so an address
  already handed out keeps opening (a browser carries the fragment across);
  the guest's POST routes, `/threads` and `/g/ws/*` answer 404 there
  (routes/guests.ts `elsewhere`). A guest's socket takes the guest origin
  alone ([work-service.md](work-service.md) "Origins"). What is not a
  guest's stays where it was: `/w/hosted/`, `/w/healthz`, `/f/`, `/w/full/`,
  the Office routes, and an open page of his own renewing its pass.
- The DNS name and the ingress rule are the owner's or the master's step
  (docs/box.md "Cloudflare tunnel"), never a build's.

### A start is not an end

After a start the service knows no link until main has named them, and "not
in the list" would read as "gone", which a page takes for the end. So the
service is told whether its first list is one main settled
(`ServiceConfig.linksSettled`): the supervisor's last list, handed on when
the service alone restarted, is; the empty list of a main that has itself
just started, or whose keys are new, is not. Until main's first `links`
message every route that could answer "gone" answers 503 `{error:
'starting'}` instead (`/g/<id>/open`, `/item`, `/threads`, `/comment`,
`/g/ws/*`, `/w/open/redeem`, `/renew`), and counts no failed secret. Once
main has spoken, a link that is not in its list is gone at once (403).

Main sends that first list as soon as it can sign a token, and never before
(a list with no link in it would be its word that every link is gone). It
does not wait on LifeOS for it: what LifeOS was told of each row is kept on
this host (`work_guest_marks`), read back at a start, and a link whose row
is in it is sent at once. Each such row is still told to LifeOS once more
after the start, as every row is; a link with no record of a mark waits for
LifeOS's answer.

The signing key is new at every start of main and is kept nowhere. Pages
ask for a fresh token with their secret, so nothing needs the old key. A
link's `keyedAt` (the moment of its last new address or role) lives in
main's memory, and that is safe only because the key changes at a start: if
a key is ever kept across restarts, `keyedAt` must be kept in the link's row
with it.

## The routes

On the public listener (service/routes/guests.ts, item.ts). Callers are
told apart by `CF-Connecting-IP`, else the peer address.

| Route | What |
|---|---|
| `GET /g/<id>` | the page, the same bytes for any well-formed id |
| `POST /g/<id>/open {secret, pass?}` | the link's facts and its current token (a project's link: its projection and no token, above); a wrong secret, an unknown, ended or revoked link all answer 403 `gone`, gated or not, before anything says a gate stands; a gated link with the right secret and no pass that stands answers 401 `{error: 'who', gate, ways, owner}` (the rule's kind, a domain rule's domains, never a named email, no title), with one answers that person's facts and token (`me`, `name`), and for a removed person 403 `removed`; a plain link ignores `pass`; 503 `starting` until main has named its links ("A start is not an end") |
| `POST /g/<id>/who/code {secret, email, name, handle, website}` | asks for a mailed code ("The code"): 200 `GuestCodeAsked`; six asks a caller in ten minutes, then 429 |
| `POST /g/<id>/who/code/check {secret, email, code, handle, name?}` | a typed code: 200 `GuestCodeChecked`, the pass when it is right; a wrong one counts against the caller as a failed secret does |
| `POST /g/<id>/who/code/state {secret, handle}` | where the asked code stands: 200 `GuestCodeState`. On all three a wrong secret, a link that is over and a link with no rule answer 403 `gone`; a handle or code of the wrong shape 400; a service with no main 503 `starting`, and an ask or a check main did not answer 504 (the page does not send those twice) |
| `POST /g/<id>/who/start {secret, way}` | a sign-in at Google or Microsoft, started ("Sign-in"): 200 `{url, state}`; 409 for a way that is off; ten starts a caller in ten minutes, then 429 |
| `GET /g/auth/callback` | where a provider sends the browser back: the page, which finds what it stashed by `state`; 404 while no link offers a sign-in, and on any host but the guest origin |
| `POST /g/<id>/who/finish {secret, state, code}` or `{secret, ticket, name}` | the sign-in finished: 200 `GuestSigninDone` (the pass, or `name`, `noname`, `unverified`, `rule`, `full`, `removed`, `expired`, `failed`). On both POSTs a wrong secret, a link that is over and a link with no rule answer 403 `gone`; a shape that is none 400 |
| `GET /g/ws/<id>` | a document's or a sheet's link: the item's socket, bound to the link's item whatever the client names (a project's link has none: 404); the token is still checked inside (Hocuspocus for a document, the sheet route's hello for a sheet), and must be this link's own: another link's token for the same item opens nothing here, and a link's token opens nothing on `/w/doc/*` or `/w/sheet/*` reached directly |
| `GET /g/<id>/threads` | a document's comments, `Authorization: Bearer <token>`; authors other than the owner and this guest are named, not identified |
| `POST /g/<id>/comment` | `{quote, text}` or `{threadId, text}`, bearer; plain words only, 4,000 at most, built into the comment by the service; a reply only on a thread of this document |
| `POST /g/<id>/download` | `{format, sheet?}`, bearer: the item as a file main makes ("Downloads" below); a format the link does not allow 403, ten a minute a link, 25 MiB at most |
| `GET /g/<id>/face/<tag>` | a person's own picture, from their sign-in ("Whose face" below): no token, the tag is the key and names no person; `HEAD` answers the headers alone; 404 for a wrong tag, another link's tag, a removed person, an ended link, a link with no rule and no picture; 503 `starting` until main has named its links |
| internal `/internal/guests/seen` | for the audit list: when each link was last opened, and its open sockets |

Limits: 240 requests a minute per caller; ten failed secrets or tickets per
caller in ten minutes, then every open from there is refused for the rest
of the window, the right secret too; 20 comments a minute per link. A POST
whose `Origin` is another host is refused. The page and every hosted asset
carry `HOSTED_CSP` (scripts and connections to its own origin only, never
framed). A view link's document socket is read only (Hocuspocus drops its
updates); a comment link's too. A sheet guest is held to `GUEST_OPS`
(sheets/host/live.ts): cell values, formulas and styles, number formats set
and removed, rows and columns inserted or removed (1,000 at a time), merges
made and parted, a column's width, a row's height and its fit. Nothing
else: no sheet added, removed, renamed or moved, no name, note, rule,
filter, sort, table, chart or picture; one of those is refused as "a guest
cannot …" before any other check. `guestCells` keeps a cell's value, formula,
style and type only, and the page cuts its own writes the same way before it
sends (`src/shared/work/sheetGuest.ts`). A sheet link's sends are held to 600
a minute and 20 MiB an hour (routes/sheet.ts `SHEET_BUDGET`), past which a
batch is refused "too many edits at once: wait a minute". A message on a
sheet socket that is not an object with its kind closes that socket alone.
Nothing on these routes links to `/w/full/` or mints a full-editor token.

**A file link is the file it was made for, every moment.** The service reads
the file's id again when a token signs in and on every live check (the sheet
route's each second and before each batch), and a guest's document socket on a
file replaced since is let go within two seconds; main's comment relay checks
it too (guests/comments.ts). A comment is written only if, after its words are
read, the link still stands with the same role and the token is still good.

**A link's budget** (routes/budget.ts, counted in routes/guests.ts where a
link's frames pass, before the document sees them). A guest with an Edit
link holds a writer's token, and nothing else capped what a writer sends but
the 4 MiB frame.

| What | The line | Past it |
|---|---|---|
| bytes a link's document sockets send | 4 MiB at once, 1 MiB back a minute, one bucket a link whatever sockets it holds | the frame is not passed on and the socket closes 4429 "too much at once: wait N s"; until then the link's upgrades answer 429, so a page's tries cost a refused upgrade each. The page says "Too much at once. Your edits are kept and will send in a minute." and comes back by itself |
| sockets a link holds | 8 | the upgrade answers 429 |
| a document's state | 32 MiB (measured at most every ten seconds a document) | a guest's frame that adds to it closes 4413; the owner's own edits and every read go on. The page says "This document is as large as a guest can make it. Your last edit was not saved." with Reload |

**Whose name a caret carries.** A guest's presence is stamped whole by the
service (work-kit `guardPresence`): the name, a picture or none, and a hue
the service picks so two guests in one document never wear the same one
while eight are free (`presenceHue`: a principal keeps its hue while it
stays, its second tab wears the same, a newcomer takes one nobody wears).
The name is the link's, or under a rule the person's own (`guestNameIn`).
Whatever name, picture or address the page sent is dropped.
The owner's own connections carry his name as the host keeps it (`work.ownerName`,
learned from his default mail identity; `ServiceConfig.owner`, `namePresence`) and keep the rest they sent; unset,
his client's word stands.

**Whose face.** Two rules, never mixed.

- **Other guests see only the picture a person's own sign-in gave.** Main
  keeps it on the person's row (`GuestStore.setPicture`: JPEG, PNG, WebP or
  GIF, 2 MiB at most, anything else kept as none) under `picture_tag`, 18
  random bytes made new with each picture. Google's sign-in gives one,
  fetched by main at the sign-in ("Sign-in"); a mailed code and Microsoft give none.
  Main tells the service the tag with the
  person's name (`people.<id>.face` in the link's facts), never the bytes
  and never an address. The service's `presenceName` answers
  `{name, image}`, where `image` is `/g/<id>/face/<tag>`
  (`guestFaceIn`, guests/wire.ts) or null. The address names no person:
  the service reads whose tag it is from the link's facts
  (`facePersonIn`). A path, so the guest's page reads
  it from its own origin and its `img-src 'self'` stands. On a sheet the
  service sets `SheetPerson.image` the same way (routes/sheet.ts), from the
  person's record and never from the client's message.
- **`GET /g/<id>/face/<tag>`** serves it (routes/guests.ts `face`). An
  `<img>` can send no token, so the tag is the key: it is handed out only
  inside that item's presence. The service finds who wears the tag in the
  link's facts first (a link with a gate only, every person compared in
  constant time), then asks main once (`guest-ask` `face`) and keeps the
  bytes in memory. Main checks again: the link stands with its rule, the
  person stands under it, the tag is their picture's. A wrong tag, another
  link's tag, a removed person, an ended link, a link with no rule and a
  person with no picture all answer the same 404. It is sent with the
  stored image type, `nosniff`, `default-src 'none'; sandbox` and
  `private, max-age=3600`; a new picture has a new address. One list names
  the image types for main's store and the route (`PICTURE_TYPES`,
  guests/wire.ts).
- **What the service keeps** (`FACES`, `FACE_LIMITS`): only pictures, 64
  and 16 MiB at most, the one read longest ago going first. A refusal from
  main and an ask it did not answer are never kept, so a person removed
  while main was asked and let in again (their tag is kept) is served at
  the next request. A late answer never replaces a newer read under its
  key. Each time main sends the links' facts (`setLinks`, `pruneFaces`) the
  service drops every picture whose person no longer wears its tag under a
  live gated link: a removed person's, an old picture's, an ended link's.
- **In his own window a guest wears the face Mail finds by address**
  (work/guests/faces.ts). Presence names a guest by a principal, so the
  window asks `work.guests.who {source}` (admin; `WORK_ASKS`) once for the
  people a view shows on an item, and again only for someone not asked
  about since the item's guests last changed.
  - **Which host.** The ask goes to the pane's host; one that answers
    `served elsewhere` names the host that serves the item, which is asked
    directly from then on. The window hears that one host: its
    `work.guests` push and its link opening anew (`listen`, subscribed
    before the redirected ask is sent, so a change pushed while it answers
    is not missed). The bar and the document's comments read one answer;
    Mail's lookup stays in the thread's own workspace.
  - **What is kept.** The host's answer names every standing person under
    the item. The window keeps only the people an open view shows now
    (`readers`, each view's own list): someone who leaves every view is
    let go of at once, a late answer names no one who left, and the last
    view closing drops the entry and what it heard.
  - **When it is asked again.** On that host's push (a person proved,
    removed or let back in, a rule or a link changed, a link ended) and
    on its link opening anew, since a push may have been missed. What was
    told stays on screen while the host answers, so no face blinks; the
    new answer replaces it whole. An ask on its way when the change came
    is dropped (`gen`), and only the newest ask's answer is ever taken.
  - **When it fails.** A key that may not ask (`forbidden:`, "Only the
    owner") loses every address it was told and is asked again only when
    its link opens anew. Any other failure is asked again when the link
    opens, when the people change and when the view opens again; an
    answer from before a change is not kept past a failed ask.
  - **Who is asked about.** The bar asks for the three people it draws,
    never one it only counts (`barPeople`). A document asks for the names
    its open carried, the carets in it now and the authors of its comments
    (`useDocFaces`, `DocThreads.guestAuthors`, read again whenever the
    threads are), so a guest who commented and closed the tab still wears
    their face. A project's document opened in the Projects place does
    the same, with no thread and so no job's Outlook: LifeOS's picture or
    initials.

  The bar's `Presence` gains
  `address` and `picture` (LifeOS's `mail:faces` row), and `KindBar` draws
  `Face address=` inside a `HostFacesScope`: LifeOS's picture, else the
  Outlook directory's under its own rules, else initials
  (work-mail.md "Faces"). The picture presence carried is dropped there: the
  renderer's policy cannot load a guest-origin address, and it is not what
  his window shows. A document passes `faceFor` (work-kit `EditorKit`), so a
  guest's caret and comment wear the looked-up face or none. History's
  authors do too (`Author`). LifeOS's index and the host's faces are read
  only while a guest with an address is shown, and a photo is asked for
  only by the address of a person a view shows.
- **No directory photo reaches a guest.** A face found through his Outlook
  session is a blob in his window. No route serves it, and presence never
  carries it.
- **Sheet faces key by whose they are.** The service tells main each
  presence's principal (`SheetPresent.principal`, `presentOn`; a socket
  hears a name, a hue, a picture and cells, never a principal). Main hands
  his window the principal and drops the guest-origin picture
  (sheets/presence.ts `forWindow`). `facesOf` keys by principal, else the
  presence's own id, so two people of one name and hue are two faces.
  The guest's own sheet page hears no principal: it groups by the
  picture's address, else by name and hue (SheetPage.tsx; "Not stopped,
  and known").

An edit link's guest leaving a document cuts a `guest-end` version.
History and the document's comments name a guest by their link's name, or
under a rule their own (`guestNameOf`).

## Downloads

The owner's words: "when viewing guest links, there should be an option for the guest on the page to download the
file as a certain format depending on what the file is. This should be a setting when creating the guest link."

- **The setting.** A link keeps the formats its guest may download (`work_guest_links.downloads`, a JSON list; null is
  none; `last_download_at` and `last_download_format` its last one). A document's link offers Word (.docx), PDF and
  Markdown; a sheet's Excel (.xlsx), CSV of the sheet the page shows, and PDF; a project's link takes none, and Create,
  `setDownloads` and the held act refuse one (`downloadsRefusal`, src/shared/work/guestDownloads.ts, through
  `guestRefusal`). `work.guests.create` and `GuestLinkActSchema` take `downloads` (absent: none), and so does
  `GuestRuntime.create`. A link made before downloads allows none until he changes it.
- **Defaults.** `defaultDownloads(kind, sector)` (guestDownloads.ts): every format of the kind, none in the Purdue
  workspace (sector `purdue`) until he turns them on for that link. The Share sheet starts a new link with his last
  choice for the kind (localStorage `tc-share-downloads:doc` and `:sheet`, `keptDownloads` in renderer
  work/guests/downloads.ts), and a Purdue workspace's link with none whatever he chose for other jobs; a choice in a Purdue
  sheet is not kept for the others. The phone's Share sheet sends none, so its links allow none until he changes them.
  A thread's `guest_link` request allows none until that tool passes `defaultDownloads` for its job.
- **The Share sheet.** A Download row under Can: a toggle per format, all pressed by default, none pressed meaning
  the guest cannot download. A live link's menu holds "Guest can download" with a check row per format
  (`work.guests.setDownloads`). Settings' Shared with guests list shows no switch: its facts line says the last
  download, as the sheet's does (`linkFacts`: "…, opened Nov 22 3:10 PM, downloaded as PDF Dec 1, until Dec 20").
- **At once.** `setDownloads` sends the list to the service before it answers (`sync`, `GuestLinkFacts.downloads`),
  so a format turned off is refused from the next request. An open page reads the formats from `/open`, and asks again
  whenever its window comes forward (`focus`, `visibilitychange` in GuestApp.tsx), so a format he turned on shows
  when the guest comes back to the page; a refusal of a download takes the control away at once.
- **The route.** `POST /g/<id>/download {format, sheet?}` (service/routes/guests.ts `download`) on the guest's token,
  as `/threads` and `/comment` are (`bearer`: this link's own token, live, no older than its address or role; a
  project's link has none), with the POST's Origin check. A format that is not the kind's, or not the link's, is 403
  "This link does not allow that download." and main is not asked. Ten a minute a link (`LIMITS.downloads`), then
  429. The service holds no exporter: it asks main (`{t: 'guest-ask', ask: {what: 'download'}}`, waited on two
  minutes, `GUEST_ASK_MS`), and hands the file back only while the link still stands, its token still good and the
  format still allowed, as an attachment (`Content-Disposition` with the UTF-8 name, `no-store`, `nosniff`). Main's
  refusals are said in its words (413 for the cap), anything else as "The file could not be made right now. Try again
  in a minute." and logged. No route answers without a token.
- **What main makes** (guests/downloads.ts `answerDownload`, `makeFile`): the link read again (live, not a project's,
  the format allowed, a file's link still the file it was made for, `fileUid`), then from the item as it stands now:
  a document's Word and Markdown by the service's own writer (`/internal/formats/export` with `suggestions: false`: no
  suggestion, an agent's or anyone's, and none read); Word carries the comments only for a Comment or Edit link, as
  the page shows them (`guestRows`: another guest is "A guest" but a person of the same gated link, by the name they typed; no reactions, the guest's own under their name);
  PDF is that Word file without comments through LibreOffice. A sheet's Excel is the model writer's
  (`writeXlsxWhole` of the service's snapshot, whose suggestions wait beside the cells), CSV the sheet the page
  shows (its id from the grid, `writeCsv`; named "Budget - Q1.csv" when the workbook has several), PDF that Excel
  file through LibreOffice. A conversion runs on this host alone (`shared: true`). Past 25 MiB it is refused, "This
  file is over 25 MB, too large to download from here." The link was revoked or narrowed while the file was made:
  nothing is handed over.
- **His record.** Each download is kept as the link's last (`noteDownload`), logged, and pushed (`work.guests`), so
  his lists say it at once.
- **The page.** Download is a ghost extra-small verb in the line, before the faces, drawn only where the link allows
  a format (never on his own hosted page); under 640px its glyph alone. Its menu lists the formats ("Word (.docx)",
  "PDF", "Markdown (.md)"; "Excel (.xlsx)", "CSV of this sheet", "PDF"). While the host makes the file the glyph is the
  spinner in its place; the browser saves it under the host's name. A refusal is the page's own line under the header,
  the `failed` mark "Download failed" with the host's words and a Close (`DownloadLine`, Download.tsx); a link the
  host says is gone ends the page.
- **Tests.** guests/downloads.test.ts (main's answer and its refusals, each exporter's input and what it hands
  back, the route's guards against the real service, `setDownloads` told at once and a thread's call refused, the
  export holding no suggestion); src/shared/work/guestDownloads.test.ts; hosted/guest/Download.dom.test.tsx (the
  control, its menu by kind, the save, the refusal line, the control taken away, a change shown on focus, none on his
  own page) and SheetPage.dom.test.tsx (the sheet shown handed to Download); renderer work/guests/guests.dom.test.tsx
  (the Download row, his kept choice, Purdue, the link menu, the facts line). `scripts/e2e-guest-public.ts` step 3b
  on the live host: the control on an allowing link and not on a reader's, every format's bytes opening, a forged
  request 403, a revoked link no file.

## Comments on a file's link

A `.tcdoc`'s comment threads are rows in the app's database
(`work_docs_threads`, docs/threads.ts), which the Work service never opens.
So the service asks main over its wire (`{t: 'guest-ask'}` with `what:
'threads'` or `'comment'`, answered by `{t: 'guest-answer'}`; the
supervisor's `setGuestAsks`), and main answers for that link's own file
alone (guests/comments.ts `answerGuestAsk`): a link that is not live, or is
not a document kept as a file, is gone. The rules are the LifeOS
document's: plain words the service builds into the comment, 4,000
characters, 20 a minute a link, a reply only on a thread of this document
that still stands, a view link writes nothing (refused by the service and by
main), and a guest learns no other guest's name (`guestRows`: ids are
stand-ins made for the answer, and reactions, which name who reacted, are
left out). The words a new comment is about are looked for in the live
document opened as its file, and for a comment link the service marks them
(`quoteIn`, `markIn` in routes/guests.ts). His open editor hears of each at
once (`work.docs` push, `threads`), and History and the margin name the
guest by their link (`guestNameOf`). The page draws the same margin as for a
LifeOS document.

## Tells

Through the digest (`ctx.tell`, [work-digest.md](work-digest.md)), never a
thread, and with no deadline, so each waits for the day's digest
(guests/tells.ts):

- `guests.opened`: the first time a link is opened, "Dana Lee opened Spring
  LAN run of show", key `guest-open:<link>`.
- `guests.edited`: once a day for each link whose guest changed the item,
  "Dana Lee edited Spring LAN run of show", key `guest-edit:<link>:<day>`
  (the day in his zone).
- A link with a rule tells by person, not by link: the first time each
  person opens it, "Someone at purdue.edu opened Spring LAN run of show",
  key `guest-open:<link>:<person>`, and once a day each person edits it,
  key `guest-edit:<link>:<person>:<day>`. Under a domain rule a person is
  told by the domain of the address they proved; under a rule of named
  addresses, as "Someone", since a thread may read that list and one domain
  on it could name the one person (`someoneAt`). Never the address or the
  name they typed: a tell's title reaches every key that may read the
  digest, MCP keys among them, and People… shows who. The wire carries
  neither kind's key (`wireRow`, digest/ctx.ts): a key that names a person
  would tie their tells together, and to History's principal, so off the
  ledger such a row is named by its host and id. Past three people a link a
  day for each kind, the rest roll into one line, "4 more people opened
  Spring LAN run of show", key `guest-open-more:<link>:<day>`
  (`guest-edit-more:`), which replaces itself as the count grows. The day's
  own lines go to those who did it first: the service's seen map keeps `by`,
  per person (`noteOpened`, `noteWrote` with the person from the token;
  `first` keeps the first open's time when a second comes before main asks,
  `wroteFirst` the first change's, forgotten once main has read it,
  `takeSeen`), and what he was told is kept in the person's row
  (`first_opened_at`, `last_wrote_at`; `setPersonSeen`).
- `guests.codes`: once a day for a job whose gated links could mail no
  code when a guest asked, "Guests cannot get codes for Purdue: its
  Outlook cannot send right now", key `guest-codes:<workspace>:<day>`
  (`tellNoCodes`; the whys: no account, Outlook down, LifeOS out of reach,
  a file in no job with mail, too many asked for). The gate stays shut for
  everyone until he mends it. One mailbox at LifeOS's own day cap, and a
  link he has not covered, tell nothing.

A title holds the name he gave the link and the item's title as it was when
he made it: never a word a guest typed. A press opens the document or sheet
in its job (a file's job by its folder, a LifeOS row's by its sector), else
Settings → Files, where the links are listed (Guests). The service says what it saw
(`routes/seen.ts`: `at`, `open`, and `wrote`, set when a guest's document
frame that adds content is passed on or a guest's sheet batch is
acknowledged), main reads it on its 30 s pass (`tellSeen`), and what he was
told is kept in the link's row (`first_opened_at`, `last_wrote_at`), so a
restart tells nothing twice. The service's memory of an edit made in the
half minute before it restarts is lost with it: that day's tell then waits
for the guest's next edit.

## The page

`src/hosted/guest/` (built into `out/hosted/guest`, served at `/g/<id>` and
`/w/open`): one 44px line (the item's glyph and name, whose it is, "Can
edit", "until Dec 18", the guest's initials), then the owner's own editor
(work-kit/editor) or grid (work-kit/sheet) on the app's own tokens, light or
dark by the browser's setting. Before the guest's own face the line draws the
faces of who else is in the file (`Faces`: the app's 20px `Face`, lapped 6px,
each ringed in the hue of their caret, three and a count past four); the
owner's hosted page draws them too. A person whose own sign-in gave a
picture wears it there (`Person.image`, drawn only when it is this origin's
face address, `/g/<id>/face/<tag>`: `ownFace`); everyone else wears their initial. The owner's page says his own name on
his caret (`self`, handed over with his pass), never "You", which a guest
would read as themselves. What a link may not do is not drawn. A comment
link gets its own small bar over selected words, since the editor draws none
on a text it only reads. The page asks the service again with every token
the editor asks for, and when the host closes the document's socket as
revoked (4403, `ending.ts` `endingSocket`, the editor's `collab.socket`): a
link that is gone then ends the page at once, its document off the screen,
for an Edit, Comment or View link alike. A reader's editor shows no trouble
once the text is in, so without that close the open page kept the document
(W-46). A sheet's page ends on its own socket's 4403; a project's page,
which has no socket, on its next ask (every 15 s and when the window comes
forward). Each says "This link no longer opens anything". The service gives
one answer for every link that opens nothing, on purpose, so the page tells
one case apart by itself: a link past the end time this browser was given
says "This link ended Dec 18" and "Ask Landon Hale for a new one if you
still need it." (`endWords`; what it needs is kept in this browser's
`localStorage` under `tc-guest:<id>`: the end time, the owner's name, the
document's name, and the link's kind, role and whether it allows a download,
nothing else). The other states: too many tries, cannot be reached (Retry),
and loading bones (below). A host that is starting (503) is neither: the
first open asks again every 2 s for 2 minutes under the bones before it says
the page cannot be reached (`openWhenUp`).

**A sheet's frozen rows and columns** are the sheet's, as it stores them (an
.xlsx's pane, a .tcsheet's or a LifeOS sheet's snapshot): a guest sees the
header row the owner froze stay while they scroll, and a freeze he makes while
they are in the sheet reaches their grid as any edit does. A guest changes no
freeze (the page draws no Freeze, and `GUEST_OPS` takes no `set-frozen`), so
one guest never rearranges what the next one sees. On a narrow window the
grid draws no more frozen columns, or rows, than leave the scrolling part
half the width (or height), as Google's phone web does (work-kit's canvas
`fitFrozen`, a mutation run only on that page and never sent): three frozen
columns read as one on a 390px phone and come back when the window widens.

**A guest's filter is their own.** The sheet's filter shows on the page as
stored (its rows hidden, its header buttons drawn). A guest of any role
filters for themself alone (Filter for me, work-kit's canvas `filter="mine"`):
the first press on a header's button, or Filter for me on the right-press,
starts a filter the page alone shows, under one muted line, "Only you see
this filter", with Close, never sent; the sheet's filter from the owner meanwhile
is kept aside and comes back on Close, and the page keeps the guest's own across
a reload of the grid. The page sends no filter change at all (`RULE_MUTATIONS`
of kind filter are dropped before a batch goes): the service moves the sheet's
filter itself when rows move. No sort for a guest. On a phone the filter's menu
is a sheet from the bottom. Downloads are the sheet's (the stored freeze and
filter in the .xlsx, every row in the .csv), never a guest's view.

**While it loads** (docs/agents/loading-bones.md "The guest's page"). The
page is in bones from its first paint, before any of its code has come:
index.html holds the app's own bones (`GuestPageBones`, bones.tsx), each
drawing followed by Skullet's own boot script (public/bones.js), and
firstPaint.dom.test.tsx writes both from the components, so they cannot
drift. The bones are the page's own: the line (the glyph, a title, whose it
is, the access line, Download where the link allows one, a face), and the
body of the link's kind: a document's paragraphs in the editor's column
(the margin's 296px where it has comments and the window is 1032px or
more), with the format row's place for an Edit link, or the sheet's
`SheetBones` (work/sheets/bones.tsx: the format row an Edit link will have,
the formula bar, the lettered grid and the tabs). Which, the marks on
`<html>` say (`marksOf`): public/scheme.js sets them before the first paint
from what this browser remembers of the link, GuestApp from the link's
answer; with nothing remembered, a document's. The same drawing stands
through the open, the editor's code and a document's live copy (the editor's
`fallback`, `useTextBones`), so nothing moves from one wait to the next or
when the content lands (`scripts/proof-guest-bones.ts` films each moment and
fails on any layout shift; J78 does it on the real host). The HTML's bones
keep the 150 ms hold in CSS (`--bones-hold`), so a page that opens at once
shows none, and give way to the app's own (main.tsx `handOver`) once those
stand under them. A project's link draws the line's bones only; its page
draws its own once its code is in. What they add over the wire, gzipped: index.html
from 0.6 to 3.8 kB, and bones.js 5.1 kB (12 kB raw), cached after the first
visit; the page's own script is unchanged.

**The copy on a guest's device.** An Edit link's document page keeps the
document in this browser's IndexedDB (`tempcode-guest:<link id>:<document>`,
offline.ts), so words typed while the line is down outlive a closed tab and
are sent when the page next opens. A View or Comment link keeps none, and
the owner's page keeps none. The copy is wiped when the link ends (any way
the page learns it is gone), when the host refuses what it holds (a close
that says another writer's; wiped and read afresh once, never in a loop),
and when an update too large to send is stuck in it.

**The lines.** One muted line under the format row says when what is typed
is not saved yet: "Offline. Your edits are kept on this device until the
connection is back." (an Edit link), "…in this tab…" (the owner's page),
"Offline. Changes will show when the connection is back." (a reader). It
shows within two seconds of a change the host has not answered
(`watchedSocket` in ending.ts counts from a change sent to the host's next
word; a line that drops without a word is known to the browser only after
half a minute), at once when the browser says it is offline, and leaves at
the host's next word. An update the host cut as too large (close 1009) is
said once in the text's place, "That is too much to add at once. It was not
saved." with Reload, and the editor is gone: sent again it would be cut
again. After a reload an Edit link's caret is back in the text, at its start.
Under 640px every comment control keeps its drawn size and takes a 44px hit
area (guest.css).

**A sheet's page** runs work-kit's sheet session (`sheetLine.ts`; the account
is work-sheets.md "Live editing"): its own unanswered edits kept apart, one
batch in flight, everyone else's moved through them, and the grid editable
while the line is down under "Offline. Your edits are kept on this device
until the sheet is back." An Edit link's unsent edits live in IndexedDB
(`tempcode-guest:<link id>:sheet`, sheetQueue.ts: one tab a link, a day at
most), wiped with the document copies when the link ends. A refusal says
"Edit not saved" and why in plain words; edits that could not be kept are
said once ("3 edits made offline could not be kept. The sheet changed under
them."). Others' selections are drawn on the grid in their hue with the
service's name for them, and their faces in the line.

**The gate.** A link that asks who its guest is answers `/open` with
`401 {error: 'who', ways, owner}` and the page draws the gate in the item's
place (`gate/Gate.tsx`, a chunk of its own, loaded only then): "{owner}
shared this with certain people." and nothing of the item, not its name, its
kind or its rule's addresses. Three steps. **Ask**: Name, Email, Continue
(and the unseen `website` field); a domain rule says which addresses fit
("An address at purdue.edu."), a named rule says nothing. **Code**: six
digits, sent as the sixth is typed; under a named rule the line is "If this
address can open the link, a code is on its way." for every address, and the
page says nothing of a mail; under a domain rule it says the mail's state
from `/who/code/state`, asked every 2 s, and a mail that failed gets "The
mail with your code could not be sent." with Try again. A wrong code says
how many tries are left; a dead one (expired, locked, asked for in another
window) offers a new one after 30 s (`CODE_RESEND_MS`) or another address.
**Name**: only when the right code came with a name in use; the same code
and handle are checked again with the new name. With no way ready (`ways`
empty) the gate has no form: "We can’t send a code right now. Try again
later, or ask {owner}." There is no way round on any step. With a sign-in
on ("Sign-in"), its presses stand under Continue, or alone where no code
can go; a tab a provider sent back is at its link again before the page
reads its address, and a proof that lacked a name asks for one alone. The
code step's
field, its lines and its resend wait are shared with Meet's gate
(`src/hosted/shared/code/`); Meet's skip and its own words stayed in
`meet/gate/CodeStep.tsx`.

What the browser keeps: the **pass** in `localStorage`
(`tc-guest-pass:<link>`, `passKey` in session.ts), sent with the secret on
every `/open` and `/item`, renewals too; and the **ask** in `sessionStorage`
(`tc-guest-code:<link>`: the handle, the address, the name, when), so a
reload of the tab that asked lands on the code step and no other tab or
browser holds the handle; and, while its guest is away at a provider, the
**stash** in `sessionStorage` (`tc-guest-signin:<state>`: the link, its
secret, the fragment, when), spent when the tab comes back. A second tab at the gate opens when the first
earns the pass (the `storage` event). `403 {error: 'removed'}` wipes the
pass and says "You no longer have access to this" with "Ask {owner} if you
still need it."; a link that is over wipes it too; a pass the host no longer
takes (`401 who` again) is the gate, never an end. A full link says "This
link is full". A child part's `gone` under a pass (a removed person's dead
token on a comment or a download) asks `/open` again, since only it can say
which end this is. The offline copy of a gated link is kept by link and
person (`copyKey`, offline.ts: `tempcode-guest:<link>.<person>`), so one
person's unsent words never open under another's name on a shared computer;
`keepOnly` drops every copy but this visitor's at each open, and an end or
a removal wipes every person's. A link with no rule keeps the key and the
copies it always had.

## The owner's hosted editor

For the phone (milestones 46, 47): `work.guests.ticket` answers
`<guest origin>/w/open#t=<ticket>` (`guestOrigin(ctx)`, "The guest origin"
above). The ticket opens once,
within two minutes (`POST /w/open/redeem`); the service then makes a renewal
key it keeps in memory for that run of the service (by its route context,
so a service restarted inside one process forgets them too), the page keeps
it in the tab's session storage, and `POST /w/open/renew` hands a fresh
owner token for that item while main keeps the pass (eight hours, in memory:
a restart of main or the service ends it). A page whose renew is refused as
gone shows its end and, inside the phone's web view, posts `{kind:
'passEnded'}` to the handler `tempcodeHosted` (src/hosted/guest/phone.ts), and
the phone opens the file again on a new ticket, once in a row
(docs/agents/work-phone-files.md "The hosted editor"). The item opens on its own route (`/w/doc/<id>`, `/w/sheet/<id>`) with
the owner's token; the ticket leaves the address once used.

A pass's token edits, except on a LifeOS row others can read (LifeOS's
`shared`, a row it does not answer for taken as read) asked by a key that is
not his press (files/policy.ts `pressesFor`): that token views, as
docs/index.ts `roleOf` rules for the desktop. Such an editing pass is looked
at again at every pass over the list (`dropShared`): once its row reads as
shared it ends, its page cannot renew, and a new ticket views. The service's
redeem still answers `role: 'edit'` whatever the token says
(service/routes/item.ts `answer`); the token decides what the socket takes.

The phone (milestone 47) asks a ticket each time it shows a LifeOS document
or sheet in a thread's Item segment and loads the address in a WKWebView
with a store of its own that keeps nothing (`.nonPersistent()`), so each
open is a new pass. Share… in the item's More opens the phone's Share sheet
(below).

### Share on the phone

The phone's sheet is the desktop's one Share sheet (`ShareLinkSheet`,
ios Work/Items/GuestLinkSheet.swift; rules in the client's
Work/Guests/ShareRules.swift, held to `SHARE_REFUSALS` and `guestRolesOf` by
scripts/ios-share-fixture.test.ts): For, Who Can Open (Anyone With the
Link, These People, Anyone At, the emails or domains in one field split by
commas or lines, checked by the same rule before Create), Can, Ends (a day,
a week, thirty days, ninety); Create shows the address once with Copy and
Share, and under a rule says who may open it once they prove their address; the item's
live links under it, each with its line of facts and a menu of Who Can
Open…, People…, Replace Address…, the role and Revoke; People lists each
person's name, email and last visit, Remove asks first, Allow Again does
not (`work.guests.setAccess`, `.removePerson`, `.allowPerson` in the
generated contract, each through `PressGates`); Settings keeps People… read
only for an ended link. A key the host sends no `people` to (not `admin`)
sees the count alone. A host's refusal takes the form's place; Purdue's
line for the rule as chosen sits under the form (`ShareRules.purdueLine`),
and a Purdue item's form starts, and New Link starts again, on anyone at
purdue.edu (`GuestRule.purdue`). It takes a LifeOS document or sheet and a `.tcdoc` or
`.tcsheet` kept as a file, sent as `{at: 'file', host, path}` ("A file's
link" above; the phone's Swift reads the wire's own source union), and a
sheet's link views or edits (`ShareSource.of`). It asks the host that `served elsewhere`
names when the first one does not keep the item's links. Create, the role and
a new address go through `PressGates` first; Create also through the press
record under an attempt key.

**The attempt key** (guests/attempts.ts, as Messages' Send,
messages/attempts.ts): the host writes the key's row in the same turn as its
check, before anything is made, and keeps what it did for a day (a phone key past
the day, `phone-<ms>-…`, reads back as unknown and a repeat of it is refused, never
made anew: `attemptAge.ts`). A repeat
while the first is still making waits on the same answer, address and all; a
repeat after it answered gets `{link, again: true}` and no address, since the
address is never kept (the sheet says so and points at Replace Address); a
refusal is said again in the same words; a key cut off by a restart reads
"The host restarted while making the link…"; a key reused for another item or
person is refused. The phone keeps one key until a press is answered, so
Create after a lost answer makes no second link, and on its next link it reads
a lost press back by `work.guests.attempt`. The desktop sends no key and is
unchanged. Tests: guests/attempts.test.ts.

### A file in the hosted editor

`work.guests.ticket` also takes a canvas item, `{at: 'item', itemId}`
(`TicketSourceSchema`): a document or sheet kept as a file, shown by a
thread's item or a Files tab. (A guest's link to a file names the file
itself: "A file's link" above.) Main decides what the item opens
(`GuestRuntime.opensOf`), and refuses in words a screen shows
(`TICKET_REFUSALS`):

- the item is gone, or is not a document or a sheet;
- the file is on another host of his (`served elsewhere: <env>`, as a LifeOS
  row another host serves);
- the file is outside the caller's reach (`ctx.reaches`, a `FenceError`);
- others can open the file (`sharedOf`): it never goes to a phone;
- this host serves no page a phone can open (`servesPublic`: the box behind
  its tunnel, or a proof that names `TEMP_CODE_WORK_PUBLIC_ORIGIN`);
- it is a Word or an Excel file: the desktop's own editor saves those, so it
  says "Edit it on your computer".

A `.tcdoc` then redeems to its own room (`fileDocName(canonicalPath(path))`)
with an owner token that carries the file's path, as the desktop's editor
uses; the service's file store writes the `.tcdoc`. A `.tcsheet` redeems to a
name with no path in it (`fileSheetId`, `tc` and 40 hex digits, of the path as
the item spells it, which is how the sheets pillar names its workbook, so the
phone and the desktop are on one); the pass main
sends the service names the file (`sheetFile`), and the live socket
(`routes/sheet.ts` `filedSheet`) opens that file for this host's own owner
token of that name, while the pass stands, through the service's one sheet
host. A guest's token, LifeOS's token and a name no pass gave a file open
nothing of it. A file's pass is looked at again at every pass over the list
(`stillOpens`, every 30 s): once its item is closed (its row stays, `state:
'closed'`, and a closed item gets no ticket either), names another file, its
spelling reaches another file (a `.tcsheet`'s pass keeps the file its
spelling reached when it was made, so a linked folder pointed elsewhere ends
it), or its place is one others can open, the pass is dropped, the sheet's
socket closes within a second and the document's token is not renewed (it
runs out within ten minutes). A document socket already open is not closed
by the drop: the owner's token names no pass (work-kit lets only a guest's
token name a link), so the service cannot tell which pass it came in on.
Tests: guests/fileTicket.test.ts.

The page's own Comment action is a guest's (`commentsOnPage` in
src/hosted/guest/session.ts): the owner's pass shows none, since the page
would take his words and send none of them (`Session.comment` is a guest's).
His comments are made in TempCode: on the phone, Comment in the edit menu.

### The phone's frame

The phone opens the ticket's address with `&chrome=none` in the fragment
(`/w/open#t=<ticket>&chrome=none`; the host never sees a fragment). The page
then draws no line of its own and no format row: the app's bar is the only
heading, and the app draws the row and Find. Only the owner's page reads the
word (`frameOf` in src/hosted/guest/frame.ts); a guest's link keeps its line
whatever its address says, and a page without the word is as it always was.
Once the ticket is used the address keeps `#chrome=none` alone, so a reload
of the tab keeps the frame.

Where the app's web view listens (`window.webkit.messageHandlers.tcFrame`),
the page answers a closed set of messages, and drops anything else unread.
The app calls `window.tcFrame.receive(message)` with:

- `{kind: 'format', what: 'bold' | 'italic'}`, `{kind: 'format', what:
  'style', style}` (only a style the page offered), `{kind: 'format', what:
  'list', list: 'bullet' | 'number' | 'check'}`;
- `{kind: 'find', what: 'search', query}`, `{kind: 'find', what: 'next' |
  'previous' | 'clear'}`;
- `{kind: 'undo'}`, `{kind: 'redo'}`.

The page posts back `{kind: 'drawn', v: 1, offers: {format, find, undo}}` once,
two frames after the editor hands over its text (a sheet: after its grid is
up; a page that opens nothing: at once, so the app shows its words);
`{kind: 'state', editing, style, styles, bold, italic, list, undo, redo}` at
most once a frame and only when it changed (`editing` is the text holding the
focus: the keyboard is up); and `{kind: 'found', query, count, at}` after each
find (`at` from 1, 0 with none). Find draws its matches with the page's own
highlights (`::highlight(tc-find-hit)`, `tc-find-current` in guest.css) and
never takes the focus, so it raises no keyboard. A reader's page writes
nothing; a sheet offers Undo and Redo alone. Code: frame.ts (the set, pure),
frameDoc.ts (the document's side); tests beside them, GuestFrame.dom.test.tsx,
and the frame's cases in DocPage's and SheetPage's tests.

The page's word of its pass (`opened`, `passEnded`: "For the phone" above)
goes to a second handler, `tempcodeHosted` (phone.ts), with or without the
frame. The app hears both on one coordinator, from the ticket's origin in the
main frame alone (ios HostedItemView.swift).

## The screens

- **Share** is one sheet (`guests/ShareSheet.tsx`, its own chunk, loaded on
  the press) for every document and sheet: the header's Share
  (`ShareButton`, guests/Share.tsx, mounted from each kind's `Bar`), More's
  Share… and File → Share… (the `share` work command, through `openShare`,
  guests/sharePort.ts), and a Files row's Share… (`actsFor`'s `share`,
  FilesView). On top For, Who can open, Can, Ends; Create link shows the
  address once with Copy and New link. **Who can open**
  (`guests/WhoCanOpen.tsx`) is a select, "Anyone with the link", "These
  people", "Anyone at", with one field under a rule for the emails or the
  domains, tidied as kept when he leaves it; what is wrong with a rule is
  `accessRefusal`'s line under the field, once he leaves it or presses
  Create link; the host's own refusal ("This computer cannot mail a code
  yet.") is the form's error line. A link for anyone sends no `access`, as a
  link always was made. Under a rule the made address adds one sentence,
  "Opens for anyone at purdue.edu, once they prove their address." (`madeClause`: it names no way, since a link whose only way is a sign-in mails no code), and a
  link's facts one clause after the role, "Edit, anyone at purdue.edu, made
  Nov 20". Under it the item's live links: who, then what they can
  do, made, last opened and until when in one muted comma line, wrapped in a
  narrow sheet so the end date stays (`linkFacts`,
  guests/api.ts: the one way a link's facts are said, never a run of dots),
  and a menu: Replace address… (asked first; the new address shows once, in
  the form's place, with Copy), Who can open… (a small dialog with the same
  control; Save calls `work.guests.setAccess`, and a rule left as it was
  asks nothing), People… (below), Can view / comment / edit, Revoke… (asked
  first, `confirmRevoke` in Share.tsx; no Undo, since an old address must
  never open again: decision 21 of the files pass). Until
  `work.guests.forItem` answers the sheet is its bones: the form itself
  drawn at rest, unseen and inert (`ShareForm`, `data-share-bones`), with
  Create link off, so a form is never shown and then refused. A
  document or sheet no link can take opens on one line saying what to do
  instead (`shareTargetOf`, guests/api.ts, and the host's `SHARE_REFUSALS`):
  a Word file or a workbook says "Share this file from where it lives", never
  a Save As that offers no Docket kind;
  a mail's attachment draws no Share. A Purdue workspace's sheet starts on
  anyone at purdue.edu, and one wrapping line under the form says what the rule as chosen lets out; New link starts there again, downloads off
  (`purdueLine`, "Purdue" under "Who can open"); it does not stop him. A project has the same sheet from its page's bar
  (`ProjectShare`) and from the Sharing row of its settings sheet (the same `ProjectShare`,
  one row, never a second list of links); its sheet has no Can row.
- **People…** (`guests/PeopleDialog.tsx`) is in the menu of a link with a
  rule, after Who can open…, in the sheet and in Settings alike; a link for
  anyone has none. It is a small dialog, "People" over "Link for {name}",
  with a row for each person who proved an email: the name, then the email
  and "in it now", "last seen Mon 2:02 PM" or "not opened yet"
  (`personFacts`, `seenWords`). Remove asks first (`confirmRemovePerson`)
  and calls `work.guests.removePerson`. The removed stand under the others,
  muted, with the day they were removed and Allow again
  (`work.guests.allowPerson`, not asked), refused while the link already
  holds fifty (`ALLOW_FULL`, "This link is full. Remove someone first.").
  One press is out at a time: its button spins until the caller's list has
  read again, the others and Done wait, and the host's refusal is said on
  that row. The dialog reads nothing itself. Its rows are the `people` of
  the link row its caller holds, and the caller reads its list again after
  a press and on the `work.guests` push. A press that stood when the read
  did not says "Done, but the list did not update." (`STALE`) with Retry
  beside Done, and none of the old
  rows takes a press until a read brings new ones; the caller applies only
  its newest read. In Settings an ended link with a rule keeps People… as
  its whole menu, and its people have no buttons. A key the host sends no
  `people` to reads "2 people proved an email. This device cannot show
  who." and nothing to press (`countWords`); with none, "No one is under
  this link now." (`UNDER_NONE`), since the count leaves the removed out.
  The phone says the same words. No face is drawn yet: the row's first slot
  is left for one.
- **The held request** in the Outbox (`ShareActView.tsx`), from before
  threads made links themselves: To (the item by its glyph and title, a
  file's with its folder's name alone: "Field trip plan in Trips", never a
  disk path), For, Can, Ends; once made, Copy address, every time.
- **Shared with guests** in Settings → Files, Guests (`GuestLinksSection.tsx`, its list in a sheet): every link on
  every Work host, live first: who, then `linkFacts` with the item (a
  project's as "Spring LAN project", a file's with its folder's name): the
  role where there is a choice, made, "in it now", "opened …" or "not opened
  yet", until when, or for an ended one when it ended or was revoked.
  Replace address… (`work.guests.rekey`, asked first) shows the new address
  once in the link-made dialog with Copy; Revoke… asks first. Ended ones
  muted. A live link's menu is the sheet's: Replace address…, Who can open…
  (the same dialog, `WhoCanOpenDialog`, and the list reads again on Save),
  People… under a rule, Revoke…; an ended link with a rule has People…
  alone.

## Proofs

- `guests/projectLinks.test.ts`: a project's link end to end in process:
  the cut's allowed keys, the marks and their order, the item route and
  the two sockets, a document leaving and joining, revoke and expiry inside
  a second, the marks after a restart, an agent's write as a suggestion,
  the held request. `service/ctx.test.ts`: a restarted service is told each
  projection again. `hosted/guest/ProjectPage.dom.test.tsx`: the page draws
  no control. `guests/projectLinks.live.proof.test.ts` (opt-in,
  `P7_PROOF=1 P7_HOSTED=<out/hosted>`): the built page in headless Chromium.
- `guests/access.test.ts`: a gated link end to end in process, main's
  runtime and the real service asking it who a pass is: the plan's attack
  rows by name (the gate with no token, a wrong secret, a pass on another
  link, an ended pass, the 51st person, a role change, Remove inside a
  second, renewal only by pass, the owner's name, `who`), the principal
  cases of `claimLive`, a rule tightened and loosened, the budgets by
  person. `guests/people.test.ts`: `admit` and the store.
  `src/shared/work/guestAccess.test.ts`: the rule and the look-alike fold of
  a typed name.
- `guests/codes.test.ts`: the mailed code on its own tables with a clock and
  a mailer of the test's: the rows of "The gate, attacked" by name (one
  answer under a named rule, the caps, a code typed from another browser, a
  resend that kills the old code, the tries, the day's lock, the name kept
  with the code, no mail when none can go). `guests/access.test.ts` "the
  mailed code": the same through the real service's three routes (a code
  opens the gate for that person, a named rule answers every address alike,
  a thread's link mails nobody until its address is sent, the caller's
  limits and the honeypot). `guests/tells.test.ts`: the `guests.codes` tell.
  `hosted/guest/gate/gate.dom.test.tsx` and `api.test.ts`: the gate's steps
  and words; `hosted/guest/session.test.ts`, `offline.test.ts` and
  `GuestApp.dom.test.tsx`: the pass, the copies by person, the ends.
  `renderer/work/guests/guests.dom.test.tsx` "Share: who can open".
- `guests/signin/`: `idToken.test.ts` (each check of an id token, with
  keys made in the test), `signin.test.ts` (main's runtime and the real
  service against a provider on loopback, `fakeProvider.ts`: its token
  endpoint and its keys; the sign-in rows of "The gate, attacked" by name,
  dark until set, the picture) and `settings.test.ts` (a vault in a temp
  folder and the real account sync: the secret is never sent). No test
  reaches a real provider or account. `hosted/guest/session.test.ts` "a
  sign-in somewhere else and back", `gate/gate.dom.test.tsx` "a sign-in
  somewhere else", `GuestApp.dom.test.tsx` "a tab come back from a sign-in
  somewhere else"; `renderer/work/guests/guestSignin.dom.test.tsx`.
- `guests/gate.live.proof.test.ts` (opt-in; its header gives the command):
  a gated link end to end with nothing real mailed: main's runtime and the
  real service, LifeOS's stand-in (`bun run standin` in a LifeOS checkout,
  scripts/lib/meetProof.ts) with its scratch outbox as the mail, and the
  built page in headless Chromium. The code is read from the scratch
  outbox's last row, as Meet's proof reads its own. Not measured: how long a
  code takes to reach a real purdue.edu mailbox; no proof mails a real one.
- `guests/guests.test.ts`: the rows, the refusals, every secret case, the
  rate limit by CF-Connecting-IP, expiry, revoke within a second, the view
  and comment roles, every other route with a guest's token, a sheet link's
  token, the held request, the tickets.
- `guests/live.proof.test.ts` (opt-in, `M31_PROOF=1 M31_HOSTED=<out/hosted>`):
  the real service on its own listener, the built page in a headless
  Chromium over CDP.
- `bun run script:e2e-phone-hosted` (scripts/e2e-phone-hosted.ts; through
  the box's `heavy` queue): a file-kept `.tcdoc` and `.tcsheet` opened from
  `work.guests.ticket {source: {at: 'item'}}` in headless WebKit at 390×844
  with touch, against the iOS test server's in-process service serving a
  hosted build (`TC_TEST_HOSTED_DIR`); typing reaches `doc_read`, the file
  and `sheet_read`, a Word and an Excel file are refused in words, a used
  ticket answers 403, and report.md says what the owner's page draws of
  comments and suggestions (none: DocPage passes no `review`, SheetPage no
  `marks`, and an owner's session reads no threads). Then the service is
  restarted with the memo open (`POST /work-service/restart` on the test
  server): the page posts `passEnded` to a stand-in for the phone's handler,
  and a new ticket opens the memo again with its edit kept. `TC_WEBKIT` and
  `TC_WEBKIT_MESA` launch a copy with its libraries where the host lacks them.
- `renderer/work/guests/guests.dom.test.tsx`: Share and its dialog, the
  held view, the list, and a guest's `javascript:` link and hostile paste in
  the owner's editor (the link's `href` is emptied, the paste keeps words
  only, nothing runs, a press opens nothing).
- `bun run script:e2e-guest-live` (scripts/e2e-guest-live.ts, through `heavy`):
  an isolated instance of the built tree and a clean Chromium as the guest,
  through a TCP proxy it can cut. The default run (`F-live-guest/M1/`) is a
  `.tcdoc` by an Edit link: both type and see each other with names, faces,
  the guest types with his document closed, History under the guest's name,
  a reload, 20 s offline, the host restarted with the page open (live again
  1.1 s after the service's port answered), revoke. `--restart` (`M2/`): two
  guests and his window, three restarts while one types, every character
  kept. `--sheet` (`M3/`): a `.tcsheet`: cells and selections both ways, a row
  inserted while the other types below it in both orders, a formula across,
  20 s offline with three edits, a restart, a refused act in words, History,
  revoke.
- `guests/linkedWrites.test.ts`: with a live link an agent's own write to a
  LifeOS document, a LifeOS sheet, a `.tcdoc` and a `.tcsheet` waits as a
  suggestion and the item's bytes do not change; revoked, it writes again.
  `guests/awayHold.test.ts`: a thread's `guest_link` makes the link at once,
  Away on or off, and answers its chip with no address; `guest_link_list`
  shows chips and no address; its own call to create, setRole, rekey,
  address, revoke or setOrigin is refused. `guests/address.test.ts`: the
  sealed secret. `guests/fill.test.ts` and `messages/held.test.ts`: a chip
  at the send, a revoked one stopping it, no grant fitting. `work/mount.test.ts`
  and `shared/work/guestChip.test.ts`: the mask. `renderer/work/guests/guestChip.dom.test.tsx`:
  the chip, Copy address and Open, the Outbox's Copy address, the held mail's
  Shares line. Journey J78 walks his Unify ask end to end.
- The tunnel rule (`scripts/box/ingress.yml`, `^/(g|w|f)/`) is live: checked
  on 2026-11-24, `https://tempcode.landonhale.com/g/<id>` answers this
  service's page, and its sockets upgrade through Cloudflare. A guest link
  works from outside now.
