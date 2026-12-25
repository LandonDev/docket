const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The settled verbs a refused call takes back to their plain form: "Created" → "Create". */
const PLAIN: Record<string, string> = {
  ran: "run",
  read: "read",
  created: "create",
  edited: "edit",
  deleted: "delete",
  moved: "move",
  searched: "search",
  listed: "list",
  fetched: "fetch",
  updated: "update",
  asked: "ask",
  used: "use",
  opened: "open",
  closed: "close",
  typed: "type",
  stopped: "stop",
  copied: "copy",
  added: "add",
  made: "make",
  installed: "install",
  wrote: "write",
  changed: "change",
  linked: "link",
  unlinked: "unlink",
  grouped: "group",
  renamed: "rename",
  replaced: "replace",
  set: "set",
};

/** The phrase's first word in its plain form, its capital kept. */
export function plainForm(verb: string): string {
  const [first, ...rest] = verb.split(" ");
  const plain = PLAIN[first.toLowerCase()];
  if (!plain) return verb;
  const head = first.charAt(0) === first.charAt(0).toUpperCase() ? cap(plain) : plain;
  return [head, ...rest].join(" ");
}
