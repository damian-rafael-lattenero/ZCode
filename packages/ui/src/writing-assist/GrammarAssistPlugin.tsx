import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  $createRangeSelection,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";
import { IssueCard, RewriteCard } from "./WritingAssistPopover.js";
import { WritingSquiggles, type SquiggleRect } from "./GrammarSquiggle.js";
import { subscribeRewriteRequest } from "./rewriteRequestBus.js";
import type { RewriteWorkspaceTarget } from "./rewriteClient.js";
import {
  findSentenceRangeAt,
  spanContainsOffset,
  spanIntersects,
  trimSpanWhitespace,
} from "./textRanges.js";
import type { TextSpan, WritingIssue } from "./types.js";
import { useGrammarLint } from "./useGrammarLint.js";
import { useRewriteController, type RewriteTarget } from "./useRewriteController.js";
import { useWritingAssist } from "./useWritingAssist.js";

interface TextSegment {
  readonly nodeKey: string;
  readonly start: number;
  readonly end: number;
}

interface EditorTextMap {
  readonly text: string;
  readonly segments: readonly TextSegment[];
}

interface TextPoint {
  readonly nodeKey: string;
  readonly offset: number;
}

interface MeasuredIssue {
  readonly issue: WritingIssue;
  readonly rects: SquiggleRect[];
}

const MAX_BLOCK_WALK_DEPTH = 64;

function sameSegments(
  left: readonly TextSegment[],
  right: readonly TextSegment[],
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (segment, index) =>
        segment.nodeKey === right[index]?.nodeKey &&
        segment.start === right[index]?.start &&
        segment.end === right[index]?.end,
    )
  );
}

/**
 * Extract the plain text the lint engine sees plus a text-offset → Lexical
 * node map. Non-`text` TextNode subclasses (prompt mentions) are skipped and
 * paragraphs are separated by `\n` so sentence boundaries stay honest.
 */
function $extractEditorText(): EditorTextMap {
  const textNodes = $getRoot().getAllTextNodes();
  const segments: TextSegment[] = [];
  let text = "";
  let lastBlockKey: string | null = null;
  for (const node of textNodes) {
    if (node.getType() !== "text") {
      continue;
    }
    let blockKey = node.getKey();
    let cursor: LexicalNode | null = node.getParent();
    for (let depth = 0; cursor && depth < MAX_BLOCK_WALK_DEPTH; depth += 1) {
      const parent = cursor.getParent();
      if (!parent || parent.getType() === "root") {
        blockKey = cursor.getKey();
        break;
      }
      cursor = parent;
    }
    if (lastBlockKey !== null && blockKey !== lastBlockKey) {
      text += "\n";
    }
    lastBlockKey = blockKey;
    const content = node.getTextContent();
    if (!content) {
      continue;
    }
    segments.push({ nodeKey: node.getKey(), start: text.length, end: text.length + content.length });
    text += content;
  }
  return { text, segments };
}

function resolveStartPoint(
  segments: readonly TextSegment[],
  offset: number,
): TextPoint | null {
  for (const segment of segments) {
    if (offset <= segment.start) {
      return { nodeKey: segment.nodeKey, offset: 0 };
    }
    if (offset < segment.end) {
      return { nodeKey: segment.nodeKey, offset: offset - segment.start };
    }
  }
  const last = segments.at(-1);
  return last ? { nodeKey: last.nodeKey, offset: last.end - last.start } : null;
}

function resolveEndPoint(
  segments: readonly TextSegment[],
  offset: number,
): TextPoint | null {
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (!segment) {
      continue;
    }
    if (offset > segment.start && offset <= segment.end) {
      return { nodeKey: segment.nodeKey, offset: offset - segment.start };
    }
    if (offset > segment.end) {
      const next = segments[index + 1];
      if (!next || offset <= next.start) {
        return { nodeKey: segment.nodeKey, offset: segment.end - segment.start };
      }
    }
  }
  const last = segments.at(-1);
  return last ? { nodeKey: last.nodeKey, offset: last.end - last.start } : null;
}

function offsetForPoint(
  segments: readonly TextSegment[],
  nodeKey: string,
  offset: number,
): number | null {
  const segment = segments.find((item) => item.nodeKey === nodeKey);
  if (!segment) {
    return null;
  }
  const length = segment.end - segment.start;
  return segment.start + Math.max(0, Math.min(length, offset));
}

function findTextDomNode(root: Node): Text | null {
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      return child as Text;
    }
  }
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      const found = findTextDomNode(child);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

