import type { SaplingGrammarEdit, SaplingGrammarErrorCode } from "@zcode/services";
import type { WritingAssistErrorCode, WritingIssue, WritingIssueCategory } from "./types.js";

const CATEGORY_BY_GENERAL_ERROR_TYPE: Readonly<Record<string, WritingIssueCategory>> = {
  Spelling: "spelling",
  Typo: "typo",
  Punctuation: "punctuation",
  Formatting: "punctuation",
  Capitalization: "capitalization",
  Grammar: "grammar",
  "Fluency/Style": "style",
  Fluency: "style",
  Style: "style",
};

const MESSAGE_BY_ERROR_TYPE: Readonly<Record<string, string>> = {
  "R:VERB:TENSE": "Verb tense",
  "R:VERB:FORM": "Verb form",
  "M:VERB:FORM": "Verb form",
  "R:NOUN:NUM": "Noun number",
  "M:DET:ART": "Article or determiner",
  "M:DET": "Article or determiner",
  "R:PREP": "Preposition",
  "M:PREP": "Preposition",
  "R:PUNCT": "Punctuation",
  "R:SPACE": "Spacing",
  "R:NOUN:POSS": "Possessive",
  "R:ORTH": "Word form",
};

export function categoryForSaplingGeneralError(generalErrorType: string): WritingIssueCategory {
  return CATEGORY_BY_GENERAL_ERROR_TYPE[generalErrorType] ?? "other";
}

export function messageForSaplingEdit(
  edit: Pick<SaplingGrammarEdit, "errorType" | "generalErrorType">,
): string {
  return (
    MESSAGE_BY_ERROR_TYPE[edit.errorType] ||
    edit.generalErrorType.trim() ||
    "Suggestion"
  );
}

/** Map host Sapling edits (absolute offsets) to the UI issue model. */
export function mapSaplingEditsToIssues(
  edits: readonly SaplingGrammarEdit[],
  text: string,
): WritingIssue[] {
  const issues: WritingIssue[] = [];
  const seen = new Set<string>();
  for (const edit of edits) {
    const start = Math.max(0, Math.min(text.length, Math.floor(edit.start)));
    const end = Math.max(0, Math.min(text.length, Math.floor(edit.end)));
    if (end <= start) {
      continue;
    }
    if (edit.replacement === text.slice(start, end)) {
      continue;
    }
    const key = `${start}:${end}:${edit.errorType}:${edit.replacement}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    issues.push({
      id: `sapling:${key}`,
      span: { start, end },
      category: categoryForSaplingGeneralError(edit.generalErrorType),
      message: messageForSaplingEdit(edit),
      suggestions: [{ text: edit.replacement }],
    });
  }
  return issues.sort((left, right) => {
    if (left.span.start !== right.span.start) {
      return left.span.start - right.span.start;
    }
    return left.span.end - right.span.end;
  });
}

/**
 * Translate the host service's Sapling error codes into the UI result-code
 * space. Remote lint failures are not shown to the user; the local engine's
 * issues remain visible.
 */
export function toWritingAssistErrorCode(code: SaplingGrammarErrorCode): WritingAssistErrorCode {
  switch (code) {
    case "timeout":
      return "timeout";
    case "invalid-response":
      return "invalid-response";
    case "cancelled":
      return "cancelled";
    case "not-configured":
    case "network":
    case "rate-limited":
    case "unauthorized":
      return "unavailable";
    default:
      return "failed";
  }
}
