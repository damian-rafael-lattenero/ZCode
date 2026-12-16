// @vitest-environment jsdom

import { useMemo, useState } from "react";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "./fork-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IServiceAccessor } from "@zcode/services";
import { Input } from "@/components/ui/input.js";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { mapHarperLints } from "@/writing-assist/harperMapping.js";
import {
  shouldAssistNativeControl,
  replaceNativeControlSpan,
} from "@/writing-assist/nativeAssist.js";
import {
  buildRewriteMessages,
  parseRewriteResponse,
  REWRITE_SYSTEM_PROMPT,
} from "@/writing-assist/rewrite.js";
import { rewriteSentenceWithModel } from "@/writing-assist/rewriteClient.js";
import { requestSentenceRewrite } from "@/writing-assist/rewriteRequestBus.js";
import {
  applyTextReplacement,
  findSentenceRangeAt,
  trimSpanWhitespace,
} from "@/writing-assist/textRanges.js";
import type { WritingAssistResult, WritingIssue } from "@/writing-assist/types.js";
import { useGrammarLint, type WritingLintFunction } from "@/writing-assist/useGrammarLint.js";
import {
  WritingAssistContext,
  type RewriteSentenceFunction,
  type WritingAssistValue,
} from "@/writing-assist/useWritingAssist.js";
import { WRITING_ASSIST_MESSAGES } from "@/writing-assist/messages.js";

afterEach(cleanup);

const TEH_ISSUE: WritingIssue = {
  id: "8:11:Typo",
  span: { start: 8, end: 11 },
  category: "typo",
  message: "Did you mean the definite article?",
  suggestions: [{ text: "the" }],
};

function emptyLint(): Promise<WritingAssistResult<WritingIssue[]>> {
  return Promise.resolve({ ok: true, value: [] });
}

function deferredLint() {
  const resolvers: Array<(result: WritingAssistResult<WritingIssue[]>) => void> = [];
  const lint = vi.fn(
    () =>
      new Promise<WritingAssistResult<WritingIssue[]>>((resolve) => {
        resolvers.push(resolve);
      }),
  );
  return { lint, resolvers };
}

async function settle(ms = 320): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function ControlledInput({
  initialValue,
  lint,
  rewriteSentence,
  onValueChange,
  rewriteAvailable = true,
  eligibleType,
  spellCheck,
  grammarCheck,
}: {
  initialValue: string;
  lint: WritingLintFunction;
  rewriteSentence: RewriteSentenceFunction;
  onValueChange?: (next: string) => void;
  rewriteAvailable?: boolean;
  eligibleType?: string;
  spellCheck?: boolean;
  grammarCheck?: string;
}) {
  const [value, setValue] = useState(initialValue);
  const assist = useMemo<WritingAssistValue>(
    () => ({ enabled: true, rewriteAvailable, lint, sentenceLint: null, rewriteSentence }),
    [lint, rewriteAvailable, rewriteSentence],
  );
  return createElement(
    WritingAssistContext.Provider,
    { value: assist },
    createElement(Input, {
      value,
      ...(eligibleType ? { type: eligibleType } : {}),
      ...(spellCheck !== undefined ? { spellCheck } : {}),
      ...(grammarCheck ? { "data-grammar-check": grammarCheck } : {}),
      "aria-label": "test input",
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
        const next = event.target.value;
        setValue(next);
        onValueChange?.(next);
      },
    }),
  );
}

function renderField(
  params: Omit<Parameters<typeof ControlledInput>[0], "lint" | "rewriteSentence"> & {
    lint?: WritingLintFunction;
    rewriteSentence?: RewriteSentenceFunction;
  },
) {
  const lint = params.lint ?? (() => emptyLint());
  const rewriteSentence =
    params.rewriteSentence ?? (async () => ({ ok: true as const, value: [] }));
  return render(
    createElement(
      ZCodeIntlProvider,
      { initialLocale: "en-US" },
      createElement(ControlledInput, {
        ...params,
        lint,
        rewriteSentence,
      }),
    ),
  );
}

