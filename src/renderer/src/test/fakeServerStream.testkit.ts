import type { ServerActor, ServersMethod } from "@shared/contract-servers";
import type { FakeServers } from "@shared/servers/fake";
import type { ServerStream } from "@shared/servers/service";
import { decodeFrame, encodeFrame, type StreamFrame } from "@shared/servers/wire";
import type { StreamSocket, TerminalLink } from "../lib/serverStream";

/** A window's link and sockets onto the fake Servers service, for tests of the terminal and of what draws it. */
export const owner: ServerActor = { who: "owner", via: "window" };

/** A socket onto the fake service, which `drop` cuts and `deaf` leaves open with nothing coming. */
export class FakeSocket implements StreamSocket {
  static all: FakeSocket[] = [];
  binaryType = "";
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  sent: StreamFrame[] = [];
  got: StreamFrame[] = [];
  deaf = false;
  private to: ServerStream | null = null;
  constructor(fake: FakeServers, url: string) {
    FakeSocket.all.push(this);
    const { pathname, searchParams } = new URL(url);
    void Promise.resolve().then(() => {
      if (this.readyState !== 0) return;
      this.to = fake.join(pathname.split("/").at(-1)!, searchParams.get("ticket")!);
      if (!this.to) return this.drop(1008);
      this.readyState = 1;
      this.onopen?.();
      this.to.onFrame((f) => {
        this.got.push(f);
        const bytes = encodeFrame(f);
        if (!this.deaf) this.onmessage?.({ data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) } as MessageEvent);
      });
      this.to.onClose(() => this.drop(1000));
    });
  }
  send(data: Uint8Array): void {
    const f = decodeFrame(data)!;
    this.sent.push(f);
    if (!this.deaf) this.to?.send(f);
  }
  close(): void {
    this.readyState = 3;
    // a half-dead one does not reach the service
    if (!this.deaf) this.to?.close();
  }
  drop(code = 1006): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.to?.close();
    this.onclose?.({ code } as CloseEvent);
  }
}

/** The JSON link: every call is his window's. `up` false is a computer that cannot be reached. */
export class FakeLink implements TerminalLink {
  up = true;
  private opened: (() => void)[] = [];
  constructor(private readonly fake: () => FakeServers) {}
  get transport(): { url: string } | null {
    return this.up ? { url: "wss://home.example/ws?x=1" } : null;
  }
  async request<T>(method: string, params?: unknown): Promise<T> {
    if (!this.up) throw new Error("closed");
    const a = await this.fake().call({ method: method as ServersMethod, params: params as never, by: owner });
    return ("done" in a ? a.done : null) as T;
  }
  onOpen(fn: () => void): () => void {
    this.opened.push(fn);
    return () => void (this.opened = this.opened.filter((x) => x !== fn));
  }
  /** The link is back. */
  open(): void {
    this.up = true;
    for (const fn of [...this.opened]) fn();
  }
}
