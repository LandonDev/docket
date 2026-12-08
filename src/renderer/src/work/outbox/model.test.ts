import { describe, expect, it } from "vitest";
import { applyEdits, awayLine, awaySections, byWorkspace, cardOfferLine, dayOf, decidedWords, grantFor, grantLine, htmlWords, offerLine, parseAddresses, pastOf, payloadView } from "./model";

const MAIL = {
  id: "o1",
  status: "draft",
  message: {
    kind: "mail",
    accountId: "acc-purdue",
    from: { name: "Landon", address: "landon@purdue.edu" },
    to: [{ name: "Dana Lee", address: "dlee@purdue.edu" }],
    cc: [],
    bcc: [],
    subject: "Nationals budget, first draft",
    html: "<p>old</p>",
    text: "Dana,\n\nThe first draft is in the shared sheet.\n\nLandon",
  },
};
const CALL = { addonId: "a1", addon: "Slack", tool: "post_message", words: "Post message", arguments: { channel: "staff", text: "Spring LAN is set" }, specDigest: "d1" };

describe("payloadView", () => {
  it("draws a LifeOS mail as its fields and its body, leaving the host's bookkeeping out", () => {
    const { fields, body } = payloadView(MAIL);
    expect(fields.map((f) => [f.label, f.value])).toEqual([
      ["From", "Landon <landon@purdue.edu>"],
      ["To", "Dana Lee <dlee@purdue.edu>"],
      ["Subject", "Nationals budget, first draft"],
    ]);
    // The html is what goes, so the body reads from it; an edit still goes to the text and rebuilds the html.
    expect(body).toEqual({ path: ["message", "text"], text: "old" });
  });

  it("reads an Outlook reply as From, To, Subject and Also goes, with no message id, and offers none of what the host keeps", () => {
    const reply = { host: "env_mac", account: "landon@purdue.edu", to: ["events@purdue.edu"], cc: [], bcc: [], subject: "Re: Ballroom for April 10", replyTo: "AAMkAGI2NGVh", outlookAdds: "The mail from events@purdue.edu, under this one", html: "<p>Yes, booked.</p>" };
    const { fields } = payloadView(reply);
    expect(fields.map((f) => f.label)).toEqual(["From", "To", "Subject", "Also goes"]);
    expect(JSON.stringify(fields)).not.toContain("AAMk");
    // Account, the subject of a reply and what Outlook adds are the host's to keep: nothing here is editable.
    expect(fields.filter((f) => f.edit !== null)).toEqual([]);
    // A new Outlook mail offers its subject alone.
    const fresh = { ...reply, replyTo: undefined, subject: "Ballroom for April 10" };
    expect(payloadView(fresh).fields.filter((f) => f.edit !== null).map((f) => f.label)).toEqual(["Subject"]);
    expect(payloadView({ ...reply, replyTo: undefined, forward: "AAMkF" }).fields.find((f) => f.label === "Subject")!.edit).toBeNull();
  });

  it("shows an html-only mail's words, links and images, and does not offer them for editing", () => {
    const office = { host: "env_mac", to: ["dlee@purdue.edu"], cc: [], bcc: [], subject: "Budget", html: '<p>See <a href="https://evil.example/x">the sheet</a></p><img src="https://t.example/p.gif">' };
    const { fields, body } = payloadView(office);
    // The holding host's id is bookkeeping: never a field he approves.
    expect(fields.map((f) => f.label)).toEqual(["To", "Subject"]);
    expect(body).toEqual({ path: ["html"], text: "See the sheet (https://evil.example/x)\n\n[image: https://t.example/p.gif]", readOnly: true });
    expect(applyEdits(office, new Map([["html", "changed"]])).payload).toEqual(office);
  });

  it("labels a url URL", () => {
    expect(payloadView({ url: "https://example.com" }).fields.map((f) => f.label)).toEqual(["URL"]);
  });

  it("shows every key of an add-on call's arguments, the ones the host keeps for itself included", () => {
    const { fields } = payloadView({ ...CALL, arguments: { id: "C024BE91L", html: "<b>hi</b>", status: "public", text: "hello" } });
    expect(fields.map((f) => [f.label, f.value])).toEqual([
      ["Id", "C024BE91L"],
      ["Html", "<b>hi</b>"],
      ["Status", "public"],
      ["Text", "hello"],
    ]);
    const nested = payloadView({ ...CALL, arguments: { options: { name: "standard", publish: true }, to: { address: "a@b.c", bcc: "x@y.z" }, note: null, tags: [] } });
    expect(nested.fields.map((f) => [f.label, f.value])).toEqual([
      ["Options", '{"name":"standard","publish":true}'],
      ["To", '{"address":"a@b.c","bcc":"x@y.z"}'],
      ["Note", "null"],
      ["Tags", "[]"],
    ]);
    expect(payloadView({ ...CALL, arguments: { destination: "", text: "hi" } }).fields.map((f) => [f.label, f.value])).toEqual([
      ["Destination", '""'],
      ["Text", "hi"],
    ]);
    const blank = payloadView({ ...CALL, arguments: { body: "\n", text: " ".repeat(81) } });
    expect(blank.body).toBeNull();
    expect(blank.fields.map((f) => [f.label, f.value])).toEqual([
      ["Body", '"\\n"'],
      ["Text", JSON.stringify(" ".repeat(81))],
    ]);
  });
});

