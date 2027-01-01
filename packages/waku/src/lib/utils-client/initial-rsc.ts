export type InitialRscEntry = {
  response: Promise<Response>;
  debugId?: string;
};

export function consumeInitialRscEntry(): InitialRscEntry | undefined {
  const entry = globalThis.__WAKU_INITIAL_RSC__;
  if (entry) {
    globalThis.__WAKU_INITIAL_RSC__ = undefined;
  }
  return entry;
}
