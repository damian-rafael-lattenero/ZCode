import type { SquiggleRect } from "./GrammarSquiggle.js";
import type { TextSpan } from "./types.js";

export type NativeAssistControl = HTMLInputElement | HTMLTextAreaElement;
export type NativeAssistKind = "input" | "textarea";

function parsePixels(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function setMirrorFontStyles(mirror: HTMLDivElement, computed: CSSStyleDeclaration): void {
  mirror.style.fontFamily = computed.fontFamily;
  mirror.style.fontSize = computed.fontSize;
  mirror.style.fontWeight = computed.fontWeight;
  mirror.style.fontStyle = computed.fontStyle;
  mirror.style.fontVariant = computed.fontVariant;
  mirror.style.letterSpacing = computed.letterSpacing;
  mirror.style.wordSpacing = computed.wordSpacing;
  mirror.style.lineHeight = computed.lineHeight;
  mirror.style.textTransform = computed.textTransform;
  mirror.style.direction = computed.direction;
}

/**
 * Measure where spans of a native input/textarea value land on screen. Uses a
 * hidden mirror with the control's computed typography; a multi-line textarea
 * mirrors its content width so wrapping matches. Returns viewport-relative line
 * boxes clipped to the control's border box.
 */
export function measureNativeSpans(
  control: NativeAssistControl,
  kind: NativeAssistKind,
  text: string,
  spans: readonly TextSpan[],
): SquiggleRect[][] {
  const empty = spans.map(() => [] as SquiggleRect[]);
  if (typeof document === "undefined" || spans.length === 0 || text.length === 0) {
    return empty;
  }
  const computed = window.getComputedStyle(control);
  const paddingLeft = parsePixels(computed.paddingLeft);
  const paddingRight = parsePixels(computed.paddingRight);
  const paddingTop = parsePixels(computed.paddingTop);
  const paddingBottom = parsePixels(computed.paddingBottom);
  const borderLeft = parsePixels(computed.borderLeftWidth);
  const borderRight = parsePixels(computed.borderRightWidth);
  const borderTop = parsePixels(computed.borderTopWidth);
  const borderBottom = parsePixels(computed.borderBottomWidth);
  const parsedLineHeight = parsePixels(computed.lineHeight);
  const fontSize = parsePixels(computed.fontSize) || 14;
  const fallbackLineHeight = parsedLineHeight > 0 ? parsedLineHeight : fontSize * 1.4;

  const mirror = document.createElement("div");
  mirror.setAttribute("aria-hidden", "true");
  mirror.style.position = "fixed";
  mirror.style.left = "0";
  mirror.style.top = "0";
  mirror.style.visibility = "hidden";
  mirror.style.pointerEvents = "none";
  mirror.style.zIndex = "-1";
  mirror.style.margin = "0";
  mirror.style.padding = "0";
  mirror.style.border = "0";
  mirror.style.boxSizing = "content-box";
  mirror.style.whiteSpace = kind === "textarea" ? "pre-wrap" : "pre";
  mirror.style.overflowWrap = "break-word";
  mirror.style.wordBreak = "break-word";
  if (kind === "textarea") {
    const contentWidth = Math.max(1, control.clientWidth - paddingLeft - paddingRight);
    mirror.style.width = `${contentWidth}px`;
  } else {
    mirror.style.width = "max-content";
  }
  setMirrorFontStyles(mirror, computed);
  mirror.appendChild(document.createTextNode(text));
  document.body.appendChild(mirror);

  try {
    const textNode = mirror.firstChild;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) {
      return empty;
    }
    const mirrorRect = mirror.getBoundingClientRect();
    const controlRect = control.getBoundingClientRect();
    const contentLeft = controlRect.left + borderLeft + paddingLeft - control.scrollLeft;
    const contentTop = controlRect.top + borderTop + paddingTop - control.scrollTop;
    const contentHeight = control.clientHeight - paddingTop - paddingBottom;
    const clipLeft = controlRect.left + borderLeft;
    const clipRight = controlRect.right - borderRight;
    const clipTop = controlRect.top + borderTop;
    const clipBottom = controlRect.bottom - borderBottom;

    return spans.map((span) => {
      const start = Math.max(0, Math.min(text.length, Math.floor(span.start)));
      const end = Math.max(start, Math.min(text.length, Math.floor(span.end)));
      if (end <= start) {
        return [];
      }
      const range = document.createRange();
      range.setStart(textNode, start);
      range.setEnd(textNode, end);
      const rawRects =
        typeof range.getClientRects === "function" ? Array.from(range.getClientRects()) : [];
      const mapped: SquiggleRect[] = [];
      for (const raw of rawRects) {
        if (!raw || raw.width <= 0) {
          continue;
        }
        const height = raw.height > 0 ? raw.height : fallbackLineHeight;
        const left = contentLeft + (raw.left - mirrorRect.left);
        const top =
          kind === "input"
            ? controlRect.top +
              borderTop +
              paddingTop +
              Math.max(0, (contentHeight - height) / 2)
            : contentTop + (raw.top - mirrorRect.top);
        const clippedLeft = Math.max(clipLeft, left);
        const clippedRight = Math.min(clipRight, left + raw.width);
        const clippedTop = Math.max(clipTop, top);
        const clippedBottom = Math.min(clipBottom, top + height);
        if (clippedRight > clippedLeft && clippedBottom > clippedTop) {
          mapped.push({
            left: clippedLeft,
            top: clippedTop,
            width: clippedRight - clippedLeft,
            height: clippedBottom - clippedTop,
          });
        }
      }
      return mapped;
    });
  } finally {
    mirror.remove();
  }
}