describe("htmlWords", () => {
  it("keeps every link's target and image's source, and drops what does not show", () => {
    expect(htmlWords('<style>p{}</style><p>Hi&nbsp;Dana,</p><p>Go <a href="https://a.example">here</a> or <a href="mailto:x@y.z">x@y.z</a>.<br>Thanks</p><script>x()</script>')).toBe(
      "Hi Dana,\n\nGo here (https://a.example) or x@y.z.\nThanks",
    );
    expect(htmlWords('<a href="https://x.example"><img src="https://t.example/p.gif"></a>')).toBe("[image: https://t.example/p.gif] (https://x.example)");
    expect(htmlWords('<table background="https://e.test/private.png"><tr><td style="background-image: url(\'https://e.test/b.png\')">Hi</td></tr></table>')).toBe(
      "Hi\n[background image: https://e.test/private.png]\n[background image: https://e.test/b.png]",
    );
    expect(htmlWords('<p style="background-image:u&#114;l(https://e.test/p)">Hi</p>')).toBe("Hi\n[background image: https://e.test/p]");
    expect(htmlWords('<p style="background-image:u\\72l(https://e.test/q)">Hi</p>')).toBe("Hi\n[background image: https://e.test/q]");
    expect(htmlWords('<p style="background:url&lpar;https://e.test/r&rpar;">Hi</p>')).toBe("Hi\n[background image: https://e.test/r]");
    expect(htmlWords('<p style="background:u&#114l(https://e.test/s)">Hi</p>')).toBe("Hi\n[background image: https://e.test/s]");
    // attributes set off by a slash or a quote, not a space
    expect(htmlWords('<a/href="https://hidden.test/secret">Report</a>')).toBe("Report (https://hidden.test/secret)");
    expect(htmlWords('<img alt="hello"src="https://hidden.test/pixel">')).toBe("[image hello: https://hidden.test/pixel]");
    // a link never closed still names where it goes
    expect(htmlWords('<p>See <a href="https://outside.example/secret">the report</p>')).toBe("See [link: https://outside.example/secret] the report");
    expect(htmlWords('<a href="https://good.example">OK<a href="https://other.example">Pay here</a>')).toBe("[link: https://good.example] OKPay here (https://other.example)");
    expect(htmlWords("<head><title>Quote</title><p>I accept the revised price of $9000</p></head><p>Thanks.</p>")).toBe("I accept the revised price of $9000\n\nThanks.");
    // a tag whose name only starts like one of them is no such tag: its words show (the hold review's sixteenth pass)
    expect(htmlWords("<head><title-note>Extra words</title-note><title>Subject</title></head><p>Approved</p>")).toBe("Extra wordsApproved");
    expect(htmlWords("<p>Hi</p><style-x>Shown</style-x><script type=x>gone</script>")).toBe("Hi\n\nShown");
    // a tag is read whole wherever its quotes put a ">"
    expect(htmlWords(`<a title="><span" href="https://actual.test/private">Open</a>`)).toBe("Open (https://actual.test/private)");
    expect(htmlWords(`<img alt="a>b" src="https://actual.test/p.png">`)).toBe("[image a>b: https://actual.test/p.png]");
    // a quoted value that holds text like an attribute is never read as one
    expect(htmlWords(`<a title=" href='https://shown.example'" href="https://actual.example">Review</a>`)).toBe("Review (https://actual.example)");
    expect(htmlWords(`<img alt=" src='https://shown.example/a.png'" src="https://actual.example/b.png">`)).toBe("[image src='https://shown.example/a.png': https://actual.example/b.png]");
    expect(htmlWords('<ul><li>one</li><li>two &amp; three</li></ul><img alt="logo" src=\'/l.png\'>')).toBe("- one\n- two & three\n\n[image logo: /l.png]");
  });

  it("opens an add-on call's arguments, not its wrapper", () => {
    const { fields, body } = payloadView(CALL);
    expect(fields.map((f) => [f.label, f.value, f.path.join(".")])).toEqual([
      ["In", "staff", "arguments.channel"],
      ["Text", "Spring LAN is set", "arguments.text"],
    ]);
    expect(body).toBeNull();
  });
});

