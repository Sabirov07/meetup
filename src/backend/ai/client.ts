import "server-only";

import Anthropic from "@anthropic-ai/sdk";

/**
 * The one place the model client is built.
 *
 * Both callers — transcript analysis and free-text intake — need the same
 * three things: a client, a way to ask whether a key is configured at all, and
 * one error type the actions can recognise. Sharing them keeps "is the AI
 * switched on?" a single answer rather than one per feature.
 */

/**
 * Model used for everything that reads work out of language. Both features
 * make the same kind of judgement call — who owns what, and how sure we are —
 * so they are deliberately held to the same model.
 */
export const WORK_MODEL = "claude-fable-5-2";

export class AiNotConfiguredError extends Error {
  constructor() {
    super("ANTHROPIC_API_KEY is not set, so the model cannot be called.");
    this.name = "AiNotConfiguredError";
  }
}

/**
 * The key as pasted into a hosting dashboard often carries debris: surrounding
 * whitespace, quotes copied from a .env file, or a stray "KEY=" prefix. Any of
 * those makes Anthropic answer 401 "invalid x-api-key", so strip them here.
 */
function readApiKey(): string {
  let value = process.env.ANTHROPIC_API_KEY?.trim() ?? "";
  value = value.replace(/^ANTHROPIC_API_KEY\s*=\s*/, "").trim();
  value = value.replace(/^["'`]+|["'`]+$/g, "").trim();
  return value;
}

export function getClient(): Anthropic {
  const apiKey = readApiKey();
  if (!apiKey) throw new AiNotConfiguredError();
  return new Anthropic({ apiKey });
}

/**
 * A safe description of the key and host the server is really using, so a
 * rejected key can be compared against the dashboard without exposing it.
 */
export function describeApiKey(): string {
  const key = readApiKey();
  const host = (process.env.ANTHROPIC_BASE_URL?.trim() || "https://api.anthropic.com").replace(
    /^https?:\/\//,
    "",
  );
  return `…${key.slice(-4)}, ${key.length} chars, ${host}`;
}

export function isAiConfigured(): boolean {
  return Boolean(readApiKey());
}
