import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { ClaudeTranslator } from "../src/translator.js";
import { UserFacingError } from "../src/types.js";

const notice = { id: "1", title: "Zebranie", author: "Anna Kowalska", date: "2026-11-24", content: "Zapraszam na zebranie." };

function fakeClient(response: Record<string, unknown>) {
  const parse = vi.fn(async (_params: Record<string, unknown>) => response);
  const client = { beta: { messages: { parse } } } as unknown as Anthropic;
  return { client, parse };
}

describe("ClaudeTranslator", () => {
  it("asks Claude for a structured Ukrainian translation and returns it", async () => {
    const translation = { title: "[uk] Meeting", content: "[uk] You are invited to a meeting.", summary: "[uk] Attend the meeting." };
    const { client, parse } = fakeClient({ stop_reason: "end_turn", parsed_output: translation });

    const result = await new ClaudeTranslator({ model: "claude-opus-5-5", effort: "low", client }).translate(notice);

    expect(result).toEqual(translation);
    const params = parse.mock.calls[0]![0] as Record<string, any>;
    expect(params).toMatchObject({
      model: "claude-opus-5-5",
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
    });
    expect(params.output_config.format).toBeDefined();
    expect(params.system).toContain("Polish into natural, plain Ukrainian");
    expect(params.messages[0].content).toContain("Tytuł: Zebranie");
    expect(params.messages[0].content).toContain("Zapraszam na zebranie.");
  });

  it("turns a refusal into a readable error", async () => {
    const { client } = fakeClient({ stop_reason: "refusal", parsed_output: null });
    const attempt = new ClaudeTranslator({ model: "m", effort: "low", client }).translate(notice);
    await expect(attempt).rejects.toBeInstanceOf(UserFacingError);
    await expect(attempt).rejects.toThrow(/declined/);
  });

  it("reports a missing translation", async () => {
    const { client } = fakeClient({ stop_reason: "end_turn", parsed_output: null });
    await expect(new ClaudeTranslator({ model: "m", effort: "low", client }).translate(notice)).rejects.toThrow(/returned no translation/);
  });
});
