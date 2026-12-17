// @vitest-environment jsdom
import { expect, it } from "vitest";
import { createKeyResolver } from "../../../lib/appCommands";
import { IS_MAC } from "../../../lib/platform";

it("keeps the platform search keys, editor link, file picker and focused footer separate", () => {
  const resolve = createKeyResolver();
  const press = (key: string, shiftKey = false, target = document.createElement("div")) => {
    const e = new KeyboardEvent("keydown", { key, code: "Key" + key.toUpperCase(), metaKey: IS_MAC, ctrlKey: !IS_MAC, shiftKey });
    Object.defineProperty(e, "target", { value: target });
    return resolve(e, { lightboxOpen: false, terminalToggle: true })?.id;
  };
  expect(press("k")).toBe("open_search");
  expect(press("k", true)).toBe("search_work");
  expect(press("p")).toBe("go_to_file");
  expect(press("o")).toBe("open_project");
  expect(press("j")).toBe("toggle_terminal");
  const footer = document.createElement("button");
  footer.dataset.chatFooter = "";
  expect(press("j", false, footer)).toBeUndefined();
  const editor = document.createElement("div");
  editor.dataset.editorKeys = "document";
  expect(press("k", false, editor)).toBeUndefined();
});
