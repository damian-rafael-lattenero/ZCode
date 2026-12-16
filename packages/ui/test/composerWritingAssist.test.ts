// @vitest-environment jsdom

import { useEffect, useMemo } from "react";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "./fork-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getRoot,
  $setSelection,
  type LexicalEditor,
} from "lexical";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { GrammarAssistPlugin } from "@/writing-assist/GrammarAssistPlugin.js";
import type { WritingAssistResult, WritingIssue } from "@/writing-assist/types.js";
import type { WritingLintFunction } from "@/writing-assist/useGrammarLint.js";
import {
  WritingAssistContext,
  type WritingAssistValue,
} from "@/writing-assist/useWritingAssist.js";

afterEach(cleanup);

const TEH_ISSUE: WritingIssue = {
  id: "8:11:typo",
  span: { start: 8, end: 11 },
  category: "typo",
  message: "Did you mean the definite article?",
  suggestions: [{ text: "the" }],
};

function CaptureEditorPlugin({
  onEditor,
}: {
  onEditor: (editor: LexicalEditor) => void;
}) {
  const [editor] = useLexicalComposerContext();
  useEffect(() => {
    onEditor(editor);
  }, [editor, onEditor]);
  return null;
}

async function settle(ms = 320): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function ComposerHarness({ lint }: { lint: WritingLintFunction }) {
  const assist = useMemo<WritingAssistValue>(
    () => ({
      enabled: true,
      rewriteAvailable: false,
      lint,
      sentenceLint: null,
      rewriteSentence: async () => ({ ok: true, value: [] }),
    }),
    [lint],
  );
  return createElement(
    ZCodeIntlProvider,
    { initialLocale: "en-US" },
    createElement(
      WritingAssistContext.Provider,
      { value: assist },
      createElement(
        LexicalComposer,
        {
          initialConfig: {
            namespace: "writing-assist-test",
            onError: (error: Error) => {
              throw error;
            },
          },
        },
        createElement(PlainTextPlugin, {
          contentEditable: createElement(ContentEditable, {
            className: "outline-none",
            placeholder: null,
            "aria-label": "composer",
          }),
          ErrorBoundary: ({ children }: { children: React.ReactNode }) =>
            createElement("div", null, children),
          placeholder: null,
        }),
        createElement(CaptureEditorPlugin, {
          onEditor: (editor: LexicalEditor) => {
            capturedEditor = editor;
          },
        }),
        createElement(GrammarAssistPlugin, { workspacePath: "/tmp/workspace" }),
      ),
    ),
  );
}

let capturedEditor: LexicalEditor | null = null;

function seedEditor(editor: LexicalEditor, text: string): void {
  act(() => {
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        const paragraph = $createParagraphNode();
        paragraph.append($createTextNode(text));
        root.append(paragraph);
      },
      { discrete: true },
    );
  });
}

function placeCaret(editor: LexicalEditor, offset: number): void {
  act(() => {
    editor.update(
      () => {
        const textNode = $getRoot().getAllTextNodes()[0];
        if (!textNode) {
          return;
        }
        const selection = $createRangeSelection();
        selection.anchor.set(textNode.getKey(), offset, "text");
        selection.focus.set(textNode.getKey(), offset, "text");
        $setSelection(selection);
      },
      { discrete: true },
    );
  });
}

function editorText(editor: LexicalEditor): string {
  return editor.getEditorState().read(() => $getRoot().getTextContent());
}

describe("writing-assist composer plugin", () => {
  it("opens an issue popover on click and applies a fix as a Lexical edit", async () => {
    capturedEditor = null;
    const lint = vi.fn(
      async (text: string): Promise<WritingAssistResult<WritingIssue[]>> => ({
        ok: true,
        value: text === "This is teh test." ? [TEH_ISSUE] : [],
      }),
    );
    const { container } = render(createElement(ComposerHarness, { lint }));
    await waitFor(() => {
      expect(capturedEditor).not.toBeNull();
    });
    const editor = capturedEditor!;
    seedEditor(editor, "This is teh test.");
    await settle();
    expect(lint.mock.calls[0]?.[0]).toBe("This is teh test.");

    placeCaret(editor, 9);
    const contentEditable = container.querySelector('[contenteditable="true"]');
    expect(contentEditable).not.toBeNull();
    act(() => {
      contentEditable!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const suggestion = await waitFor(() =>
      screen.getByTestId("writing-assist-suggestion"),
    );
    fireEvent.click(suggestion);
    await waitFor(() => {
      expect(editorText(editor)).toBe("This is the test.");
    });
    const issuePopover = document.querySelector('[data-testid="writing-assist-issue-popover"]');
    expect(issuePopover).toBeNull();
    expect(editor.getEditorState().read(() => $getRoot().getAllTextNodes().length)).toBeGreaterThan(0);
  });
});
