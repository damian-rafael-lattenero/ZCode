/**
 * Shortcut dispatch bus: `useAppKeyboard` only knows command ids, not which
 * prose control has focus. The registered shortcut publishes a request here and
 * each mounted writing-assist adapter decides whether its control is focused.
 */
type RewriteRequestListener = () => void;

const listeners = new Set<RewriteRequestListener>();

export function subscribeRewriteRequest(listener: RewriteRequestListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function requestSentenceRewrite(): void {
  Array.from(listeners).forEach((listener) => listener());
}
