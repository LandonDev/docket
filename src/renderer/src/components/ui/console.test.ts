import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const src = resolve(__dirname, "../..");

describe("the console recipe", () => {
  it("is what the batch step's console, a job's log and the licence draw, each reachable by the keyboard", () => {
    for (const file of ["surfaces/threads/master/BoardRows.tsx", "surfaces/settings/computers/JobLog.tsx", "surfaces/settings/Editor.tsx"]) {
      const text = readFileSync(resolve(src, file), "utf8");
      expect(text, file).toContain("cn(CONSOLE,");
      expect(text, file).toMatch(/tabIndex=\{0\}[\s\S]{0,80}cn\(CONSOLE,|cn\(CONSOLE,[\s\S]{0,200}tabIndex=\{0\}|<pre tabIndex=\{0\} className=\{cn\(CONSOLE/);
    }
  });
});

describe("red in rows", () => {
  it("Cancel is secondary in every dialog footer", () => {
    // A footer drawn by hand writes its Cancel; the shared DialogFooter draws one for its onCancel.
    const secondaryCancel = (file: string, text: string) => {
      const at = text.search(/>\s*Cancel\s*<\/Button>/);
      expect(at, file).toBeGreaterThan(0);
      expect(text.slice(text.lastIndexOf("<Button", at), at), file).toContain('variant="secondary"');
    };
    secondaryCancel("chrome/ConfirmDialog.tsx", readFileSync(resolve(src, "chrome/ConfirmDialog.tsx"), "utf8"));
    for (const file of ["chrome/SwitchBranchDialog.tsx", "chrome/OrchestrationRules.tsx", "aliax/views/edit-account-dialog.tsx", "aliax/pages.tsx"]) {
      const text = readFileSync(resolve(src, file), "utf8");
      if (/<DialogFooter\b/.test(text) && /\bonCancel=/.test(text) && !/>\s*Cancel\s*<\/Button>/.test(text)) continue;
      secondaryCancel(file, text);
    }
  });
});
