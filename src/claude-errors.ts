import Anthropic from "@anthropic-ai/sdk";
import { UserFacingError } from "./types.js";

/** Turns a Claude API error into a message the user can act on; other errors pass through. */
export function describeClaudeError(error: unknown): unknown {
  if (error instanceof Anthropic.AuthenticationError) {
    return new UserFacingError("Claude API: ANTHROPIC_API_KEY is missing or invalid.");
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new UserFacingError("Claude API: rate limit reached, try again a bit later.");
  }
  if (error instanceof Anthropic.APIError) {
    return new UserFacingError(`Claude API returned error ${error.status ?? ""}: ${error.message}`);
  }
  return error;
}