function resolveDomPoint(
  editor: LexicalEditor,
  point: TextPoint,
): { node: Text; offset: number } | null {
  const element = editor.getElementByKey(point.nodeKey);
  if (!element) {
    return null;
  }
  const textNode = findTextDomNode(element);
  if (!textNode) {
    return null;
  }
  const maxOffset = textNode.textContent?.length ?? 0;
  return { node: textNode, offset: Math.max(0, Math.min(maxOffset, point.offset)) };
}

function resolveSpanDomRange(
  editor: LexicalEditor,
  textMap: EditorTextMap,
  span: TextSpan,
): Range | null {
  const startPoint = resolveStartPoint(textMap.segments, span.start);
  const endPoint = resolveEndPoint(textMap.segments, span.end);
  const startDom = startPoint ? resolveDomPoint(editor, startPoint) : null;
  const endDom = endPoint ? resolveDomPoint(editor, endPoint) : null;
  if (!startDom || !endDom) {
    return null;
  }
  try {
    const range = document.createRange();
    range.setStart(startDom.node, startDom.offset);
    range.setEnd(endDom.node, endDom.offset);
    return range;
  } catch {
    return null;
  }
}

function measureEditorIssues(
  editor: LexicalEditor,
  textMap: EditorTextMap,
  rootElement: HTMLElement,
  issues: readonly WritingIssue[],
): MeasuredIssue[] {
  const rootRect = rootElement.getBoundingClientRect();
  return issues.map((issue) => {
    const range = resolveSpanDomRange(editor, textMap, issue.span);
    if (!range || typeof range.getClientRects !== "function") {
      return { issue, rects: [] };
    }
    const rects = Array.from(range.getClientRects())
      .filter((rect) => rect.width > 0 && rect.height > 0)
      .map((rect) => {
        const left = Math.max(rootRect.left, rect.left);
        const right = Math.min(rootRect.right, rect.right);
        return { left, top: rect.top, width: Math.max(0, right - left), height: rect.height };
      })
      .filter((rect) => rect.width > 0 && rect.height > 0);
    return { issue, rects };
  });
}

function resolveSpanAnchorRect(
  editor: LexicalEditor,
  textMap: EditorTextMap,
  span: TextSpan,
): DOMRect | null {
  const range = resolveSpanDomRange(editor, textMap, span);
  if (!range) {
    return null;
  }
  const rects =
    typeof range.getClientRects === "function" ? Array.from(range.getClientRects()) : [];
  const first = rects.find((rect) => rect.width > 0 && rect.height > 0);
  if (first) {
    return new DOMRect(first.left, first.top, first.width, first.height);
  }
  const bounds = range.getBoundingClientRect();
  return bounds.width > 0 ? new DOMRect(bounds.left, bounds.top, bounds.width, bounds.height) : null;
}

function readSelectionSpan(
  editor: LexicalEditor,
  textMap: EditorTextMap,
): TextSpan | null {
  return editor.getEditorState().read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) {
      return null;
    }
    const anchor = offsetForPoint(
      textMap.segments,
      selection.anchor.key,
      selection.anchor.offset,
    );
    const focus = offsetForPoint(
      textMap.segments,
      selection.focus.key,
      selection.focus.offset,
    );
    if (anchor === null || focus === null) {
      return null;
    }
    return { start: Math.min(anchor, focus), end: Math.max(anchor, focus) };
  });
}

function domBoundaryToTextOffset(
  editor: LexicalEditor,
  segments: readonly TextSegment[],
  node: Node,
  offset: number,
): number | null {
  for (const segment of segments) {
    const element = editor.getElementByKey(segment.nodeKey);
    if (!element) {
      continue;
    }
    const textNode = findTextDomNode(element);
    if (!textNode) {
      continue;
    }
    const length = textNode.textContent?.length ?? 0;
    if (node === textNode) {
      return segment.start + Math.max(0, Math.min(length, offset));
    }
    if (node === element) {
      return segment.start + (offset > 0 ? length : 0);
    }
  }
  return null;
}

/**
 * DOM selection is updated synchronously by the browser before the click
 * event; Lexical's editor state selection can lag behind by a tick, which made
 * clicks on a freshly underlined word miss the popover.
 */
function readDomSelectionSpan(
  editor: LexicalEditor,
  textMap: EditorTextMap,
): TextSpan | null {
  if (typeof window === "undefined") {
    return null;
  }
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) {
    return null;
  }
  const range = selection.getRangeAt(0);
  const anchor = domBoundaryToTextOffset(
    editor,
    textMap.segments,
    range.startContainer,
    range.startOffset,
  );
  const focus = domBoundaryToTextOffset(
    editor,
    textMap.segments,
    range.endContainer,
    range.endOffset,
  );
  if (anchor === null || focus === null) {
    return null;
  }
  return { start: Math.min(anchor, focus), end: Math.max(anchor, focus) };
}

