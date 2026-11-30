import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { ClaudeRelevanceChecker, gradeOf, relevanceSystemPrompt } from "../src/relevance.js";

function fakeClient(response: Record<string, unknown>) {
  const parse = vi.fn(async (_params: Record<string, unknown>) => response);
  return { client: { beta: { messages: { parse } } } as unknown as Anthropic, parse };
}

describe("ClaudeRelevanceChecker", () => {
  it("asks about the configured class and returns Claude's decision", async () => {
    const { client, parse } = fakeClient({ stop_reason: "end_turn", parsed_output: { relevant: false, audience: "grade 8" } });
    const checker = new ClaudeRelevanceChecker({ childClass: "1b", model: "claude-opus-5-5", effort: "low", client });

    const decision = await checker.check({ id: "x", kind: "announcement", title: "Targi szkół", author: "Dyrekcja", content: "Dla klas 8." });

    expect(decision).toEqual({ relevant: false, audience: "grade 8" });
    const params = parse.mock.calls[0]![0] as Record<string, any>;
    expect(params).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default", output_config: { effort: "low" } });
    expect(params.system).toContain("class 1b (grade 1)");
    expect(params.messages[0].content).toContain("Dla klas 8.");
  });

  it("sends only the subject and sender of a message", async () => {
    const { client, parse } = fakeClient({ stop_reason: "end_turn", parsed_output: { relevant: true, audience: "class 1b" } });
    await new ClaudeRelevanceChecker({ childClass: "1", model: "m", effort: "low", client }).check({
      id: "msg-1",
      kind: "message",
      title: "Wycieczka",
      author: "Anna Kowalska",
    });
    const content = (parse.mock.calls[0]![0] as Record<string, any>).messages[0].content as string;
    expect(content).toBe('<item kind="message">\nTemat: Wycieczka\nNadawca: Anna Kowalska\n</item>');
  });

  it("throws when Claude gives no decision", async () => {
    const { client } = fakeClient({ stop_reason: "refusal", parsed_output: null });
    await expect(
      new ClaudeRelevanceChecker({ childClass: "1", model: "m", effort: "low", client }).check({ id: "x", kind: "message", title: "T", author: "A" }),
    ).rejects.toThrow(/could not decide/);
  });
});

describe("relevance prompt", () => {
  it("derives the grade and keeps the 'when unsure, send' rule", () => {
    expect(gradeOf("1b")).toBe("1");
    expect(gradeOf("1")).toBe("1");
    const prompt = relevanceSystemPrompt("1");
    expect(prompt).toContain("grade 1");
    expect(prompt).toContain("When it is unclear who the item is for, answer relevant = true");
  });
});
