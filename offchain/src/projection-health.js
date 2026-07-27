function processorStatus(store) {
  return store?.status() ?? { state: "idle" };
}

export function buildProjectionHealth({
  enabled,
  clobStore = null,
  memeStore = null,
}) {
  if (!enabled) return { enabled: false };
  return {
    enabled: true,
    clob: processorStatus(clobStore),
    meme: processorStatus(memeStore),
  };
}
