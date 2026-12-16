import { createPortal } from "react-dom";

export interface SquiggleRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const SQUIGGLE_BACKGROUND_IMAGE =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='6' height='3' viewBox='0 0 6 3'%3E%3Cpath d='M0 2.2 Q1.5 0.4 3 2.2 T6 2.2' fill='none' stroke='%23d97706' stroke-width='1' stroke-linecap='round'/%3E%3C/svg%3E\")";

/**
 * Viewport-fixed squiggle underlines rendered as a portal so no field layout
 * changes are needed. The layer never receives pointer events.
 */
export function WritingSquiggles({
  rects,
  testId = "writing-assist-squiggles",
}: {
  rects: readonly SquiggleRect[];
  testId?: string;
}) {
  if (typeof document === "undefined" || rects.length === 0) {
    return null;
  }
  return createPortal(
    <div aria-hidden="true" className="pointer-events-none" data-testid={testId}>
      {rects.map((rect, index) => (
        <span
          key={`${index}:${rect.left}:${rect.top}`}
          data-writing-assist-squiggle="true"
          style={{
            position: "fixed",
            left: `${rect.left}px`,
            top: `${rect.top}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`,
            pointerEvents: "none",
            zIndex: 55,
            backgroundImage: SQUIGGLE_BACKGROUND_IMAGE,
            backgroundRepeat: "repeat-x",
            backgroundPosition: "left bottom",
            backgroundSize: "6px 3px",
          }}
        />
      ))}
    </div>,
    document.body,
  );
}
