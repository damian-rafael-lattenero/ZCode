// FORK CHANGE (writing-assist, 2026-12-16): prose inputs mount the shared
// American English grammar assist layer (docs/chat/composer-writing-assist.md).
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../lib/utils.js";
import { useNativeWritingAssist } from "../../writing-assist/GrammarAssistField.js";
import { shouldAssistNativeControl } from "../../writing-assist/nativeAssist.js";
import { useMergedRef } from "../../writing-assist/useMergedRef.js";

const inputVariants = cva(
  "w-full min-w-0 border border-input-border bg-input text-foreground transition-colors outline-none file:inline-flex file:border-0 file:bg-transparent file:font-medium file:text-foreground placeholder:text-foreground-subtlest hover:border-input-border-hover focus-visible:border-input-border-focused focus-visible:bg-input-focused focus-visible:ring-0 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
  {
    variants: {
      size: {
        xs: "h-5 rounded-sm px-2 py-0.5 text-ui-base file:h-4 file:text-ui-base",
        sm: "h-6 rounded-md px-2 py-0.5 text-ui-base/relaxed file:h-5 file:text-ui-base/relaxed",
        default:
          "h-7 rounded-md px-2 py-0.5 text-ui-base md:text-ui-base/relaxed file:h-6 file:text-ui-base/relaxed",
        lg: "h-8 rounded-lg px-3 py-1.5 text-ui-base file:h-6 file:text-ui-base",
      },
    },
    defaultVariants: {
      size: "default",
    },
  },
);

type InputVariantProps = VariantProps<typeof inputVariants>;

interface InputProps extends Omit<React.ComponentProps<"input">, "size">, InputVariantProps {
  htmlSize?: number;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, htmlSize, size = "default", type, disabled, readOnly, spellCheck, ...props },
  ref,
) {
  const controlRef = React.useRef<HTMLInputElement>(null);
  const mergedRef = useMergedRef(ref, controlRef);
  const eligible = shouldAssistNativeControl({
    kind: "input",
    ...(type !== undefined ? { type } : {}),
    ...(disabled ? { disabled } : {}),
    ...(readOnly ? { readOnly } : {}),
    ...(spellCheck !== undefined ? { spellCheck } : {}),
    grammarCheck: (props as { readonly "data-grammar-check"?: unknown })[
      "data-grammar-check"
    ],
  });
  const assist = useNativeWritingAssist({
    controlRef,
    kind: "input",
    ...(typeof props.value === "string" ? { value: props.value } : {}),
    eligible,
  });
  return (
    <>
      <input
        ref={mergedRef}
        type={type}
        size={htmlSize}
        data-slot="input"
        disabled={disabled}
        readOnly={readOnly}
        spellCheck={spellCheck}
        className={cn(inputVariants({ size }), className)}
        {...props}
      />
      {assist}
    </>
  );
});

export { Input, inputVariants, type InputProps };
