import { useEffect, useMemo, useState } from "react";
import { mergeWritingIssues } from "./mergeWritingIssues.js";
import type { WritingAssistResult, WritingIssue } from "./types.js";

export type WritingLintFunction = (
  text: string,
  signal?: AbortSignal,
) => Promise<WritingAssistResult<WritingIssue[]>>;

const NOOP_LINT: WritingLintFunction = async () => ({ ok: true, value: [] });
const LOCAL_MAX_CHARS = 100_000;
const REMOTE_MAX_CHARS = 50_000;

export interface UseGrammarLintOptions {
  readonly enabled: boolean;
  readonly lint: WritingLintFunction;
  /** Optional sentence-level engine (Sapling via host); runs later and merges into the list. */
  readonly remoteLint?: WritingLintFunction | null;
  /** Wait for typing to settle before asking the local engine; cancels older work. */
  readonly debounceMs?: number;
  /** Longer settle window for the remote sentence engine. */
  readonly remoteDebounceMs?: number;
  readonly maxChars?: number;
  readonly remoteMaxChars?: number;
}

function useLintSource(
  text: string,
  enabled: boolean,
  lint: WritingLintFunction,
  debounceMs: number,
  maxChars: number,
): WritingIssue[] {
  const [issues, setIssues] = useState<WritingIssue[]>([]);

  useEffect(() => {
    if (!enabled || !text.trim() || text.length > maxChars) {
      setIssues((previous) => (previous.length === 0 ? previous : []));
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void lint(text, controller.signal).then((result) => {
        if (cancelled) {
          return;
        }
        setIssues(result.ok ? [...result.value] : []);
      });
    }, debounceMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, enabled, lint, debounceMs, maxChars]);

  return issues;
}

/**
 * Debounced lint state for one plain-text value. The local engine (Harper
 * worker) answers quickly; the optional remote engine (Sapling sentence
 * grammar) answers after a longer settle window. Results merge into one
 * non-overlapping issue list; only the newest request per source is committed
 * and disabling/clearing/unmounting aborts in-flight work.
 */
export function useGrammarLint(
  text: string,
  options: UseGrammarLintOptions,
): WritingIssue[] {
  const {
    enabled,
    lint,
    remoteLint = null,
    debounceMs = 250,
    remoteDebounceMs = 900,
    maxChars = LOCAL_MAX_CHARS,
    remoteMaxChars = REMOTE_MAX_CHARS,
  } = options;
  const localIssues = useLintSource(text, enabled, lint, debounceMs, maxChars);
  const remoteIssues = useLintSource(
    text,
    enabled && remoteLint !== null,
    remoteLint ?? NOOP_LINT,
    remoteDebounceMs,
    remoteMaxChars,
  );
  return useMemo(
    () => mergeWritingIssues(localIssues, remoteIssues),
    [localIssues, remoteIssues],
  );
}
