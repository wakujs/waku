import type { PageProps } from 'waku/router';

const Page = ({
  params: { lang, slug },
}: PageProps<'/shared-layout/[lang]/post/[slug]'>) => (
  <h2>
    {lang} / {slug}
  </h2>
);

export const getConfig = () => {
  return {
    render: 'dynamic',
  } as const;
};

export default Page;