describe("applyEdits", () => {
  it("writes the edited text and a fresh html beside it, so what goes is what he read", () => {
    const { payload, error } = applyEdits(MAIL, new Map([["message.text", "Dana,\n\nNew draft <today>."], ["message.to", "Dana Lee <dlee@purdue.edu>, sam@purdue.edu"]]));
    expect(error).toBeNull();
    const m = (payload as typeof MAIL).message;
    expect(m.text).toBe("Dana,\n\nNew draft <today>.");
    expect(m.html).toBe("<p>Dana,</p><p>New draft &lt;today&gt;.</p>");
    expect(m.to).toEqual([{ name: "Dana Lee", address: "dlee@purdue.edu" }, { address: "sam@purdue.edu" }]);
    expect(m.accountId).toBe("acc-purdue");
  });

  it("refuses a recipient that is not an address, and changes nothing", () => {
    expect(applyEdits(MAIL, new Map([["message.to", "Dana Lee"]]))).toEqual({ payload: MAIL, error: "To: one of these is not an address" });
    expect(parseAddresses("a@b.c; \"Sam\" <s@b.c>")).toEqual([{ address: "a@b.c" }, { name: "Sam", address: "s@b.c" }]);
  });
});

describe("grantFor", () => {
  it("fixes a mail's account and every recipient, and names them", () => {
    expect(grantFor({ kind: "mail.send", payload: MAIL })).toEqual({ matcher: { accountId: "acc-purdue", recipients: ["dlee@purdue.edu"] }, label: "Mail to Dana Lee" });
  });
  it("fixes an add-on call's server and tool", () => {
    expect(grantFor({ kind: "addon.call", payload: CALL })).toEqual({ matcher: { addonId: "a1", tool: "post_message" }, label: "Post message with Slack" });
  });
  it("offers none for a computer act, or a kind whose pillar has not said how", () => {
    expect(grantFor({ kind: "computer.act", payload: { tool: "click" } })).toBeNull();
    expect(grantFor({ kind: "teams.post", payload: { to: "x" } })).toBeNull();
  });
});

