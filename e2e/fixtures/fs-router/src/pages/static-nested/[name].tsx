import type { PageProps } from 'waku/router';

const Page = ({ name }: PageProps<'/nested/[name]'>) => (
  <div>
    <h2>Nested / {name}</h2>
  </div>
);

export const getConfig = () => {
  return {
    render: 'static',
    staticPaths: ['encoded path', 'encoded測試path'],
  } as const;
};

export default Page;
