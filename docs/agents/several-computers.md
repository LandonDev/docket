# Several computers

One owner, several Macs, a PC and the box: what each computer is and how the
others name it. Each lane of plan-t4GVIlDpPqu2 adds its section here.

## Which Mac `mac` names

`mac` means a Mac, never a PC. It is the thread's own Mac when it has one (its
Mac bridge peer, an ancestor's counts), else the default Mac among the Macs
online: the first of his order that is online, else the giver's Mac (the Mac
registered under the giver's key, devices/giver.ts), else the Mac whose id
sorts first. The order stays empty until he can set one (lane A4b), so today
the default is the giver's Mac, or the first by id while it sleeps. No Mac
online is a refusal; there is no "several Macs" refusal any more.

- The rule is pure: `defaultMac` and `registeredAsMac` in
  src/shared/hostOrder.ts. A host is a Mac by the `build.platform` it
  registered with; one that never said counts as a Mac, since only Macs
  registered before builds were sent and every PC build says `win32`.
- On a host, `macChoice` (src/main/server/remote/macChoice.ts) reads the
  registered hosts' builds and the giver's key and gives one `MacChoice`
  (`isMac`, `pick`) to every caller, built once in server/index.ts:
  - a thread start or spawn with `environmentId: "mac"`
    (crossHostAgents.ts `resolveHost`; `hostsOnline` gives the alias `mac` to
    that one host, and a PC is reached by its id);
  - a publish from the box (remote/peerPublish.ts `resolveMac`);
  - an add-on sign-in from the box (addons/signInPeer.ts `macFor`).
  A bridged peer that is a PC is passed over for `mac`, and the default Mac
  runs it.
- A linked project's "New threads start on: Mac" (`startOnHostOf`,
  src/shared/projectLinks.ts) takes the window's own Mac when it holds a copy,
  else the default Mac among the copies; the renderer knows no giver, so there
  it is the first by id until the order exists.
- Nothing named (`environmentId` left out) is unchanged: the bridge peer,
  else the only reachable host, else a refusal that lists them.