describe("the lists", () => {
  it("groups held items by workspace and host, Work Chats as one", () => {
    const at = (environmentId: string, workspaceId: string | null) => ({ environmentId, workspaceId, sector: workspaceId ? "purdue" : null });
    const groups = byWorkspace([at("box", "ws1"), at("box", "~work"), at("mac", "ws1"), at("box", "ws1"), at("box", null)]);
    expect(groups.map((g) => [g.key, g.items.length])).toEqual([
      ["box:ws1", 2],
      ["box:~work", 2],
      ["mac:ws1", 1],
    ]);
  });
  it("says who sent it, and when", () => {
    expect(decidedWords({ decidedBy: "owner", verb: "Send" })).toBe("Sent by you");
    expect(decidedWords({ decidedBy: "owner:remote", verb: "Post" })).toBe("Posted from another device");
    expect(decidedWords({ decidedBy: "grant:g1", verb: "Send" }, "Mail to Dana Lee")).toBe("Sent by the grant Mail to Dana Lee");
    expect(pastOf("Make link")).toBe("Made link");
    expect(pastOf("Reply")).toBe("Replied");
    expect(pastOf("Pay")).toBe("Paid");
    expect(pastOf("Answer maybe")).toBe("Answered maybe");
    expect(pastOf("Move or rename files")).toBe("Moved or renamed files");
    expect(pastOf("Send invite")).toBe("Sent invite");
    expect(pastOf("Upload")).toBe("Uploaded");
    // a computer act's word the table does not know reads as the press it was (the council, round 9)
    for (const [verb, past] of [["Reset", "Pressed Reset"], ["Read", "Pressed Read"], ["Bid", "Pressed Bid"], ["Send", "Sent"], ["Submit order", "Submitted order"]]) expect(pastOf(verb!, "computer.act")).toBe(past);
    expect(decidedWords({ verb: "Reset", kind: "computer.act", decidedBy: "owner" })).toBe("Pressed Reset by you");
    // a computer act's verb is its control's own word (milestone 50's council, round 8)
    for (const [verb, past] of [["Drop class", "Dropped class"], ["Transfer", "Transferred"], ["Ship order", "Shipped order"], ["Commit", "Committed"], ["Sell", "Sold"], ["Leave meeting", "Left meeting"], ["Withdraw", "Withdrew"], ["Stop", "Stopped"], ["Open", "Opened"], ["Visit", "Visited"], ["Fix", "Fixed"], ["Show", "Showed"], ["Sign", "Signed"], ["Join", "Joined"]]) expect(pastOf(verb!)).toBe(past);
    const now = new Date(2026, 10, 19, 12).getTime();
    expect(grantLine("mail.send", now - 60_000, now)).toBe("Made today from a held mail");
    // His words, never the code's (council R1-A23): a calendar change, and an item for a kind with no word of its own.
    expect(grantLine("calendar.op", now - 60_000, now)).toBe("Made today from a held calendar change");
    expect(grantLine("file.act", now - 60_000, now)).toBe("Made today from a held item");
    expect(grantLine("computer.act", now - 60_000, now)).toBe("Made today from a held step");
    // a grant he earned on a computer act says he pressed, never that he sent as written
    expect(cardOfferLine({ kind: "computer.act", count: 3, routineId: null })).toBe("You pressed the last 3 like this.");
    expect(offerLine({ kind: "computer.act", count: 3, routineId: null, label: "Remove in Discord" })).toBe("Remove in Discord: you pressed the last 3.");
    expect(cardOfferLine({ kind: "mail.send", count: 5, routineId: null })).toBe("You sent the last 5 like this.");
    expect([dayOf(now - 3_600_000, now), dayOf(now - 86_400_000, now), dayOf(now - 3 * 86_400_000, now)]).toEqual(["Today", "Yesterday", "Earlier"]);
  });
});

describe("the return from Away", () => {
  it("lists held, failed, decided and written, in that order, leaving out what is empty", () => {
    expect(awaySections({ held: 2, failed: 1, decided: 3, written: 4 })).toEqual(["held", "failed", "decided", "written"]);
    expect(awaySections({ held: 0, failed: 0, decided: 1, written: 2 })).toEqual(["decided", "written"]);
  });
  it("says it in one toast line, or nothing when nothing happened", () => {
    expect(awayLine({ held: 7, failed: 0, decided: 4, written: 3 })).toBe("Held 7, decided 4 without you");
    expect(awayLine({ held: 31, failed: 2, decided: 6, written: 0 })).toBe("Held 31, decided 6 without you, 2 failed");
    expect(awayLine({ held: 0, failed: 0, decided: 0, written: 2 })).toBe("Wrote on 2 files while you were away");
    expect(awayLine({ held: 0, failed: 0, decided: 0, written: 0 })).toBeNull();
  });
});

describe("an act in a command line", () => {
  it("offers no grant, whatever its kind", () => {
    const read = { step: 0, why: "console", label: "Run", on: 'text "dir" in Terminal', grantable: false };
    expect(grantFor({ kind: "addon.call", payload: { addonId: "a1", tool: "run", read } })).toBeNull();
    expect(grantFor({ kind: "addon.call", payload: { addonId: "a1", tool: "run" } })).not.toBeNull();
  });
});

describe("an earned grant's line", () => {
  it("names the grant and why it is offered, and a routine's as that routine's", () => {
    expect(offerLine({ label: "Mail to Dana Lee", count: 5, routineId: null })).toBe("Mail to Dana Lee: you sent the last 5 as written.");
    expect(offerLine({ label: "Accept invitations on landon@purdue.edu", count: 5, routineId: "r1" })).toBe("Accept invitations on landon@purdue.edu from this routine: you sent the last 5 as written.");
  });
});
