import type { WritingIssue } from "./types.js";

function overlaps(leftSpan: WritingIssue["span"], rightSpan: WritingIssue["span"]): boolean {
  return leftSpan.start < rightSpan.end && rightSpan.start < leftSpan.end;
}

function sameSpan(leftSpan: WritingIssue["span"], rightSpan: WritingIssue["span"]): boolean {
  return leftSpan.start === rightSpan.start && leftSpan.end === rightSpan.end;
}

function sameSuggestions(left: WritingIssue, right: WritingIssue): boolean {
  const leftText = left.suggestions.map((suggestion) => suggestion.text).join("\u0000");
  const rightText = right.suggestions.map((suggestion) => suggestion.text).join("\u0000");
  return leftText === rightText;
}

interface Candidate {
  readonly source: "local" | "remote";
  readonly issue: WritingIssue;
}

/**
 * Combine the instant local (Harper) issues with the sentence-level remote
 * (Sapling) issues into one non-overlapping underline list.
 *
 * Rules:
 * - Identical span + identical replacement: keep the local issue (no duplicate).
 * - Identical span + different replacement: remote wins (sentence context, e.g.
 *   "She go … yesterday" → "went" instead of "goes").
 * - Partial overlap: keep the wider issue; remote wins equal widths.
 */
export function mergeWritingIssues(
  local: readonly WritingIssue[],
  remote: readonly WritingIssue[],
): WritingIssue[] {
  const candidates: Candidate[] = [
    ...local.map((issue): Candidate => ({ source: "local", issue })),
    ...remote.map((issue): Candidate => ({ source: "remote", issue })),
  ].sort((left, right) => {
    if (left.issue.span.start !== right.issue.span.start) {
      return left.issue.span.start - right.issue.span.start;
    }
    if (left.issue.span.end !== right.issue.span.end) {
      return left.issue.span.end - right.issue.span.end;
    }
    return left.source === right.source ? 0 : left.source === "local" ? -1 : 1;
  });

  const kept: WritingIssue[] = [];
  for (const candidate of candidates) {
    const existingIndex = kept.findIndex((existing) =>
      overlaps(existing.span, candidate.issue.span),
    );
    if (existingIndex < 0) {
      kept.push(candidate.issue);
      continue;
    }
    const existing = kept[existingIndex];
    if (!existing) {
      kept.push(candidate.issue);
      continue;
    }
    if (sameSpan(existing.span, candidate.issue.span)) {
      if (sameSuggestions(existing, candidate.issue)) {
        continue;
      }
      if (candidate.source === "remote") {
        kept[existingIndex] = candidate.issue;
      }
      continue;
    }
    const existingLength = existing.span.end - existing.span.start;
    const candidateLength = candidate.issue.span.end - candidate.issue.span.start;
    const candidateWins =
      candidateLength > existingLength ||
      (candidateLength === existingLength && candidate.source === "remote");
    if (candidateWins) {
      kept[existingIndex] = candidate.issue;
    }
  }
  return kept.sort((left, right) => {
    if (left.span.start !== right.span.start) {
      return left.span.start - right.span.start;
    }
    return left.span.end - right.span.end;
  });
}
