// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseMessageContent, tokenizeInline } from "./messageFormat";

describe("parseMessageContent", () => {
  it("extracts closed <think> blocks and surrounding text", () => {
    const raw =
      "<think>\nInspecting workspace files first.\n</think>\n\nHere is the implementation plan.";
    expect(parseMessageContent(raw)).toEqual([
      {
        kind: "think",
        text: "Inspecting workspace files first.",
        streaming: false,
      },
      {
        kind: "text",
        text: "Here is the implementation plan.",
      },
    ]);
  });

  it("handles unclosed <think> blocks during live streaming", () => {
    expect(parseMessageContent("<think>Checking rate limit pool")).toEqual([
      {
        kind: "think",
        text: "Checking rate limit pool",
        streaming: true,
      },
    ]);

    expect(parseMessageContent("<think>")).toEqual([
      {
        kind: "think",
        text: "",
        streaming: true,
      },
    ]);
  });

  it("parses fenced code blocks with language tags and unclosed streaming fences", () => {
    const closed = [
      "Run this helper:",
      "```ts",
      "export const sum = (a: number, b: number) => a + b;",
      "```",
      "Done.",
    ].join("\n");

    expect(parseMessageContent(closed)).toEqual([
      { kind: "text", text: "Run this helper:" },
      {
        kind: "code",
        lang: "ts",
        code: "export const sum = (a: number, b: number) => a + b;",
      },
      { kind: "text", text: "Done." },
    ]);

    const streamingCode = "```rust\nfn main() {\n    println!(\"hi\");";
    expect(parseMessageContent(streamingCode)).toEqual([
      {
        kind: "code",
        lang: "rust",
        code: "fn main() {\n    println!(\"hi\");",
      },
    ]);
  });

  it("does not split <think> tags that appear inside fenced code blocks", () => {
    const sample = "Example:\n```xml\n<think>literal</think>\n```";
    expect(parseMessageContent(sample)).toEqual([
      { kind: "text", text: "Example:" },
      { kind: "code", lang: "xml", code: "<think>literal</think>" },
    ]);
  });
});

describe("tokenizeInline", () => {
  it("tokenizes inline code and bold spans safely without HTML parsing", () => {
    expect(
      tokenizeInline("Use `npm run build` for **production** checks."),
    ).toEqual([
      { kind: "text", text: "Use " },
      { kind: "code", text: "npm run build" },
      { kind: "text", text: " for " },
      { kind: "bold", text: "production" },
      { kind: "text", text: " checks." },
    ]);
  });

  it("preserves raw HTML characters as literal text and handles unclosed markers", () => {
    expect(
      tokenizeInline("Literal <script>alert(1)</script> and `a **b** c` **open"),
    ).toEqual([
      { kind: "text", text: "Literal <script>alert(1)</script> and " },
      { kind: "code", text: "a **b** c" },
      { kind: "text", text: " **open" },
    ]);
  });
});
