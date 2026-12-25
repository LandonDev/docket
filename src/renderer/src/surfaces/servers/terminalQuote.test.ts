import { expect, it } from "vitest";
import { quoteOf } from "./terminalQuote";

it("quotes what he selected under its server's name, without the blanks a screen pads its lines with", () => {
  expect(quoteOf("web-1", "\n● nginx.service   \n\n   Active: failed      \n\n")).toBe("web-1:\n> ● nginx.service\n>\n>    Active: failed");
});
