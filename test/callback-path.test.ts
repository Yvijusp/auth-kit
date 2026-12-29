import { describe, expect, it } from "vitest";
import { safeCallbackPath } from "../src/index.js";

describe("safeCallbackPath", () => {
  it.each([
    "/",
    "/search?q=example",
    "/items/abc",
    "/items/abc?tab=a&next=%2F%2Fevil.example#notes",
    "/search?q=two words",
    "/a//b",
    "/%09/evil.example"
  ])("keeps the same-origin path %j", (path) => {
    expect(safeCallbackPath(path)).toBe(path);
  });

  it.each([
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "javascript:alert(1)",
    "search",
    "",
    undefined,
    ["/a", "/b"]
  ])("falls back to / for %j", (value) => {
    expect(safeCallbackPath(value)).toBe("/");
  });

  it.each([
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r/evil.example",
    "/\t\\evil.example",
    "/\r\\evil.example",
    "/items\r\nSet-Cookie: a=b"
  ])("falls back to / for control characters in %j", (value) => {
    expect(safeCallbackPath(value)).toBe("/");
  });

  it.each(["/.//evil.example", "/a/..//evil.example", "/%2e//evil.example", "/.\\/evil.example"])(
    "falls back to / when %j normalises to a protocol-relative path",
    (value) => {
      expect(safeCallbackPath(value)).toBe("/");
    }
  );
});
