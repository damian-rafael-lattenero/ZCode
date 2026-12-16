import type { NativeAssistControl } from "./nativeMeasure.js";
import type { TextSpan } from "./types.js";

export interface NativeAssistEligibility {
  readonly kind: "input" | "textarea";
  readonly type?: string;
  readonly disabled?: boolean;
  readonly readOnly?: boolean;
  readonly spellCheck?: boolean | "default" | "true" | "false";
  readonly grammarCheck?: unknown;
}

const ASSISTED_INPUT_TYPES = new Set(["text"]);

/**
 * Decide whether a native control is a prose surface. Technical, search,
 * credential, password, disabled and read-only fields opt out deterministically.
 */
export function shouldAssistNativeControl(eligibility: NativeAssistEligibility): boolean {
  if (eligibility.disabled || eligibility.readOnly) {
    return false;
  }
  if (eligibility.spellCheck === false) {
    return false;
  }
  if (eligibility.grammarCheck === "off") {
    return false;
  }
  if (eligibility.kind === "textarea") {
    return true;
  }
  const inputType = (eligibility.type ?? "text").trim().toLowerCase();
  return ASSISTED_INPUT_TYPES.has(inputType || "text");
}

/**
 * Replace a span inside a native input/textarea. `insertText` keeps the edit on
 * the native undo stack and triggers a real input event so React onChange sees
 * the new value; the setter+event fallback covers test/jsdom environments.
 */
export function replaceNativeControlSpan(
  control: NativeAssistControl,
  span: TextSpan,
  replacement: string,
): void {
  const text = control.value;
  const start = Math.max(0, Math.min(text.length, Math.floor(span.start)));
  const end = Math.max(start, Math.min(text.length, Math.floor(span.end)));
  control.focus();
  try {
    control.setSelectionRange(start, end);
  } catch {
    // Some input types do not expose a text selection; fall through to the value fallback.
  }
  let applied = false;
  if (typeof document.execCommand === "function") {
    try {
      applied = document.execCommand("insertText", false, replacement);
    } catch {
      applied = false;
    }
  }
  if (applied) {
    const caret = start + replacement.length;
    try {
      control.setSelectionRange(caret, caret);
    } catch {
      // Selection support is optional for the assisted types; ignore.
    }
    return;
  }
  const next = `${text.slice(0, start)}${replacement}${text.slice(end)}`;
  const prototype =
    control instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  if (setter) {
    setter.call(control, next);
  } else {
    control.value = next;
  }
  control.dispatchEvent(new Event("input", { bubbles: true }));
  const caret = start + replacement.length;
  try {
    control.setSelectionRange(caret, caret);
  } catch {
    // Selection support is optional for the assisted types; ignore.
  }
}
