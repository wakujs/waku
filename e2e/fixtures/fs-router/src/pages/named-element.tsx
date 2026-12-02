const NamedElement = () => (
  <div>
    <h2>Named element</h2>
    <a id="__FLIGHT_DATA">user content</a>
  </div>
);

export const getConfig = () => {
  return {
    render: 'dynamic',
  } as const;
};

export default NamedElement;
