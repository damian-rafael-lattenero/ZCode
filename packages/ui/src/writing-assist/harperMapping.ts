import type {
  RawHarperLint,
  WritingIssue,
  WritingIssueCategory,
} from "./types.js";

const HARPER_KIND_TO_CATEGORY: Readonly<Record<string, WritingIssueCategory>> = {
  Spelling: "spelling",
  Typo: "typo",
  Capitalization: "capitalization",
  Punctuation: "punctuation",
  Formatting: "punctuation",
  BoundaryError: "punctuation",
  Agreement: "grammar",
  Grammar: "grammar",
  WordOrder: "grammar",
  Usage: "grammar",
  Nonstandard: "grammar",
  Malapropism: "grammar",
  Eggcorn: "grammar",
  Regionalism: "grammar",
  Style: "style",
  Readability: "style",
  Redundancy: "style",
  Repetition: "style",
  WordChoice: "style",
  Enhancement: "style",
};

export function categoryForHarperKind(kind: string): WritingIssueCategory {
  return HARPER_KIND_TO_CATEGORY[kind] ?? "other";
}

const MAX_SUGGESTIONS = 5;

/**
 * Convert raw Harper lints into the UI issue model. Out-of-bounds spans are
 * clamped, duplicate suggestion replacements collapse, and issues are sorted by
 * position so clicking picks the earliest matching span deterministically.
 */
export function mapHarperLints(
  rawLints: readonly RawHarperLint[],
  text: string,
): WritingIssue[] {
  const issues: WritingIssue[] = [];
  const seen = new Set<string>();
  for (const lint of rawLints) {
    const start = Math.max(0, Math.min(text.length, Math.floor(lint.start)));
    const end = Math.max(0, Math.min(text.length, Math.floor(lint.end)));
    if (end <= start) {
      continue;
    }
    const message = lint.message.trim();
    const category = categoryForHarperKind(lint.kind);
    const suggestions: string[] = [];
    const seenSuggestions = new Set<string>();
    for (const suggestion of lint.suggestions) {
      const value = suggestion.trim();
      if (value === text.slice(start, end) || seenSuggestions.has(value)) {
        continue;
      }
      seenSuggestions.add(value);
      suggestions.push(value);
      if (suggestions.length >= MAX_SUGGESTIONS) {
        break;
      }
    }
    const key = `${start}:${end}:${lint.kind}:${message}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    issues.push({
      id: key,
      span: { start, end },
      category,
      message: message || category,
      suggestions: suggestions.map((value) => ({ text: value })),
    });
  }
  return issues.sort((left, right) => {
    if (left.span.start !== right.span.start) {
      return left.span.start - right.span.start;
    }
    return left.span.end - right.span.end;
  });
}
