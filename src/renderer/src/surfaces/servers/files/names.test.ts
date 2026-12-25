import { describe, expect, it } from "vitest";
import type { ServerFile } from "@shared/contract-servers";
import { compareEntries, DEFAULT_SORT } from "@shared/work/files";
import { crumbsOf, isIn, nameFault, parentOf, plainPath, typedPath } from "./paths";
import { kindOf, LOG, mergeRows, octal, rightsWords, rowOf } from "./rows";

const file = (name: string, over: Partial<ServerFile> = {}): ServerFile => ({ name, kind: "file", leadsTo: null, target: null, size: 1, modifiedAt: 1, mode: 0o644, owner: null, group: null, ...over });

describe("paths", () => {
  it("go up to the top, on a server and on a Windows drive", () => {
    expect(["/srv/app", "/srv", "/", "C:/Users/x", "C:/Users", "C:/", "~"].map(parentOf)).toEqual(["/srv", "/", null, "C:/Users", "C:/", null, null]);
    expect(crumbsOf("/srv/app").map((c) => [c.name, c.path])).toEqual([["/", "/"], ["srv", "/srv"], ["app", "/srv/app"]]);
    expect(crumbsOf("C:/Users").map((c) => [c.name, c.path])).toEqual([["C:", "C:/"], ["Users", "C:/Users"]]);
  });
  it("are typed as in a shell", () => {
    const typed = (text: string) => typedPath(text, "/srv/app");
    expect(["logs", "../www", "/etc/", "~/x/", "  ", "/a//b/./c", "../../../.."].map(typed)).toEqual(["/srv/app/logs", "/srv/www", "/etc", "~/x", "/srv/app", "/a/b/c", "/"]);
    expect(typed("C:\\Users\\x")).toBe("C:/Users/x");
    expect(plainPath("/a\\b")).toBe("/a\\b");
  });
  it("know what lies in a folder, and what no name can be", () => {
    expect([isIn("/a/b", "/a"), isIn("/ab", "/a"), isIn("/a", "/a"), isIn("/x", "/")]).toEqual([true, false, true, true]);
    expect(["ok.txt", " ", "..", "a/b", "é".repeat(128)].map((n) => nameFault(n) === null)).toEqual([true, false, false, false, false]);
  });
});

describe("rows", () => {
  it("know a server's own files for text, and a log for one", () => {
    expect(["nginx.conf", ".env", "Dockerfile", "deploy.sh", "photo.png", "site.tar.xz", "blob"].map(kindOf)).toEqual(["text", "text", "text", "text", "picture", "archive", "other"]);
    expect(["access.log", "error.log.1", "syslog", "logs.txt"].map((n) => LOG.test(n))).toEqual([true, true, true, false]);
  });
  it("open a link to a folder as a folder, and show no size for one", () => {
    expect(rowOf(file("now", { kind: "link", leadsTo: "folder" }))).toMatchObject({ folder: true, kind: "folder", size: undefined });
    expect(rowOf(file("gone", { kind: "link" })).folder).toBe(false);
  });
  it("come a page at a time and stand in order", () => {
    const all = Array.from({ length: 900 }, (_, i) => rowOf(file(`f${(i * 7919) % 900}`, i % 9 ? {} : { kind: "folder" })));
    const merged = [0, 300, 600].reduce((shown, at) => mergeRows(shown, all.slice(at, at + 300), DEFAULT_SORT), [] as ReturnType<typeof mergeRows>);
    expect(merged).toEqual([...all].sort((a, b) => compareEntries(a, b, DEFAULT_SORT)));
  });
  it("say rights as a server does", () => {
    expect([rightsWords(0o755), rightsWords(0o640), octal(0o100644), octal(0o1777), octal(0o7)]).toEqual(["rwxr-xr-x", "rw-r-----", "644", "1777", "007"]);
  });
});