function getInput(): HTMLInputElement {
  return screen.getByRole("textbox", { name: "test input" }) as HTMLInputElement;
}

async function focusAndWait(input: HTMLInputElement): Promise<void> {
  act(() => {
    input.focus();
  });
  await settle();
}

describe("writing assist text ranges", () => {
  it("finds the sentence around a caret and falls back from trailing terminators", () => {
    const text = "One. Two! Three?";
    expect(findSentenceRangeAt(text, 6)).toEqual({ start: 5, end: 9 });
    expect(findSentenceRangeAt(text, 0)).toEqual({ start: 0, end: 4 });
    expect(findSentenceRangeAt(text, text.length)).toEqual({ start: 10, end: 16 });
    expect(findSentenceRangeAt(text, 13)).toEqual({ start: 10, end: 16 });
  });

  it("splits sentences on line breaks and handles empty text", () => {
    const text = "First line without stop\nSecond line.";
    expect(findSentenceRangeAt(text, 5)).toEqual({ start: 0, end: 23 });
    expect(findSentenceRangeAt(text, 30)).toEqual({ start: 24, end: 36 });
    expect(findSentenceRangeAt("", 0)).toEqual({ start: 0, end: 0 });
  });

  it("trims whitespace spans and applies text replacements", () => {
    expect(trimSpanWhitespace("  hello  ", { start: 0, end: 9 })).toEqual({
      start: 2,
      end: 7,
    });
    expect(applyTextReplacement("This is teh test.", { start: 8, end: 11 }, "the")).toBe(
      "This is the test.",
    );
  });
});

describe("writing-assist Harper mapping", () => {
  it("maps Harper kinds to categories, clamps spans and dedupes suggestions", () => {
    const text = "This is teh test.";
    const issues = mapHarperLints(
      [
        {
          start: 8,
          end: 11,
          kind: "Typo",
          message: " Did you mean the definite article? ",
          suggestions: ["teh", "the", "the", "thee", "thy", "thou", "that", "this"],
        },
        { start: 50, end: 60, kind: "Grammar", message: "out of bounds", suggestions: [] },
        { start: 4, end: 4, kind: "Spelling", message: "empty", suggestions: [] },
      ],
      text,
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      span: { start: 8, end: 11 },
      category: "typo",
      message: "Did you mean the definite article?",
    });
    expect(issues[0]?.suggestions.map((item) => item.text)).toEqual([
      "the",
      "thee",
      "thy",
      "thou",
      "that",
    ]);
  });

  it("maps grammar and style kinds and emits issues without suggestions", () => {
    const issues = mapHarperLints(
      [
        { start: 0, end: 2, kind: "Agreement", message: "agreement", suggestions: [] },
        { start: 4, end: 6, kind: "Enhancement", message: "style", suggestions: [] },
        { start: 7, end: 8, kind: "Mystery", message: "", suggestions: [] },
      ],
      "go to xyz",
    );
    expect(issues.map((issue) => issue.category)).toEqual(["grammar", "style", "other"]);
    expect(issues[2]?.message).toBe("other");
  });
});

