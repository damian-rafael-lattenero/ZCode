import type { TextSpan } from "./types.js";

/** Clamp a span into the current text bounds; returns null when nothing remains. */
export function clampSpan(span: TextSpan, textLength: number): TextSpan | null {
  const start = Math.max(0, Math.min(textLength, Math.floor(span.start)));
  const end = Math.max(0, Math.min(textLength, Math.floor(span.end)));
  return end > start ? { start, end } : null;
}

/** Replace one text span with a suffix, returning a new string. */
export function applyTextReplacement(
  text: string,
  span: TextSpan,
  replacement: string,
): string {
  const start = Math.max(0, Math.min(text.length, Math.floor(span.start)));
  const end = Math.max(start, Math.min(text.length, Math.floor(span.end)));
  return `${text.slice(0, start)}${replacement}${text.slice(end)}`;
}

const SENTENCE_TERMINATORS = new Set([".", "!", "?"]);

function isSentenceBoundary(text: string, index: number): boolean {
  const char = text[index];
  if (!char || !SENTENCE_TERMINATORS.has(char)) {
    return false;
  }
  const next = text[index + 1];
  return next === undefined || /\s/u.test(next);
}

function sentenceSpanForPosition(text: string, position: number): TextSpan {
  let rawStart = 0;
  for (let index = position - 1; index >= 0; index -= 1) {
    const isBoundary =
      text[index] === "\n" || isSentenceBoundary(text, index);
    if (isBoundary) {
      rawStart = index + 1;
      break;
    }
  }

  let rawEnd = text.length;
  for (let index = position; index < text.length; index += 1) {
    const isBoundary =
      text[index] === "\n" || isSentenceBoundary(text, index);
    if (isBoundary) {
      rawEnd = text[index] === "\n" ? index : index + 1;
      break;
    }
  }

  const segment = text.slice(rawStart, rawEnd);
  const leadingWhitespace = segment.length - segment.trimStart().length;
  const trimmed = segment.trim();
  return {
    start: rawStart + leadingWhitespace,
    end: rawStart + leadingWhitespace + trimmed.length,
  };
}

/**
 * Locate the sentence containing the caret (or the sentence nearest before it).
 * Boundaries are `.`, `!`, `?` followed by whitespace/end, and line breaks.
 * Leading/trailing whitespace is trimmed from the returned span. A caret sitting
 * right after a terminator or at the end falls back to the sentence before it.
 */
export function findSentenceRangeAt(text: string, caret: number): TextSpan {
  const position = Math.max(0, Math.min(text.length, Math.floor(caret)));
  const primary = sentenceSpanForPosition(text, position);
  if (primary.end > primary.start || position === 0) {
    return primary;
  }
  return sentenceSpanForPosition(text, position - 1);
}

/** Shrink a span so it excludes leading and trailing whitespace. */
export function trimSpanWhitespace(text: string, span: TextSpan): TextSpan {
  const start = Math.max(0, Math.min(text.length, Math.floor(span.start)));
  const end = Math.max(start, Math.min(text.length, Math.floor(span.end)));
  const segment = text.slice(start, end);
  const leading = segment.length - segment.trimStart().length;
  const trimmed = segment.trim();
  return { start: start + leading, end: start + leading + trimmed.length };
}

/** True when `offset` lies inside `span` (half-open). */
export function spanContainsOffset(span: TextSpan, offset: number): boolean {
  return offset >= span.start && offset < span.end;
}

/** True when two half-open spans overlap. */
export function spanIntersects(span: TextSpan, target: TextSpan): boolean {
  return span.start < target.end && target.start < span.end;
}
