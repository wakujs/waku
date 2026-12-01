const NamedElementNoSsr = () => (
  <div>
    <h2>Named element without SSR</h2>
    <a id="__WAKU_ROUTER_PREFETCH__">user content</a>
  </div>
);

export const getConfig = () => {
  return {
    render: 'dynamic',
    unstable_noSsr: true,
  } as const;
};

export default NamedElementNoSsr;