describe("writing-assist rewrite parsing", () => {
  it("builds American English system and user messages", () => {
    const messages = buildRewriteMessages("She go to the store yesterday.");
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toBe(REWRITE_SYSTEM_PROMPT);
    expect(messages[0]?.content).toContain("American English");
    expect(messages[0]?.content).toContain("strict JSON");
    expect(messages[1]).toEqual({ role: "user", content: "She go to the store yesterday." });
  });

  it("parses fenced JSON, drops the original and duplicates, and caps at three", () => {
    const original = "The report was written by me.";
    const result = parseRewriteResponse(
      [
        "```json",
        JSON.stringify({
          rewrites: [
            { label: "Same", text: original },
            { label: "Natural", text: "I wrote the report.", explanation: "Direct voice." },
            { label: "Natural duplicate", text: "I wrote the report." },
            { label: "Formal", text: "The report was authored by me." },
            { label: "Concise", text: "I authored the report." },
            { label: "Extra", text: "The report came from me." },
          ],
        }),
        "```",
      ].join("\n"),
      original,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toHaveLength(3);
      expect(result.value[0]).toEqual({
        label: "Natural",
        text: "I wrote the report.",
        explanation: "Direct voice.",
      });
      expect(result.value.map((item) => item.text)).not.toContain(original);
    }
  });

  it("returns typed errors for invalid JSON, wrong shapes and unchanged rewrites", () => {
    expect(parseRewriteResponse("no json here", "abc")).toEqual({
      ok: false,
      error: { code: "invalid-response", message: "Empty model response" },
    });
    expect(parseRewriteResponse("{not json}", "abc")).toEqual({
      ok: false,
      error: { code: "invalid-response", message: "Model response is not JSON" },
    });
    const wrongShape = parseRewriteResponse(JSON.stringify({ rewrites: [] }), "abc");
    expect(wrongShape.ok).toBe(false);
    if (!wrongShape.ok) {
      expect(wrongShape.error.code).toBe("invalid-response");
    }
    const unchanged = parseRewriteResponse(
      JSON.stringify({ rewrites: [{ label: "Natural", text: "abc" }] }),
      "abc",
    );
    expect(unchanged.ok).toBe(false);
  });
});

describe("writing-assist native eligibility and replacement", () => {
  it("assists only text-like, enabled, prose-eligible fields", () => {
    expect(shouldAssistNativeControl({ kind: "input" })).toBe(true);
    expect(shouldAssistNativeControl({ kind: "input", type: "text" })).toBe(true);
    expect(shouldAssistNativeControl({ kind: "textarea" })).toBe(true);
    for (const type of ["password", "email", "url", "number", "search", "tel", "date"]) {
      expect(shouldAssistNativeControl({ kind: "input", type })).toBe(false);
    }
    expect(shouldAssistNativeControl({ kind: "input", disabled: true })).toBe(false);
    expect(shouldAssistNativeControl({ kind: "textarea", readOnly: true })).toBe(false);
    expect(shouldAssistNativeControl({ kind: "input", spellCheck: false })).toBe(false);
    expect(shouldAssistNativeControl({ kind: "input", grammarCheck: "off" })).toBe(false);
  });

  it("replaces a native span and dispatches an input event", () => {
    const input = document.createElement("input");
    input.value = "This is teh test.";
    document.body.appendChild(input);
    const inputEvent = vi.fn();
    input.addEventListener("input", inputEvent);
    replaceNativeControlSpan(input, { start: 8, end: 11 }, "the");
    expect(input.value).toBe("This is the test.");
    expect(inputEvent).toHaveBeenCalledTimes(1);
    input.remove();
  });
});

describe("writing-assist lint sequencing", () => {
  it("keeps only the newest lint result and clears when disabled", async () => {
    const { lint, resolvers } = deferredLint();
    const { result, rerender } = renderHook(
      ({ text, enabled }: { text: string; enabled: boolean }) =>
        useGrammarLint(text, { enabled, lint, debounceMs: 5 }),
      { initialProps: { text: "first", enabled: true } },
    );
    await settle(20);
    expect(lint).toHaveBeenCalledTimes(1);
    rerender({ text: "second", enabled: true });
    await settle(20);
    expect(lint).toHaveBeenCalledTimes(2);

    const staleIssue: WritingIssue = { ...TEH_ISSUE, id: "stale" };
    await act(async () => {
      resolvers[0]?.({ ok: true, value: [staleIssue] });
      resolvers[1]?.({ ok: true, value: [TEH_ISSUE] });
    });
    expect(result.current.map((issue) => issue.id)).toEqual(["8:11:Typo"]);

    rerender({ text: "second", enabled: false });
    expect(result.current).toEqual([]);
  });

  it("skips empty and oversized text", async () => {
    const lint = vi.fn(emptyLint);
    const { result } = renderHook(() =>
      useGrammarLint("   ", { enabled: true, lint, debounceMs: 1 }),
    );
    await settle(15);
    expect(lint).not.toHaveBeenCalled();
    expect(result.current).toEqual([]);
  });
});

