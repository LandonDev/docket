import { describe, expect, it } from "vitest";
import {
  eventsFromAcpUpdate,
  extractModelConfigId,
  fxPromptBlocks,
  modelsFromFxOutput,
  permissionRequestFromAcp,
  readConfigOptions,
  sessionIdFromResult,
} from "./fxProtocol";

describe("fx protocol", () => {
  it("sends text-only prompt blocks", () => {
    expect(fxPromptBlocks("  hello  ")).toEqual([
      { type: "text", text: "hello" },
    ]);
    expect(fxPromptBlocks("   ")).toEqual([]);
  });

  it("reads a permission prompt from an ACP request", () => {
    const request = permissionRequestFromAcp({
      toolCall: {
        toolCallId: "call-1",
        kind: "edit",
        title: "Edit src/lib/fx.ts",
      },
      options: [{ optionId: "allow-once" }, { optionId: "reject-once" }],
    });
    expect(request.callId).toBe("call-1");
    expect(request.kind).toBe("edit");
    expect(request.optionIds).toEqual(["allow-once", "reject-once"]);
    expect(request.title).toContain("fx.ts");
  });

  it("maps plan entries and usage", () => {
    expect(
      eventsFromAcpUpdate({
        sessionUpdate: "plan",
        entries: [
          { content: "Inspect router", status: "completed" },
          { content: "Add test", status: "pending" },
        ],
      }),
    ).toEqual([
      {
        type: "plan",
        text: "[x] Inspect router\n[ ] Add test",
      },
    ]);

    expect(
      eventsFromAcpUpdate({
        usage: { used: 1200, window: 200000 },
      }),
    ).toEqual([{ type: "context", used: 1200, window: 200000 }]);
  });

  it("parses fx models --json", () => {
    const models = modelsFromFxOutput(
      JSON.stringify({
        kind: "models",
        count: 2,
        ids: ["zai/glm-5.2-fast", "openai/gpt-5.2"],
      }),
    );
    expect(models).toEqual([
      {
        id: "fx:zai/glm-5.2-fast",
        harness: "fx",
        name: "zai/glm-5.2-fast",
        nativeId: "zai/glm-5.2-fast",
      },
      {
        id: "fx:openai/gpt-5.2",
        harness: "fx",
        name: "openai/gpt-5.2",
        nativeId: "openai/gpt-5.2",
      },
    ]);
  });

  it("parses a text model list when json is missing", () => {
    const models = modelsFromFxOutput(
      "zai/glm-5.2-fast - GLM 5.2 Fast (default)\nopenai/gpt-5.4 - GPT-5.4\n",
    );
    expect(models.map((model) => model.nativeId)).toEqual([
      "zai/glm-5.2-fast",
      "openai/gpt-5.4",
    ]);
  });

  it("reads a session id from ACP setup results", () => {
    expect(sessionIdFromResult({ sessionId: "  abc  " })).toBe("abc");
    expect(sessionIdFromResult({ session_id: "xyz" })).toBe("xyz");
    expect(sessionIdFromResult({})).toBeUndefined();
  });

  it("picks the model config option, not the provider listed first", () => {
    const options = readConfigOptions([
      {
        id: "provider",
        name: "Provider",
        category: "model",
        type: "select",
        currentValue: "gateway",
      },
      {
        id: "model",
        name: "Model",
        category: "model",
        type: "select",
        currentValue: "zai/glm-5.2",
      },
      {
        id: "mode",
        name: "Session Mode",
        category: "mode",
        type: "select",
        currentValue: "ask",
      },
    ]);
    expect(extractModelConfigId(options)).toBe("model");
  });

  it("never slices a gerund title into 'Read ing'", () => {
    const [event] = eventsFromAcpUpdate({
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_2",
        title: "Reading",
        kind: "read",
        status: "pending",
      },
    });
    expect(event).toMatchObject({ type: "tool.updated", title: "Read" });
  });

  it("recovers the grep query", () => {
    const [event] = eventsFromAcpUpdate({
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "call_3",
        status: "completed",
        content: [
          {
            type: "content",
            content: {
              type: "text",
              text: "[grep] 2 matches for export\n - app.ts:1: export const a = 1;\n",
            },
          },
        ],
      },
    });
    expect(event).toMatchObject({
      title: "Find export",
      preview: { kind: "search", query: "export" },
    });
  });

  it("keeps stderr and the exit code for a failed shell call", () => {
    const [event] = eventsFromAcpUpdate({
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "call_failed",
        kind: "execute",
        status: "failed",
        content: [
          {
            type: "content",
            content: {
              type: "text",
              text: "exit_code=1\n<stdout>\n</stdout>\n<stderr>\ncommand failed\n</stderr>\n",
            },
          },
        ],
        command_result: {
          kind: "foreground",
          command: "false",
          cwd: "/tmp/x",
          exit_code: 1,
        },
      },
    });
    expect(event).toMatchObject({
      title: "false",
      detail: "command failed\nexit 1",
    });
  });

  it("recovers the edited path from fx's write confirmation", () => {
    const [event] = eventsFromAcpUpdate({
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "call_5",
        kind: "edit",
        status: "completed",
        content: [
          {
            type: "content",
            content: { type: "text", text: "edited app.ts (41 bytes)" },
          },
        ],
      },
    });
    expect(event).toMatchObject({
      title: "Edit app.ts",
      preview: { kind: "write", path: "app.ts", fileName: "app.ts" },
    });
  });
});
