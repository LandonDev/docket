import { describe, expect, it } from "vitest";
import {
  appendPreparingHandoff,
  buildDeterministicHandoff,
  buildHandoffComposerCard,
  completeHandoff,
  consumeHandoff,
  handoffTurnCard,
  pendingHandoff,
  planComposerSwitch,
  sessionChildHarnesses,
  sessionThroughTurn,
  wrapHandoffPrompt,
} from "./handoff";
import { newSession, type Block, type Session } from "./session";

function sessionWith(
  blocks: Block[],
  extra?: Partial<Session>,
): Session {
  return {
    ...newSession("local", "cursor", "/tmp/project"),
    blocks,
    ...extra,
  };
}

describe("planComposerSwitch", () => {
  it("only updates the composer on an empty session", () => {
    expect(planComposerSwitch(newSession("local", "cursor", "/tmp"), "claude")).toEqual({
      kind: "empty",
      forget: "cursor",
    });
  });

  it("arms a handoff for later instead of running it on picker change", () => {
    const session = sessionWith(
      [{ id: "u1", role: "user", text: "hey" }],
      { providerSessionId: "acp-1" },
    );
    expect(planComposerSwitch(session, "fx")).toEqual({
      kind: "arm",
      pending: {
        from: "cursor",
        fromModel: session.model,
        fromSettings: session.modelSettings,
        fromProviderSessionId: "acp-1",
      },
    });
  });

  it("keeps the original provider when retargeting before send", () => {
    const session = sessionWith([{ id: "u1", role: "user", text: "hey" }], {
      harness: "fx",
      pendingSwitch: {
        from: "cursor",
        fromModel: "cursor:composer-2",
        fromSettings: {},
        fromProviderSessionId: "acp-1",
      },
    });
    const plan = planComposerSwitch(session, "claude");
    expect(plan).toMatchObject({
      kind: "arm",
      pending: { from: "cursor", fromProviderSessionId: "acp-1" },
    });
  });

  it("reverts to the original provider if the user switches back", () => {
    const session = sessionWith([{ id: "u1", role: "user", text: "hey" }], {
      harness: "fx",
      pendingSwitch: {
        from: "cursor",
        fromModel: "cursor:composer-2",
        fromSettings: {},
        fromProviderSessionId: "acp-1",
      },
    });
    expect(planComposerSwitch(session, "cursor")).toEqual({
      kind: "revert",
      restoreProviderSessionId: "acp-1",
    });
  });
});

