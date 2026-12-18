/**
 * The copy an Edit link's page keeps on the guest's own device (docs/agents/work-guests.md "The copy on a guest's
 * device"): the document as this browser last held it, so words typed while the line is down outlive a closed tab
 * and are sent when the page next opens. Kept by the link, never for a View or Comment link, and wiped when the
 * link ends, when the host refuses what the copy holds, and when an update too large to send is stuck in it.
 */

/**
 * Whose copy it is: the link's alone (`L1`) for a link with no rule, as it always was, so the copies kept before
 * still open; the link and the person (`L1.p7`) under a link that asks who its guest is. `me` is the principal the
 * host answered (`guest:<link>` or `guest:<link>.<person>`). A link's id holds no dot, so no key is the start of another's.
 */
export function copyKey(linkId: string, me?: string): string {
  const rest = me?.startsWith(`guest:${linkId}.`) ? me.slice(`guest:${linkId}.`.length) : "";
  return rest ? `${linkId}.${rest}` : linkId;
}

/** The prefix the editor's copy is kept under; the editor adds the document's name. `key`: the link's id, or `copyKey` of the link and the person. */
export const offlinePrefix = (key: string): string => `tempcode-guest:${key}`;

const drop = (idb: IDBFactory, names: Iterable<string>): Promise<void[]> =>
  Promise.all(
    [...names].map(
      (name) =>
        new Promise<void>((resolve) => {
          const req = idb.deleteDatabase(name);
          req.onsuccess = req.onerror = req.onblocked = () => resolve();
        }),
    ),
  );

/** Every copy this browser lists for a link, whoever's: the link's plain ones (`…:L1:`) and each person's (`…:L1.p7:`). */
async function listed(idb: IDBFactory, linkId: string): Promise<string[]> {
  const plain = `${offlinePrefix(linkId)}:`;
  const persons = `${offlinePrefix(linkId)}.`;
  try {
    return ((await idb.databases?.()) ?? []).map((db) => db.name ?? "").filter((name) => name.startsWith(plain) || name.startsWith(persons));
  } catch {
    // A browser that lists none: the named ones are deleted.
    return [];
  }
}

/** Deletes every copy kept for a link, every person's: the document named, a sheet's unsent edits, and any other this browser lists under the link. `me`: whose page this is, so its copies go in a browser that lists none. */
export async function wipeOffline(linkId: string, doc?: string, idb: IDBFactory | undefined = typeof indexedDB === "undefined" ? undefined : indexedDB, me?: string): Promise<void> {
  if (!idb) return;
  // A sheet's unsent edits are kept under one name a key (sheetQueue.ts `queueName`).
  const names = new Set<string>(await listed(idb, linkId));
  for (const key of new Set([linkId, copyKey(linkId, me)])) {
    names.add(`${offlinePrefix(key)}:sheet`);
    if (doc) names.add(`${offlinePrefix(key)}:${doc}`);
  }
  await drop(idb, names);
}

/**
 * Keeps this visitor's copies and drops every other kept for the link: another person's, and the link's plain ones
 * once a rule was set (or a person's once it was lifted). Dropped, never merged: what was written under another
 * name is not this visitor's to send, and the editor starts a fresh client under the new key.
 */
export async function keepOnly(linkId: string, me: string, doc?: string, idb: IDBFactory | undefined = typeof indexedDB === "undefined" ? undefined : indexedDB): Promise<void> {
  if (!idb) return;
  const mine = `${offlinePrefix(copyKey(linkId, me))}:`;
  const names = new Set<string>(await listed(idb, linkId));
  // The link's plain copies by name too, for a browser that lists none.
  names.add(`${offlinePrefix(linkId)}:sheet`);
  if (doc) names.add(`${offlinePrefix(linkId)}:${doc}`);
  await drop(
    idb,
    [...names].filter((name) => !name.startsWith(mine)),
  );
}
