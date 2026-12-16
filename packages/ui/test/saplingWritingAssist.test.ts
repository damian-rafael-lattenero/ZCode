// @vitest-environment jsdom

import type { SaplingGrammarEdit } from "@zcode/services";
import { describe, expect, it } from "vitest";
import { act, cleanup, renderHook, waitFor } from "./fork-testing";
import { afterEach } from "vitest";
import { mergeWritingIssues } from "@/writing-assist/mergeWritingIssues.js";
import { WRITING_ASSIST_SAPLING_MESSAGES } from "@/writing-assist/saplingMessages.js";
import {
  categoryForSaplingGeneralError,
  mapSaplingEditsToIssues,
  messageForSaplingEdit,
  toWritingAssistErrorCode,
} from "@/writing-assist/saplingMapping.js";
import type { WritingAssistResult, WritingIssue } from "@/writing-assist/types.js";
import { useGrammarLint, type WritingLintFunction } from "@/writing-assist/useGrammarLint.js";

afterEach(cleanup);

function issue(overrides: Partial<WritingIssue> & Pick<WritingIssue, "id" | "span">): WritingIssue {
  return {
    category: "grammar",
    message: "Grammar",
    suggestions: [{ text: "fix" }],
    ...overrides,
  };
}

function saplingEdit(overrides: Partial<SaplingGrammarEdit> = {}): SaplingGrammarEdit {
  return {
    start: 10,
    end: 19,
    replacement: "correctors",
    errorType: "R:NOUN:NUM",
    generalErrorType: "Grammar",
    sentence: "I say the corrector are great.",
    ...overrides,
  };
}

describe("writing-assist Sapling mapping", () => {
  it("maps general error types, messages and absolute spans into issues", () => {
    const text = "I say the corrector are great. This is teh test.";
    const issues = mapSaplingEditsToIssues(
      [
        saplingEdit(),
        saplingEdit({
          start: 39,
          end: 42,
          replacement: "the",
          errorType: "M:DET:ART",
          generalErrorType: "Grammar",
        }),
        saplingEdit({ start: 0, end: 0, replacement: "x" }),
        saplingEdit({ start: 0, end: 1, replacement: "I" }),
        saplingEdit({
          start: 5,
          end: 8,
          replacement: "Hi",
          errorType: "M:DET:ART",
          generalErrorType: "Punctuation",
        }),
      ],
      text,
    );
    expect(issues.map((item) => [item.span, item.category, item.message, item.suggestions])).toEqual([
      [{ start: 5, end: 8 }, "punctuation", "Article or determiner", [{ text: "Hi" }]],
      [{ start: 10, end: 19 }, "grammar", "Noun number", [{ text: "correctors" }]],
      [{ start: 39, end: 42 }, "grammar", "Article or determiner", [{ text: "the" }]],
    ]);
  });

  it("maps categories and falls back for unknown error types", () => {
    expect(categoryForSaplingGeneralError("Spelling")).toBe("spelling");
    expect(categoryForSaplingGeneralError("Capitalization")).toBe("capitalization");
    expect(categoryForSaplingGeneralError("Fluency/Style")).toBe("style");
    expect(categoryForSaplingGeneralError("Weird")).toBe("other");
    expect(messageForSaplingEdit({ errorType: "R:VERB:TENSE", generalErrorType: "Grammar" })).toBe(
      "Verb tense",
    );
    expect(messageForSaplingEdit({ errorType: "R:UNKNOWN", generalErrorType: "Style" })).toBe(
      "Style",
    );
    expect(messageForSaplingEdit({ errorType: "R:ORTH", generalErrorType: "Spelling" })).toBe(
      "Word form",
    );
    expect(messageForSaplingEdit({ errorType: "R:UNKNOWN", generalErrorType: "" })).toBe(
      "Suggestion",
    );
    expect(toWritingAssistErrorCode("not-configured")).toBe("unavailable");
    expect(toWritingAssistErrorCode("rate-limited")).toBe("unavailable");
    expect(toWritingAssistErrorCode("timeout")).toBe("timeout");
    expect(toWritingAssistErrorCode("invalid-response")).toBe("invalid-response");
    expect(toWritingAssistErrorCode("cancelled")).toBe("cancelled");
  });
});