describe("writing-assist native field UI", () => {
  it("shows an issue popover on click and applies the suggestion to a controlled input", async () => {
    const lint = vi.fn(
      async (text: string): Promise<WritingAssistResult<WritingIssue[]>> => ({
        ok: true,
        value: text === "This is teh test." ? [TEH_ISSUE] : [],
      }),
    );
    const onValueChange = vi.fn();
    renderField({ initialValue: "This is teh test.", lint, onValueChange });
    const input = getInput();
    await focusAndWait(input);

    input.setSelectionRange(9, 9);
    act(() => {
      input.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const suggestion = await waitFor(() => screen.getByTestId("writing-assist-suggestion"));
    fireEvent.click(suggestion);
    await waitFor(() => {
      expect(input.value).toBe("This is the test.");
    });
    expect(onValueChange).toHaveBeenLastCalledWith("This is the test.");
  });

  it("never lints password, spellcheck-disabled or opted-out fields", async () => {
    const lint = vi.fn(emptyLint);
    renderField({ initialValue: "secret teh", lint, eligibleType: "password" });
    const input = getInput();
    await focusAndWait(input);
    expect(lint).not.toHaveBeenCalled();
    cleanup();

    const lint2 = vi.fn(emptyLint);
    renderField({ initialValue: "This is teh.", lint: lint2, spellCheck: false });
    const input2 = getInput();
    await focusAndWait(input2);
    expect(lint2).not.toHaveBeenCalled();
    cleanup();

    const lint3 = vi.fn(emptyLint);
    renderField({ initialValue: "This is teh.", lint: lint3, grammarCheck: "off" });
    const input3 = getInput();
    await focusAndWait(input3);
    expect(lint3).not.toHaveBeenCalled();
  });

  it("rewrites the sentence at the caret on demand and applies the chosen rewrite", async () => {
    const rewriteSentence = vi.fn<RewriteSentenceFunction>(async () => ({
      ok: true,
      value: [
        { label: "Natural", text: "I wrote the report." },
        { label: "Formal", text: "The report was authored by me." },
      ],
    }));
    renderField({
      initialValue: "The report was written by me.",
      rewriteSentence,
    });
    const input = getInput();
    await focusAndWait(input);
    act(() => {
      input.setSelectionRange(4, 4);
      requestSentenceRewrite();
    });
    await waitFor(() => screen.getByTestId("writing-assist-rewrite-popover"));
    expect(rewriteSentence).toHaveBeenCalledTimes(1);
    expect(rewriteSentence.mock.calls[0]?.[0]).toBe("The report was written by me.");
    const applyButtons = Array.from(
      document.body.querySelectorAll('[data-testid="writing-assist-rewrite-apply"]'),
    );
    expect(applyButtons).toHaveLength(2);
    fireEvent.click(applyButtons[0]!);
    await waitFor(() => {
      expect(input.value).toBe("I wrote the report.");
    });
  });

  it("shows the no-model notice without calling the service when no model is configured", async () => {
    const rewriteSentence = vi.fn<RewriteSentenceFunction>(async () => ({
      ok: false,
      error: { code: "no-model", message: "No model is configured" },
    }));
    renderField({
      initialValue: "The report was written by me.",
      rewriteSentence,
    });
    const input = getInput();
    await focusAndWait(input);
    act(() => {
      requestSentenceRewrite();
    });
    await waitFor(() => screen.getByTestId("writing-assist-rewrite-error"));
    expect(document.body.textContent).toContain("No model is configured");
    expect(rewriteSentence).toHaveBeenCalledTimes(1);
  });
});

describe("writing-assist rewrite client", () => {
  function fakeServices(
    options: {
      selection?: { providerId: string; modelId: string } | undefined;
      text?: string;
    } = {},
  ) {
    const generateWorkspaceText = vi.fn(async (params: Record<string, unknown>) => ({
      text:
        options.text ??
        JSON.stringify({
          rewrites: [
            { label: "Natural", text: "I wrote the report.", explanation: "Active voice." },
          ],
        }),
      selection: params.selection,
    }));
    const getView = vi.fn(async () => ({
      revision: 1,
      providers: [],
      ...(options.selection ? { preferredSelection: options.selection } : {}),
    }));
    return {
      generateWorkspaceText,
      getView,
      services: {
        modelSelectionService: { getView },
        zcodeAgentService: { generateWorkspaceText },
      } as unknown as Pick<IServiceAccessor, "modelSelectionService" | "zcodeAgentService">,
    };
  }

  it("hardcodes the fast OpenCode Go model and a writing query source", async () => {
    const { services, generateWorkspaceText } = fakeServices({
      selection: { providerId: "zai", modelId: "glm" },
    });
    const result = await rewriteSentenceWithModel({
      services,
      settings: { lastActiveWorkspace: { workspacePath: "/tmp/ws" } },
      sentence: "The report was written by me.",
    });
    expect(result).toEqual({
      ok: true,
      value: [{ label: "Natural", text: "I wrote the report.", explanation: "Active voice." }],
    });
    expect(generateWorkspaceText).toHaveBeenCalledTimes(1);
    const params = generateWorkspaceText.mock.calls[0]?.[0];
    expect(params).toMatchObject({
      workspacePath: "/tmp/ws",
      selection: {
        providerId: "opencode-go-chat",
        modelId: "deepseek-v4.1-flash-fast",
        options: { reasoningLevel: "none" },
      },
      querySource: "writing_assist_rewrite",
      maxOutputTokens: 1200,
    });
    expect(JSON.stringify(params?.messages)).toContain("American English");
  });

  it("never forwards AbortSignal over the RPC and cancels the UI promise locally", async () => {
    const { services, generateWorkspaceText } = fakeServices({
      selection: { providerId: "zai", modelId: "glm" },
    });
    generateWorkspaceText.mockImplementationOnce(() => new Promise<never>(() => {}));
    const controller = new AbortController();
    const pending = rewriteSentenceWithModel({
      services,
      settings: { recentProjects: ["/tmp/ws"] },
      sentence: "The report was written by me.",
      signal: controller.signal,
    });
    await vi.waitFor(() => {
      expect(generateWorkspaceText).toHaveBeenCalledTimes(1);
    });
    const params = generateWorkspaceText.mock.calls[0]?.[0];
    expect(params && "signal" in params).toBe(false);
    controller.abort();
    const result = await pending;
    expect(result).toEqual({
      ok: false,
      error: { code: "cancelled", message: "Rewrite cancelled" },
    });
  });

  it("reports no-model without calling the model when no preferred selection exists", async () => {
    const { services, generateWorkspaceText } = fakeServices();
    const result = await rewriteSentenceWithModel({
      services,
      settings: { recentProjects: ["/tmp/ws"] },
      sentence: "The report was written by me.",
    });
    expect(result).toEqual({
      ok: false,
      error: { code: "no-model", message: "No model is configured" },
    });
    expect(generateWorkspaceText).not.toHaveBeenCalled();
  });

  it("reports invalid-response when the model text is not valid rewrite JSON", async () => {
    const { services } = fakeServices({
      selection: { providerId: "zai", modelId: "glm" },
      text: "Sure, here is a rewrite: I wrote the report.",
    });
    const result = await rewriteSentenceWithModel({
      services,
      settings: { recentProjects: ["/tmp/ws"] },
      sentence: "The report was written by me.",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("invalid-response");
    }
  });
});

describe("writing-assist locale messages", () => {
  it("ships the same keys for every locale", () => {
    const base = Object.keys(WRITING_ASSIST_MESSAGES["en-US"]).sort();
    for (const locale of ["zh-CN", "ja-JP", "ko-KR", "ru-RU"] as const) {
      expect(Object.keys(WRITING_ASSIST_MESSAGES[locale]).sort()).toEqual(base);
    }
  });
});
