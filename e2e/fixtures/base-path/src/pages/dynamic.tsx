export default function DynamicPage() {
  return (
    <div>
      <h4>Dynamic page</h4>
      {/* eslint-disable-next-line react-hooks/purity */}
      <div>rendered at {new Date().toISOString()}</div>
      <div>argv: {JSON.stringify(process.argv.slice(2))}</div>
    </div>
  );
}

export const getConfig = async () => {
  return {
    render: 'dynamic',
  } as const;
};
