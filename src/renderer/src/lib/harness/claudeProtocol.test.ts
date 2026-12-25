import { describe, expect, it } from "vitest";
import {
  extractExitPlanModePlan,
  isClaudeInitMessage,
  isTodoTool,
  listModelsFromControlResponse,
  parseControlResponse,
  planTextFromTodos,
  toolKindFromName,
  toolTitle,
} from "./claudeProtocol";

describe("helpers", () => {
  it("classifies tools and todo plans", () => {
    expect(toolKindFromName("Bash")).toBe("execute");
    expect(toolKindFromName("Skill")).toBe("skill");
    expect(toolTitle("Bash", { command: "ls -la src" })).toBe("List src");
    expect(toolTitle("Skill", { skill: "code-review" })).toBe(
      "Skill /code-review",
    );
    expect(isTodoTool("TodoWrite")).toBe(true);
    expect(
      planTextFromTodos({
        todos: [
          { content: "One", status: "completed" },
          { content: "Two", status: "pending" },
        ],
      }),
    ).toBe("[x] One\n[ ] Two");
    expect(extractExitPlanModePlan({ plan: "# Plan" })).toBe("# Plan");
  });

});
