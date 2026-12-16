import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { IssueCard, RewriteCard } from "./WritingAssistPopover.js";
import { WritingSquiggles, type SquiggleRect } from "./GrammarSquiggle.js";
import { measureNativeSpans, type NativeAssistControl, type NativeAssistKind } from "./nativeMeasure.js";
import { replaceNativeControlSpan } from "./nativeAssist.js";
import { subscribeRewriteRequest } from "./rewriteRequestBus.js";
import type { RewriteWorkspaceTarget } from "./rewriteClient.js";
import { findSentenceRangeAt, spanContainsOffset, spanIntersects, trimSpanWhitespace } from "./textRanges.js";
import type { TextSpan, WritingIssue } from "./types.js";
import { useGrammarLint } from "./useGrammarLint.js";
import { useRewriteController, type RewriteTarget } from "./useRewriteController.js";
import { useWritingAssist } from "./useWritingAssist.js";

interface IssuePopupState {
  readonly issueId: string;
  readonly anchorRect: DOMRect;
}

interface MeasuredIssue {
  readonly issue: WritingIssue;
  readonly rects: SquiggleRect[];
}

export interface NativeWritingAssistOptions {
  readonly controlRef: RefObject<NativeAssistControl | null>;
  readonly kind: NativeAssistKind;
  /** Controlled value; omit for uncontrolled fields (read from the element). */
  readonly value?: string;
  /** False for technical/search/disabled fields. */
  readonly eligible: boolean;
  readonly workspaceTarget?: RewriteWorkspaceTarget;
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

/**
 * Grammar assist for native `<input>`/`<textarea>` controls. Lints the focused
 * prose field through the shared Harper engine, draws squiggles via a computed
 * style mirror, opens an issue popover on click, and handles the on-demand
 * rewrite shortcut while the control is focused.
 */
export function useNativeWritingAssist(options: NativeWritingAssistOptions): ReactNode {
  const { controlRef, kind, value, eligible, workspaceTarget } = options;
  const assist = useWritingAssist();
  const active = assist.enabled && eligible;
  const controlled = typeof value === "string";

  const [focused, setFocused] = useState(false);
  const [domValue, setDomValue] = useState("");
  const [issuePopup, setIssuePopup] = useState<IssuePopupState | null>(null);
  const [squiggles, setSquiggles] = useState<SquiggleRect[]>([]);
  const measuredRef = useRef<MeasuredIssue[]>([]);
  const currentValue = controlled ? value : domValue;

  useEffect(() => {
    if (!active) {
      setFocused(false);
      return;
    }
    const control = controlRef.current;
    if (!control) {
      return;
    }
    if (!controlled) {
      setDomValue(control.value);
    }
    const handleFocus = () => setFocused(true);
    const handleBlur = () => {
      setFocused(false);
      setIssuePopup(null);
    };
    control.addEventListener("focus", handleFocus);
    control.addEventListener("blur", handleBlur);
    if (document.activeElement === control) {
      setFocused(true);
    }
    return () => {
      control.removeEventListener("focus", handleFocus);
      control.removeEventListener("blur", handleBlur);
    };
  }, [active, controlRef, controlled]);

  const issues = useGrammarLint(currentValue, {
    enabled: active && focused,
    lint: assist.lint,
    remoteLint: assist.sentenceLint,
  });

  const getRewriteTarget = useCallback(
    (overrideSpan?: TextSpan, overrideAnchorRect?: DOMRect): RewriteTarget | null => {
      const control = controlRef.current;
      if (!control) {
        return null;
      }
      const text = control.value;
      const selectionStart = control.selectionStart ?? text.length;
      const selectionEnd = control.selectionEnd ?? selectionStart;
      let span: TextSpan;
      if (overrideSpan) {
        span = findSentenceRangeAt(text, overrideSpan.start);
      } else if (selectionEnd > selectionStart) {
        const trimmed = trimSpanWhitespace(text, {
          start: selectionStart,
          end: selectionEnd,
        });
        span =
          trimmed.end > trimmed.start
            ? trimmed
            : findSentenceRangeAt(text, selectionStart);
      } else {
        span = findSentenceRangeAt(text, selectionStart);
      }
      const sentence = text.slice(span.start, span.end);
      if (!sentence.trim() || span.end <= span.start) {
        return null;
      }
      const rects = measureNativeSpans(control, kind, text, [span])[0] ?? [];
      const first = rects[0];
      const anchorRect =
        overrideAnchorRect ??
        (first
          ? new DOMRect(first.left, first.top, first.width, first.height)
          : control.getBoundingClientRect());
      return { text: sentence, span, anchorRect };
    },
    [controlRef, kind],
  );

  const replaceSpan = useCallback(
    (span: TextSpan, replacement: string) => {
      const control = controlRef.current;
      if (!control) {
        return;
      }
      replaceNativeControlSpan(control, span, replacement);
    },
    [controlRef],
  );

  const {
    state: rewriteState,
    start: startRewrite,
    apply: applyRewrite,
    cancel: cancelRewrite,
  } = useRewriteController({
    enabled: active,
    rewriteAvailable: assist.rewriteAvailable,
    rewriteSentence: assist.rewriteSentence,
    adapter: { getTarget: getRewriteTarget, replaceSpan },
    ...(workspaceTarget ? { workspaceTarget } : {}),
  });

  const recomputeSquiggles = useCallback(() => {
    const control = controlRef.current;
    if (!control || !active || !focused || issues.length === 0) {
      measuredRef.current = [];
      setSquiggles((previous) => (previous.length === 0 ? previous : []));
      return;
    }
    const rectsByIssue = measureNativeSpans(
      control,
      kind,
      currentValue,
      issues.map((issue) => issue.span),
    );
    const measured = issues.map<MeasuredIssue>((issue, index) => ({
      issue,
      rects: rectsByIssue[index] ?? [],
    }));
    measuredRef.current = measured;
    setSquiggles(measured.flatMap((entry) => entry.rects));
  }, [active, controlRef, currentValue, focused, issues, kind]);

  useLayoutEffect(() => {
    recomputeSquiggles();
  }, [recomputeSquiggles]);

  useEffect(() => {
    if (!active || !focused || issues.length === 0) {
      return;
    }
    const control = controlRef.current;
    if (!control) {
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
    control.addEventListener("scroll", schedule);
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(control);
    return () => {
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      control.removeEventListener("scroll", schedule);
      observer?.disconnect();
      if (frameId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameId);
      }
    };
  }, [active, controlRef, focused, issues.length, recomputeSquiggles]);

  const latestRef = useRef({ active, issues });
  latestRef.current = { active, issues };

  useEffect(() => {
    if (!active || !focused) {
      return;
    }
    const control = controlRef.current;
    if (!control) {
      return;
    }
    const handleInput = () => {
      if (!controlled) {
        setDomValue(control.value);
      }
      setIssuePopup(null);
      cancelRewrite();
    };
    const handleClick = () => {
      const latest = latestRef.current;
      if (!latest.active) {
        setIssuePopup(null);
        return;
      }
      const selectionStart = control.selectionStart ?? control.value.length;
      const selectionEnd = control.selectionEnd ?? selectionStart;
      const match = findIssueForSelection(latest.issues, {
        start: Math.min(selectionStart, selectionEnd),
        end: Math.max(selectionStart, selectionEnd),
      });
      if (!match) {
        setIssuePopup(null);
        return;
      }
      const measured = measuredRef.current.find((entry) => entry.issue.id === match.id);
      const first = measured?.rects[0];
      const anchorRect = first
        ? new DOMRect(first.left, first.top, first.width, first.height)
        : control.getBoundingClientRect();
      setIssuePopup({ issueId: match.id, anchorRect });
    };
    control.addEventListener("input", handleInput);
    control.addEventListener("click", handleClick);
    return () => {
      control.removeEventListener("input", handleInput);
      control.removeEventListener("click", handleClick);
    };
  }, [active, cancelRewrite, controlRef, controlled, focused]);

  useEffect(() => {
    if (!active) {
      return;
    }
    return subscribeRewriteRequest(() => {
      const control = controlRef.current;
      if (!control || document.activeElement !== control) {
        return;
      }
      startRewrite();
    });
  }, [active, controlRef, startRewrite]);

  const closeIssuePopup = useCallback(() => setIssuePopup(null), []);
  const openIssue = issuePopup
    ? (issues.find((item) => item.id === issuePopup.issueId) ?? null)
    : null;

  return (
    <>
      <WritingSquiggles rects={squiggles} />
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
          onClose={closeIssuePopup}
        />
      ) : null}
      <RewriteCard state={rewriteState} onApply={applyRewrite} onClose={cancelRewrite} />
    </>
  );
}