describe("deterministic handoff", () => {
  it("recaps the chat and files edited, without a Goal heading", () => {
    const brief = buildDeterministicHandoff(
      sessionWith(
        [
          { id: "u1", role: "user", text: "hey whats up" },
          { id: "a1", role: "assistant", text: "Hey — ready to help." },
          {
            id: "t-read",
            role: "tool",
            text: "Read CHANGELOG.md",
            tool: {
              title: "Read CHANGELOG.md",
              kind: "read",
              preview: { kind: "read", path: "/tmp/project/CHANGELOG.md" },
            },
          },
          {
            id: "t-edit",
            role: "tool",
            text: "Edited src/index.css",
            tool: {
              title: "Edited src/index.css",
              kind: "edit",
              preview: { kind: "write", path: "/tmp/project/src/index.css" },
            },
          },
          { id: "u2", role: "user", text: "add dark mode" },
        ],
        { cwd: "/tmp/project" },
      ),
      "add dark mode",
    );
    expect(brief).not.toMatch(/##\s*Goal/i);
    expect(brief).not.toContain("add dark mode");
    expect(brief).toContain("hey whats up");
    expect(brief).toContain("src/index.css");
    expect(brief).not.toContain("CHANGELOG.md");
  });

  it("keeps a short recent recap instead of the whole transcript", () => {
    const brief = buildDeterministicHandoff(
      sessionWith([
        { id: "u1", role: "user", text: "first" },
        { id: "a1", role: "assistant", text: "long ".repeat(400) },
        { id: "u2", role: "user", text: "second" },
        { id: "a2", role: "assistant", text: "ok" },
        { id: "u3", role: "user", text: "third" },
        {
          id: "a3",
          role: "assistant",
          text: "Ready to dig into agent-os whenever you are. ".repeat(20),
        },
        { id: "u4", role: "user", text: "fourth" },
      ]),
      "fourth",
    );
    expect(brief).not.toMatch(/##\s*Goal/i);
    expect(brief).not.toContain("fourth");
    expect(brief).toContain("third");
    expect(brief).toContain("earlier messages omitted");
    expect(brief).not.toContain("first");
    expect(brief.length).toBeLessThan(2_100);
  });

});

describe("handoff block lifecycle", () => {
  it("keeps the inject pending until the incoming harness accepts a turn", () => {
    let session = appendPreparingHandoff(
      sessionWith([{ id: "u1", role: "user", text: "go" }]),
      "cursor",
      "claude",
    );
    session = completeHandoff(session, "Left: tests");
    expect(pendingHandoff(session)?.text).toContain("Left: tests");
    session = consumeHandoff(session);
    expect(pendingHandoff(session)).toBeNull();
  });

  it("tracks the outgoing child while a switch is armed or preparing", () => {
    const armed = sessionWith([{ id: "u1", role: "user", text: "go" }], {
      harness: "claude",
      pendingSwitch: {
        from: "cursor",
        fromModel: "cursor:composer-2",
        fromSettings: {},
      },
    });
    expect(sessionChildHarnesses(armed).sort()).toEqual(["claude", "cursor"]);

    const preparing = {
      ...appendPreparingHandoff(
        sessionWith([{ id: "u1", role: "user", text: "go" }]),
        "cursor",
        "claude",
      ),
      harness: "claude" as const,
    };
    expect(sessionChildHarnesses(preparing).sort()).toEqual([
      "claude",
      "cursor",
    ]);
  });
});

describe("sessionThroughTurn", () => {
  it("keeps blocks through the chosen turn and drops later ones", () => {
    const first: Block[] = [
      { id: "u1", role: "user", text: "go" },
      { id: "a1", role: "assistant", text: "working" },
    ];
    const later: Block[] = [{ id: "u2", role: "user", text: "keep going" }];
    const session = sessionWith([...first, ...later]);
    expect(sessionThroughTurn(session, first).blocks).toEqual(first);
  });

  it("returns the session when the turn is not in the transcript", () => {
    const session = sessionWith([{ id: "u1", role: "user", text: "go" }]);
    expect(
      sessionThroughTurn(session, [{ id: "missing", role: "user", text: "go" }])
        .blocks,
    ).toEqual(session.blocks);
  });
});

describe("handoff composer card", () => {
  it("keeps the recap and a short request for the chip", () => {
    expect(
      buildHandoffComposerCard({
        from: "claude",
        to: "codex",
        brief: "Session so far: footer",
        userRequest: "  fix the footer\nplease  ",
        files: ["a.ts", "b.ts"],
      }),
    ).toEqual({
      from: "claude",
      to: "codex",
      brief: "Session so far: footer",
      request: "fix the footer please",
      files: 2,
    });
  });

  it("drops empty request and file fields on the transcript card", () => {
    expect(
      handoffTurnCard(
        buildHandoffComposerCard({
          from: "cursor",
          to: "pi",
          brief: "hello",
          userRequest: "   ",
          files: [],
        }),
      ),
    ).toEqual({ from: "cursor", to: "pi", kind: "handoff" });
  });
});

describe("wrapHandoffPrompt", () => {
  it("leads with the user request and says this is not a new session", () => {
    const prompt = wrapHandoffPrompt(
      "Session so far: hello",
      "cursor",
      "do the sidebar",
    );
    expect(prompt).toContain("not a new session");
    expect(prompt).toContain("do the sidebar");
    expect(prompt).toContain("Cursor");
    expect(prompt.indexOf("do the sidebar")).toBeLessThan(
      prompt.indexOf("Session so far"),
    );
  });

  it("does not forward a Goal heading in the recap", () => {
    const prompt = wrapHandoffPrompt(
      "## Goal\nhey whats happening\n\n## Session so far\nUser: hey",
      "cursor",
      "hey whats happening",
    );
    expect(prompt).toContain("hey whats happening");
    expect(prompt).toContain("Session so far");
    expect(prompt).not.toMatch(/##\s*Goal/i);
  });

});
