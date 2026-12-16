import { useEffect, useState } from "react";
import type { WritingAssistResult, WritingIssue } from "./types.js";

export type WritingLintFunction = (
  text: string,
) => Promise<WritingAssistResult<WritingIssue[]>>;

export interface UseGrammarLintOptions {
  readonly enabled: boolean;
  readonly lint: WritingLintFunction;
  /** Wait for typing to settle before asking the worker; cancels older work. */
  readonly debounceMs?: number;
  readonly maxChars?: number;
}

/**
 * Debounced lint state for one plain-text value. Only the newest request's
 * result is committed; disabling, shortening below empty or unmounting clears
 * issues immediately and cancels the pending timer.
 */
export function useGrammarLint(
  text: string,
  options: UseGrammarLintOptions,
): WritingIssue[] {
  const { enabled, lint, debounceMs = 250, maxChars = 20_000 } = options;
  const [issues, setIssues] = useState<WritingIssue[]>([]);

  useEffect(() => {
    if (!enabled || !text.trim() || text.length > maxChars) {
      setIssues((previous) => (previous.length === 0 ? previous : []));
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void lint(text).then((result) => {
        if (cancelled) {
          return;
        }
        setIssues(result.ok ? [...result.value] : []);
      });
    }, debounceMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [text, enabled, lint, debounceMs, maxChars]);

  return issues;
}
