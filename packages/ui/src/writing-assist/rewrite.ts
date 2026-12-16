import { z } from "zod";
import type { SentenceRewrite, WritingAssistResult } from "./types.js";

export const REWRITE_MAX_OUTPUT_TOKENS = 1200;
export const REWRITE_TIMEOUT_MS = 30_000;
export const REWRITE_QUERY_SOURCE = "writing_assist_rewrite";
export const REWRITE_MAX_OPTIONS = 3;

export const REWRITE_SYSTEM_PROMPT = [
  "You are an American English copy editor.",
  "Rewrite the user's sentence in American English while keeping the same meaning, facts, names and the user's voice.",
  'Return strict JSON only, with this shape: {"rewrites":[{"label":"Natural","text":"...","explanation":"..."}]}.',
  "Provide two or three distinct rewrites, labeled Natural, Concise and Formal (omit a label only if it would repeat another rewrite).",
  "Each explanation is optional and at most one short sentence.",
  "Do not wrap the JSON in markdown fences and do not add any commentary outside the JSON.",
].join(" ");

export interface RewriteMessage {
  readonly role: "system" | "user";
  readonly content: string;
}

/** The two-message payload sent to the configured model for a sentence rewrite. */
export function buildRewriteMessages(sentence: string): RewriteMessage[] {
  return [
    { role: "system", content: REWRITE_SYSTEM_PROMPT },
    { role: "user", content: sentence },
  ];
}

const rewriteEntrySchema = z.object({
  label: z.string().trim().min(1).max(40),
  text: z.string().trim().min(1).max(2000),
  explanation: z
    .string()
    .trim()
    .max(240)
    .nullish()
    .transform((value) => (value ? value : undefined)),
});

const rewriteResponseSchema = z.object({
  rewrites: z.array(rewriteEntrySchema).min(1).max(8),
});

function extractJsonPayload(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed);
  const candidate = (fenced?.[1] ?? trimmed).trim();
  if (candidate.startsWith("{") && candidate.endsWith("}")) {
    return candidate;
  }
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }
  return null;
}

/**
 * Parse and validate the model's JSON rewrite response. Invalid JSON, schema
 * mismatches and a result that only repeats the original sentence all become
 * `invalid-response` values rather than exceptions.
 */
export function parseRewriteResponse(
  raw: string,
  original: string,
): WritingAssistResult<SentenceRewrite[]> {
  const payload = extractJsonPayload(raw);
  if (!payload) {
    return { ok: false, error: { code: "invalid-response", message: "Empty model response" } };
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(payload);
  } catch {
    return { ok: false, error: { code: "invalid-response", message: "Model response is not JSON" } };
  }
  const parsed = rewriteResponseSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return {
      ok: false,
      error: { code: "invalid-response", message: "Model response has an unexpected shape" },
    };
  }
  const normalizedOriginal = original.trim();
  const seen = new Set<string>();
  const rewrites: SentenceRewrite[] = [];
  for (const entry of parsed.data.rewrites) {
    if (entry.text === normalizedOriginal || seen.has(entry.text)) {
      continue;
    }
    seen.add(entry.text);
    rewrites.push({
      label: entry.label,
      text: entry.text,
      ...(entry.explanation ? { explanation: entry.explanation } : {}),
    });
    if (rewrites.length >= REWRITE_MAX_OPTIONS) {
      break;
    }
  }
  if (rewrites.length === 0) {
    return {
      ok: false,
      error: { code: "invalid-response", message: "Model returned no new rewrites" },
    };
  }
  return { ok: true, value: rewrites };
}
