// FORK CHANGE (writing-assist, 2026-12-16): prose textareas mount the shared
// American English grammar assist layer (docs/chat/composer-writing-assist.md).
import * as React from "react";

import { cn } from "../lib/utils.js";
import { useNativeWritingAssist } from "../../writing-assist/GrammarAssistField.js";
import { shouldAssistNativeControl } from "../../writing-assist/nativeAssist.js";
import { useMergedRef } from "../../writing-assist/useMergedRef.js";

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<"textarea">>(
  function Textarea({ className, disabled, readOnly, spellCheck, ...props }, ref) {
    const controlRef = React.useRef<HTMLTextAreaElement>(null);
    const mergedRef = useMergedRef(ref, controlRef);
    const eligible = shouldAssistNativeControl({
      kind: "textarea",
      ...(disabled ? { disabled } : {}),
      ...(readOnly ? { readOnly } : {}),
      ...(spellCheck !== undefined ? { spellCheck } : {}),
      grammarCheck: (props as { readonly "data-grammar-check"?: unknown })[
        "data-grammar-check"
      ],
    });
    const assist = useNativeWritingAssist({
      controlRef,
      kind: "textarea",
      ...(typeof props.value === "string" ? { value: props.value } : {}),
      eligible,
    });
    return (
      <>
        <textarea
          ref={mergedRef}
          data-slot="textarea"
          disabled={disabled}
          readOnly={readOnly}
          spellCheck={spellCheck}
          className={cn(
            "flex field-sizing-content min-h-16 w-full resize-none rounded-md border border-input bg-input/20 px-2 py-2 text-ui-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 md:text-ui-base/relaxed",
            className,
          )}
          {...props}
        />
        {assist}
      </>
    );
  },
);
Textarea.displayName = "Textarea";

export { Textarea };
