export function getRouterPrefetchCode(
  moduleIdsByPrefetchRegExp: Record<string, string[]>,
) {
  const indexByModuleId = new Map<string, number>();
  const indexesByRegExp: Record<string, number[]> = {};
  for (const [regExp, moduleIds] of Object.entries(moduleIdsByPrefetchRegExp)) {
    indexesByRegExp[regExp] = moduleIds.map((id) => {
      let index = indexByModuleId.get(id);
      if (index === undefined) {
        index = indexByModuleId.size;
        indexByModuleId.set(id, index);
      }
      return index;
    });
  }
  const ids = [...indexByModuleId.keys()];
  return `
globalThis.__WAKU_ROUTER_PREFETCH__ = (path, callback) => {
  const ids = ${JSON.stringify(ids)};
  const indexesByRegExp = ${JSON.stringify(indexesByRegExp)};
  const key = Object.keys(indexesByRegExp).find((key) => new RegExp(key).test(path));
  for (const idx of indexesByRegExp[key] || []) {
    callback(ids[idx]);
  }
};
`;
}
