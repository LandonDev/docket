// @vitest-environment jsdom
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { setNewThreadAccess, type RuntimeMode, type Session } from "./session";
import { workspaceStore } from "./tcserver/workspaces";

// The built renderer runs the React Compiler (electron.vite.config.ts) and tests do not. It caches a call in a hook's
// body on the hook's own arguments, so an unsent draft kept the access it first showed after his defaults changed
// (they follow the box's copy a moment after launch). This compiles shownAccess.ts with the build's options and
// drives the copy the window would run.
afterEach(() => workspaceStore.reset());

describe("the access a draft shows, in the production build", () => {
  it("follows his defaults when they change after the draft was drawn", async () => {
    const { transformAsync } = await import("@babel/core");
    const compiler = (await import("babel-plugin-react-compiler")).default;
    const out = await transformAsync(readFileSync(join(__dirname, "shownAccess.ts"), "utf8"), {
      filename: "shownAccess.ts",
      babelrc: false,
      configFile: false,
      parserOpts: { plugins: ["typescript"] },
      plugins: [[compiler, { target: "19", compilationMode: "infer", panicThreshold: "none" }]],
    });
    expect(out?.code).toContain("react/compiler-runtime");
    // Out of the source tree, where the guards that read every renderer file (accessGuard.test.ts) would meet it, and
    // under the repo, so its packages resolve; its own imports point back at the modules the test drives.
    const scratch = join(__dirname, "../../../../.temp-code");
    mkdirSync(scratch, { recursive: true });
    const dir = mkdtempSync(join(scratch, "compiled-"));
    const path = join(dir, "shownAccess.ts");
    writeFileSync(path, out!.code!.replace(/from "\.\//g, `from "${__dirname}/`));
    try {
      const built = (await import(/* @vite-ignore */ path)) as typeof import("./shownAccess");
      let mode: RuntimeMode = "auto-accept-edits";
      setNewThreadAccess(() => mode);
      const draft = { id: "d-unsent", environmentId: "local", runtimeMode: "auto-accept-edits", projectId: null, workspaceId: null } as unknown as Session;
      const { result } = renderHook(() => built.useShownAccess(draft));
      expect(result.current).toBe("auto-accept-edits");
      // His defaults on this host change (it followed the box): the store says so, and the draft shows the new access.
      mode = "full-access";
      act(() => workspaceStore.reset());
      expect(result.current).toBe("full-access");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
