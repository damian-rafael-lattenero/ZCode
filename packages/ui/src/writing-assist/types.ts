/**
 * Shared value types for the writing-assist feature (spec:
 * docs/chat/composer-writing-assist.md). Kept free of DOM/React imports so pure
 * helpers and tests can use them directly.
 */

export interface TextSpan {
  readonly start: number;
  readonly end: number;
}

export type WritingIssueCategory =
  | "spelling"
  | "typo"
  | "grammar"
  | "punctuation"
  | "capitalization"
  | "style"
  | "other";

export interface WritingSuggestion {
  readonly text: string;
}

export interface WritingIssue {
  readonly id: string;
  readonly span: TextSpan;
  readonly category: WritingIssueCategory;
  readonly message: string;
  readonly suggestions: readonly WritingSuggestion[];
}

export interface SentenceRewrite {
  readonly label: string;
  readonly text: string;
  readonly explanation?: string;
}

export type WritingAssistErrorCode =
  | "no-model"
  | "timeout"
  | "invalid-response"
  | "cancelled"
  | "unavailable"
  | "failed";

export interface WritingAssistError {
  readonly code: WritingAssistErrorCode;
  /** User-facing, locale-independent fallback text; UI maps codes to localized strings. */
  readonly message: string;
}

export type WritingAssistResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: WritingAssistError };

/** Plain form of a Harper lint, extracted before crossing the worker boundary. */
export interface RawHarperLint {
  readonly start: number;
  readonly end: number;
  readonly kind: string;
  readonly message: string;
  readonly suggestions: readonly string[];
}
