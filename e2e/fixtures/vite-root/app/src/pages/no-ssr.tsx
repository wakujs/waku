export default async function NoSsrPage() {
  return <p>No SSR</p>;
}

export const getConfig = async () => ({ render: 'dynamic', unstable_noSsr: true }) as const;
