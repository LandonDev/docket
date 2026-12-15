// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { MailAttachment, MailMessage, MailThreadView } from "work-kit/mail";
import { useInvitations } from "./invitations";

const host = "https://lifeos.example";
const url = host + "/api/storage/a";
const body = "BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nSUMMARY:Standup\r\nDTSTART:20261215T120000Z\r\nEND:VEVENT\r\nEND:VCALENDAR";
const file = { partId: "ics", size: body.length, name: "invite.ICS", contentType: "application/octet-stream", inline: false };
const pdf = { ...file, name: "notes.pdf", partId: "2" };
const view = (part: MailAttachment, extra?: Partial<MailMessage>) => ({
  thread: { id: "thread" },
  messages: [{ id: "message", attachments: [pdf, part], ...extra }],
}) as MailThreadView;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("only requests the open message's calendar once, keeps other files and defers to a linked event", async () => {
  const actions = { requestAttachments: vi.fn() };
  const fetch = vi.fn(async () => new Response(body));
  vi.stubGlobal("fetch", fetch);
  const hook = renderHook(({ mail, open }) => useInvitations(mail, open, actions, host), {
    initialProps: { mail: view(file), open: false },
  });
  expect(actions.requestAttachments).not.toHaveBeenCalled();
  const show = (mail: MailThreadView) => hook.rerender({ mail, open: true });
  show(view(file));
  show(view(file));
  show(view({ ...file, fetch: "pending" }));
  expect(actions.requestAttachments.mock.calls).toEqual([["message", ["ics"]]]);
  expect(fetch).not.toHaveBeenCalled();
  const ready = { ...file, url };
  show(view(ready));
  await waitFor(() => expect(hook.result.current?.messages[0]?.invite?.title).toBe("Standup"));
  expect(hook.result.current?.messages[0]?.attachments).toEqual([pdf, ready]);
  expect(hook.result.current?.messages[0]?.invite?.eventId).toBeUndefined();
  expect(fetch).toHaveBeenCalledWith(url, expect.objectContaining({ credentials: "omit", redirect: "error" }));
  const linked = view(ready, { invite: { method: "request", title: "Linked", eventId: "ev", start: 1, allDay: false } });
  show(linked);
  expect(hook.result.current).toBe(linked);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("never follows a sender URL or retries failed or oversized parts", () => {
  const actions = { requestAttachments: vi.fn() };
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const hook = renderHook((mail) => useInvitations(mail, true, actions, host), { initialProps: view({ ...file, url: "https://outside.example/api/storage/x" }) });
  hook.rerender(view({ ...file, fetch: "failed" }));
  hook.rerender(view({ ...file, size: 500_000 }));
  expect(fetch).not.toHaveBeenCalled();
  expect(actions.requestAttachments).not.toHaveBeenCalled();
  expect(hook.result.current?.messages[0]?.invite).toBeUndefined();
});

it("recognizes text/calendar, stops reading on navigation and ignores late results", () => {
  const actions = { requestAttachments: vi.fn() };
  const fetch = vi.fn((_url: string, _options: RequestInit) => new Promise<Response>(() => {}));
  vi.stubGlobal("fetch", fetch);
  const mail = view({ ...file, url, name: "part", contentType: "text/calendar; method=REQUEST" });
  const hook = renderHook((open) => useInvitations(mail, open, actions, host), { initialProps: true });
  hook.rerender(false);
  expect(fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
  expect(hook.result.current).toBe(mail);
});
