import type { PageProps } from 'waku/router';

export default async function BlogArticlePage({
  params: { slug },
}: PageProps<'/page-with-segment/article/[slug]'>) {
  return <h2>{slug}</h2>;
}

export const getConfig = async () => {
  return {
    render: 'static',
    staticPaths: ['introducing-waku'],
  } as const;
};