function readActiveSelectionSpan(
  editor: LexicalEditor,
  textMap: EditorTextMap,
): TextSpan | null {
  return readDomSelectionSpan(editor, textMap) ?? readSelectionSpan(editor, textMap);
}

function findIssueForSelection(
  issues: readonly WritingIssue[],
  selection: TextSpan,
): WritingIssue | null {
  if (selection.end > selection.start) {
    return issues.find((issue) => spanIntersects(issue.span, selection)) ?? null;
  }
  const caret = selection.start;
  return (
    issues.find(
      (issue) =>
        spanContainsOffset(issue.span, caret) ||
        (caret > 0 && spanContainsOffset(issue.span, caret - 1)),
    ) ?? null
  );
}

export interface GrammarAssistPluginProps {
  readonly workspacePath: string;
  readonly workspaceIdentity?: string;
}

/**
 * Composer integration: underlines Harper issues over the Lexical content
 * without mutating the document, opens the issue popover on click, applies
 * fixes as one undoable Lexical edit, and serves the rewrite shortcut while
 * the composer has focus.
 */
export function GrammarAssistPlugin({
  workspacePath,
  workspaceIdentity,
}: GrammarAssistPluginProps) {
  const [editor] = useLexicalComposerContext();
  const assist = useWritingAssist();
  const [editorTextMap, setEditorTextMap] = useState<EditorTextMap>(() => ({
    text: "",
    segments: [],
  }));
  const [issuePopup, setIssuePopup] = useState<{
    readonly issueId: string;
    readonly anchorRect: DOMRect;
  } | null>(null);
  const [squiggles, setSquiggles] = useState<SquiggleRect[]>([]);
  const measuredRef = useRef<MeasuredIssue[]>([]);
  const textMapRef = useRef<EditorTextMap>(editorTextMap);

  const issues = useGrammarLint(editorTextMap.text, {
    enabled: assist.enabled,
    lint: assist.lint,
    remoteLint: assist.sentenceLint,
  });

  const getRewriteTarget = useCallback(
    (overrideSpan?: TextSpan, overrideAnchorRect?: DOMRect): RewriteTarget | null => {
      const map = textMapRef.current;
      const selection = readActiveSelectionSpan(editor, map);
      let span: TextSpan;
      if (overrideSpan) {
        span = findSentenceRangeAt(map.text, overrideSpan.start);
      } else if (selection && selection.end > selection.start) {
        const trimmed = trimSpanWhitespace(map.text, selection);
        span = trimmed.end > trimmed.start ? trimmed : findSentenceRangeAt(map.text, selection.start);
      } else {
        span = findSentenceRangeAt(map.text, selection?.start ?? map.text.length);
      }
      const text = map.text.slice(span.start, span.end);
      if (!text.trim() || span.end <= span.start) {
        return null;
      }
      const anchorRect =
        overrideAnchorRect ??
        resolveSpanAnchorRect(editor, map, span) ??
        editor.getRootElement()?.getBoundingClientRect() ??
        new DOMRect(8, 8, 0, 0);
      return { text, span, anchorRect };
    },
    [editor],
  );

  const replaceSpan = useCallback(
    (span: TextSpan, replacement: string) => {
      editor.update(
        () => {
          const map = $extractEditorText();
          const startPoint = resolveStartPoint(map.segments, span.start);
          const endPoint = resolveEndPoint(map.segments, span.end);
          if (!startPoint || !endPoint) {
            return;
          }
          const selection = $createRangeSelection();
          selection.anchor.set(startPoint.nodeKey, startPoint.offset, "text");
          selection.focus.set(endPoint.nodeKey, endPoint.offset, "text");
          $setSelection(selection);
          if (replacement) {
            selection.insertText(replacement);
          } else {
            selection.removeText();
          }
        },
        { discrete: true },
      );
    },
    [editor],
  );

  const workspaceTarget = useMemo<RewriteWorkspaceTarget | undefined>(
    () =>
      workspacePath
        ? {
            workspacePath,
            ...(workspaceIdentity ? { workspaceIdentity } : {}),
          }
        : undefined,
    [workspaceIdentity, workspacePath],
  );

  const {
    state: rewriteState,
    start: startRewrite,
    apply: applyRewrite,
    cancel: cancelRewrite,
  } = useRewriteController({
    enabled: assist.enabled,
    rewriteAvailable: assist.rewriteAvailable,
    rewriteSentence: assist.rewriteSentence,
    adapter: { getTarget: getRewriteTarget, replaceSpan },
    ...(workspaceTarget ? { workspaceTarget } : {}),
  });

  useEffect(() => {
    const update = () => {
      const nextMap = editor.getEditorState().read(() => $extractEditorText());
      const previous = textMapRef.current;
      if (
        previous.text === nextMap.text &&
        sameSegments(previous.segments, nextMap.segments)
      ) {
        return;
      }
      textMapRef.current = nextMap;
      setIssuePopup(null);
      cancelRewrite();
      setEditorTextMap(nextMap);
    };
    update();
    return editor.registerUpdateListener(() => update());
  }, [cancelRewrite, editor]);

  const recomputeSquiggles = useCallback(() => {
    const element = editor.getRootElement();
    if (!assist.enabled || issues.length === 0 || !element) {
      measuredRef.current = [];
      setSquiggles((previous) => (previous.length === 0 ? previous : []));
      return;
    }
    const measured = measureEditorIssues(
      editor,
      textMapRef.current,
      element,
      issues,
    );
    measuredRef.current = measured;
    setSquiggles(measured.flatMap((entry) => entry.rects));
  }, [assist.enabled, editor, issues]);

  useLayoutEffect(() => {
    recomputeSquiggles();
  }, [editorTextMap, recomputeSquiggles]);

  useEffect(() => {
    if (!assist.enabled || issues.length === 0) {
      return;
    }
    const element = editor.getRootElement();
    if (!element) {
      return;
    }
    let frameId: number | null = null;
    const schedule = () => {
      if (frameId !== null) {
        return;
      }
      if (typeof requestAnimationFrame !== "function") {
        recomputeSquiggles();
        return;
      }
      frameId = requestAnimationFrame(() => {
        frameId = null;
        recomputeSquiggles();
      });
    };
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    element.addEventListener("scroll", schedule);
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(element);
    return () => {
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      element.removeEventListener("scroll", schedule);
      observer?.disconnect();
      if (frameId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameId);
      }
    };
  }, [assist.enabled, editor, issues.length, recomputeSquiggles]);

  const latestRef = useRef({ issues, enabled: assist.enabled });
  latestRef.current = { issues, enabled: assist.enabled };

  useEffect(() => {
    const element = editor.getRootElement();
    if (!element) {
      return;
    }
    const handleClick = () => {
      const latest = latestRef.current;
      if (!latest.enabled) {
        setIssuePopup(null);
        return;
      }
      const selection = readActiveSelectionSpan(editor, textMapRef.current);
      const match = selection ? findIssueForSelection(latest.issues, selection) : null;
      if (!match) {
        setIssuePopup(null);
        return;
      }
      const measured = measuredRef.current.find((entry) => entry.issue.id === match.id);
      const first = measured?.rects[0];
      const anchorRect = first
        ? new DOMRect(first.left, first.top, first.width, first.height)
        : element.getBoundingClientRect();
      setIssuePopup({ issueId: match.id, anchorRect });
    };
    element.addEventListener("click", handleClick);
    return () => element.removeEventListener("click", handleClick);
  }, [editor]);

  useEffect(() => {
    if (!assist.enabled) {
      return;
    }
    return subscribeRewriteRequest(() => {
      const element = editor.getRootElement();
      if (!element) {
        return;
      }
      const activeElement = document.activeElement;
      if (!activeElement || (activeElement !== element && !element.contains(activeElement))) {
        return;
      }
      startRewrite();
    });
  }, [assist.enabled, editor, startRewrite]);

  const openIssue = issuePopup
    ? (issues.find((item) => item.id === issuePopup.issueId) ?? null)
    : null;

  return (
    <>
      <WritingSquiggles rects={squiggles} testId="writing-assist-composer-squiggles" />
      {openIssue && issuePopup ? (
        <IssueCard
          issue={openIssue}
          anchorRect={issuePopup.anchorRect}
          canImprove={assist.rewriteAvailable}
          onApplySuggestion={(suggestion) => {
            replaceSpan(openIssue.span, suggestion.text);
            setIssuePopup(null);
          }}
          onImproveSentence={() => {
            setIssuePopup(null);
            startRewrite(openIssue.span, issuePopup.anchorRect);
          }}
          onClose={() => setIssuePopup(null)}
        />
      ) : null}
      <RewriteCard state={rewriteState} onApply={applyRewrite} onClose={cancelRewrite} />
    </>
  );
}
