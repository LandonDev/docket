import { describe, expect, it } from "vitest";
import { sampleServers } from "@shared/servers/fake";
import { jumpOf, readEntries, readEntry } from "./entries";

const at = (host: string, more: object = {}) => ({ host, user: null, port: null, name: null, jump: null, ...more });

describe("readEntry", () => {
  it.each([
    ["203.0.113.24", at("203.0.113.24")],
    ["deploy@203.0.113.24:2222 web 7", at("203.0.113.24", { user: "deploy", port: 2222, name: "web 7" })],
    ["ssh://deploy@web.example.com:2200/", at("web.example.com", { user: "deploy", port: 2200 })],
    ["[2001:db8::1]:2222", at("2001:db8::1", { port: 2222 })],
    ["root@2001:db8::1", at("2001:db8::1", { user: "root" })],
    ["203.0.113.24, 2222, web-7", at("203.0.113.24", { port: 2222, name: "web-7" })],
    ["ssh deploy@203.0.113.24", at("203.0.113.24", { user: "deploy" })],
    ["$ ssh -p 2222 -i ~/.ssh/id_ed25519 -l deploy web.example.com uptime", at("web.example.com", { user: "deploy", port: 2222 })],
    ["ssh -vp2222 -J bastion -o StrictHostKeyChecking=no root@10.0.0.4", at("10.0.0.4", { user: "root", port: 2222, jump: "bastion" })],
    ['ssh -o "Port 2200" -o User=ci -o ProxyJump=admin@198.51.100.7 10.0.0.4', at("10.0.0.4", { user: "ci", port: 2200, jump: "admin@198.51.100.7" })],
  ])("reads %s", (line, entry) => expect(readEntry(line)).toEqual(entry));

  it.each(["", "deploy:secret@203.0.113.24", "web.example.com:99999", "ssh -p", "http://example.com/x", "-oProxyCommand=x", "a b@c"])("reads no address in %j", (line) => {
    if (line === "a b@c") return expect(readEntry(line)).toEqual(at("a", { name: "b@c" }));
    expect(readEntry(line)).toBeNull();
  });
});

it("reads a list, a remark and a repeat aside, and says the first line it cannot", () => {
  const read = readEntries("# web\nweb-1.example.com\n\ndeploy@web-2.example.com\nWEB-1.example.com:22\nnot an://address\n:::x");
  expect(read.entries.map((e) => e.host)).toEqual(["web-1.example.com", "web-2.example.com", "not"]);
  expect(read.bad).toBe(":::x");
});

it("finds the server a jump names, by name or by address", () => {
  const [one] = sampleServers().servers!;
  expect(jumpOf([one!], one!.name.toUpperCase())).toBe(one);
  expect(jumpOf([one!], `${one!.user}@${one!.host}${one!.port === 22 ? "" : `:${one!.port}`}`)).toBe(one);
  expect(jumpOf([one!], "other")).toBeNull();
});
