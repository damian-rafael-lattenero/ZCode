// @vitest-environment jsdom

import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "./fork-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TID_V4_TIMELINE_BACKGROUND_TURN } from "@zcode/shared/test-ids";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import {
  shouldShowTimelineBackgroundTurn,
  TimelineBackgroundTurnButton,
} from "@/ToolCallBlocks/ToolBackgroundButton.js";

afterEach(() => {
  cleanup();
});

function renderButton(onClick: () => void) {
  return render(
    createElement(
      ZCodeIntlProvider,
      { initialLocale: "en-US" },
      createElement(TimelineBackgroundTurnButton, { onClick }),
    ),
  );
}

describe("whole-turn Go to background pill", () => {
  it("renders immediately with the exact label and timeline test id", () => {
    renderButton(() => {});
    const button = screen.getByTestId(TID_V4_TIMELINE_BACKGROUND_TURN);
    expect(button.textContent).toContain("Go to background");
  });

  it("hands the click to the host handler", () => {
    const onClick = vi.fn();
    renderButton(onClick);
    fireEvent.click(screen.getByTestId(TID_V4_TIMELINE_BACKGROUND_TURN));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("requires both the projected primaryTurn fact and a handler", () => {
    const handler = () => {};
    expect(shouldShowTimelineBackgroundTurn(true, handler)).toBe(true);
    expect(shouldShowTimelineBackgroundTurn(false, handler)).toBe(false);
    expect(shouldShowTimelineBackgroundTurn(true, undefined)).toBe(false);
    expect(shouldShowTimelineBackgroundTurn(false, undefined)).toBe(false);
  });
});
