import { realClock, type Clock } from "./supervisor";
import type { Transport } from "./transport";
import type { Route } from "./types";

/** A spare is minted again this often while the window is on screen and its socket is up (a ticket lives 30 s). */
export const SPARE_REFRESH_MS = 20_000;
/** A spare is not dialed this close to its end: the dial and the host's check must land inside its life. */
export const SPARE_MARGIN_MS = 5_000;
/** The query mark of a spare's dial: the host counts a spare it no longer knows as no failed sign-in. */
export const SPARE_PARAM = "spare";

/**
 * One key environment's spare ticket: minted over its own live socket (`remote.ticket`) while the window is on
 * screen, so the dial after a drop opens at once instead of first asking this machine's server for a ticket,
 * whose peer link or HTTPS ask to the host waits on the same link that just came back. The spare is single-use
 * on the host; it stays here until the next session takes it over (a new session mints a new one), it ages
 * past SPARE_MARGIN_MS, or the host stops answering (`clear`). A dial the host refuses looks like any closed
 * dial to the page, so the supervisor follows a failed spare with a fresh ticket on the same route.
 */
export class SpareTicket {
  private spare: { ticket: string; until: number } | null = null;
  private session: Transport | null = null;
  private visible = false;
  private timer: unknown = null;
  /** Bumps with every session, so a mint answered on an older one is dropped. */
  private generation = 0;

  constructor(private readonly clock: Clock = realClock) {}

  /** The live session changed: the old spare stays for the next drop until this one mints its own. */
  setSession(session: Transport | null): void {
    if (session === this.session) return;
    this.session = session;
    this.generation++;
    this.clearTimer();
    if (session) this.mint();
  }

  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    if (visible) this.mint();
    else this.clearTimer();
  }

  /** The route's URL with the spare, or null when there is none young enough. Does not spend it. */
  url(route: Route): string | null {
    if (route.credential !== "key" || !this.spare) return null;
    if (this.clock.now() > this.spare.until) {
      this.spare = null;
      return null;
    }
    const url = new URL(route.url);
    url.searchParams.set("ticket", this.spare.ticket);
    url.searchParams.set(SPARE_PARAM, "1");
    return url.toString();
  }

  /** The spare reached the host (a hello, or a refusal): it is spent either way. */
  spent(): void {
    this.spare = null;
  }

  stop(): void {
    this.setSession(null);
    this.spare = null;
  }

  private mint(): void {
    const session = this.session;
    if (!session || !this.visible || this.timer) return;
    const generation = this.generation;
    const askedAt = this.clock.now();
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      this.mint();
    }, SPARE_REFRESH_MS);
    session.request<{ ticket: string; expiresIn: number }>("remote.ticket", {}).then(
      (minted) => {
        if (generation !== this.generation || typeof minted?.ticket !== "string") return;
        // Count TTL from when the ask left, not when the reply arrived, so a slow reply never stores an expired spare.
        const until = askedAt + minted.expiresIn * 1000 - SPARE_MARGIN_MS;
        if (until <= this.clock.now()) return;
        this.spare = { ticket: minted.ticket, until };
      },
      // An older host, a cookie session, a slow reply or a key in farewell: never tears down the live socket.
      () => {},
    );
  }

  private clearTimer(): void {
    if (this.timer) this.clock.clearTimeout(this.timer);
    this.timer = null;
  }
}
