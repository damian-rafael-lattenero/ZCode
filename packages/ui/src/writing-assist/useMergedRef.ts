import { useCallback, type Ref } from "react";

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (!ref) {
    return;
  }
  if (typeof ref === "function") {
    ref(value);
    return;
  }
  (ref as { current: T | null }).current = value;
}

/** Forward a native element to both the caller's ref and a local control ref. */
export function useMergedRef<T>(
  forwardedRef: Ref<T> | undefined,
  localRef: { current: T | null },
): (node: T | null) => void {
  return useCallback(
    (node: T | null) => {
      assignRef(forwardedRef, node);
      localRef.current = node;
    },
    [forwardedRef, localRef],
  );
}