describe("writing-assist issue merging", () => {
  it("keeps local when the remote issue has the same span and replacement", () => {
    const local = issue({
      id: "local:8:11",
      span: { start: 8, end: 11 },
      category: "typo",
      message: "Typo",
      suggestions: [{ text: "the" }],
    });
    const remote = issue({
      id: "sapling:8:11",
      span: { start: 8, end: 11 },
      suggestions: [{ text: "the" }],
    });
    expect(mergeWritingIssues([local], [remote]).map((item) => item.id)).toEqual(["local:8:11"]);
  });

  it("prefers remote when the same span has a different replacement", () => {
    const local = issue({
      id: "local:4:6",
      span: { start: 4, end: 6 },
      suggestions: [{ text: "goes" }],
    });
    const remote = issue({
      id: "sapling:4:6",
      span: { start: 4, end: 6 },
      suggestions: [{ text: "went" }],
    });
    expect(mergeWritingIssues([local], [remote]).map((item) => item.id)).toEqual([
      "sapling:4:6",
    ]);
  });

  it("keeps one issue for partial overlaps, preferring the wider one and remote on ties", () => {
    const localWide = issue({ id: "local-wide", span: { start: 0, end: 10 } });
    const remoteNarrow = issue({ id: "remote-narrow", span: { start: 4, end: 8 } });
    expect(mergeWritingIssues([localWide], [remoteNarrow]).map((item) => item.id)).toEqual([
      "local-wide",
    ]);

    const localNarrow = issue({ id: "local-narrow", span: { start: 4, end: 8 } });
    const remoteWide = issue({ id: "remote-wide", span: { start: 0, end: 10 } });
    expect(mergeWritingIssues([localNarrow], [remoteWide]).map((item) => item.id)).toEqual([
      "remote-wide",
    ]);

    const localTie = issue({ id: "local-tie", span: { start: 4, end: 8 } });
    const remoteTie = issue({ id: "remote-tie", span: { start: 6, end: 10 } });
    expect(mergeWritingIssues([localTie], [remoteTie]).map((item) => item.id)).toEqual([
      "remote-tie",
    ]);
  });

  it("keeps disjoint issues from both engines sorted by span", () => {
    const local = issue({ id: "local", span: { start: 12, end: 15 } });
    const remote = issue({ id: "remote", span: { start: 0, end: 3 } });
    expect(mergeWritingIssues([local], [remote]).map((item) => item.id)).toEqual([
      "remote",
      "local",
    ]);
  });
});

describe("writing-assist combined lint", () => {
  it("shows local issues first and merges remote sentence edits when they arrive", async () => {
    const localIssue = issue({
      id: "local:8:11",
      span: { start: 8, end: 11 },
      category: "typo",
      suggestions: [{ text: "the" }],
    });
    const remoteIssue = issue({
      id: "remote:27:36",
      span: { start: 27, end: 36 },
      suggestions: [{ text: "correctors" }],
    });
    const localLint: WritingLintFunction = async () => ({ ok: true, value: [localIssue] });
    let resolveRemote: ((result: WritingAssistResult<WritingIssue[]>) => void) | null = null;
    const remoteLint: WritingLintFunction = () =>
      new Promise((resolve) => {
        resolveRemote = resolve;
      });
    const { result } = renderHook(
      ({ text }: { text: string }) =>
        useGrammarLint(text, {
          enabled: true,
          lint: localLint,
          remoteLint,
          debounceMs: 1,
          remoteDebounceMs: 1,
        }),
      { initialProps: { text: "This is teh test. I say the corrector are great." } },
    );
    await waitFor(() => {
      expect(result.current.map((item) => item.id)).toEqual(["local:8:11"]);
    });
    await waitFor(() => {
      expect(resolveRemote).not.toBeNull();
    });
    await act(async () => {
      resolveRemote?.({ ok: true, value: [remoteIssue] });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.map((item) => item.id)).toEqual(["local:8:11", "remote:27:36"]);
    });
  });

  it("keeps local issues when the remote engine fails", async () => {
    const localIssue = issue({ id: "local", span: { start: 0, end: 2 } });
    const { result } = renderHook(() =>
      useGrammarLint("hello", {
        enabled: true,
        lint: async () => ({ ok: true, value: [localIssue] }),
        remoteLint: async () => ({
          ok: false,
          error: { code: "unavailable", message: "no key" },
        }),
        debounceMs: 1,
        remoteDebounceMs: 1,
      }),
    );
    await waitFor(() => {
      expect(result.current.map((item) => item.id)).toEqual(["local"]);
    });
  });

  it("aborts the remote lint signal when text changes", async () => {
    const signals: AbortSignal[] = [];
    const remoteLint: WritingLintFunction = async (_text, signal) => {
      if (signal) {
        signals.push(signal);
      }
      return { ok: true, value: [] };
    };
    const { rerender } = renderHook(
      ({ text }: { text: string }) =>
        useGrammarLint(text, {
          enabled: true,
          lint: async () => ({ ok: true, value: [] }),
          remoteLint,
          debounceMs: 1,
          remoteDebounceMs: 1,
        }),
      { initialProps: { text: "first sentence." } },
    );
    await waitFor(() => {
      expect(signals.length).toBe(1);
    });
    expect(signals[0]?.aborted).toBe(false);
    rerender({ text: "second sentence." });
    await waitFor(() => {
      expect(signals[0]?.aborted).toBe(true);
    });
  });
});

describe("writing-assist Sapling locale messages", () => {
  it("ships the same keys for every locale", () => {
    const base = Object.keys(WRITING_ASSIST_SAPLING_MESSAGES["en-US"]).sort();
    for (const locale of ["zh-CN", "ja-JP", "ko-KR", "ru-RU"] as const) {
      expect(Object.keys(WRITING_ASSIST_SAPLING_MESSAGES[locale]).sort()).toEqual(base);
    }
  });
});
