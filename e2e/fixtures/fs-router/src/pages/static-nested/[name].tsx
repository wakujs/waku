import type { PageProps } from 'waku/router';

const Page = ({ params: { name } }: PageProps<'/nested/[name]'>) => (
  <div>
    <h2>Nested / {name}</h2>
  </div>
);

export const getConfig = () => {
  return {
    render: 'static',
    staticPaths: ['encoded path', 'encoded\u6e2c\u8a66path'],
  } as const;
};

export default Page;
