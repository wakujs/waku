const Baz = () => (
  <div>
    <h2>Nested</h2>
    <h3>Baz</h3>
    {/* eslint-disable-next-line react-hooks/purity */}
    <p>{new Date().toISOString()}</p>
  </div>
);

export default Baz;
