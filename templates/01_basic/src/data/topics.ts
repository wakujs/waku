const topics = [
  {
    slug: 'pages',
    title: 'Pages and layouts',
    body: 'Each file in src/pages becomes a page. This page comes from topics/[slug].tsx, and its data from src/data/topics.ts.',
    guide: 'https://waku.gg/guides/pages-and-layouts',
  },
  {
    slug: 'rendering',
    title: 'Static and dynamic rendering',
    body: "Every page in this project is static. To render a page on each request, set render to 'dynamic' in its getConfig.",
    guide: 'https://waku.gg/guides/static-and-dynamic-rendering',
  },
  {
    slug: 'deployment',
    title: 'Building and deploying',
    body: 'The build writes the site to dist/public, which any static host can serve. Dynamic pages and server functions need a server.',
    guide: 'https://waku.gg/guides/building-for-production',
  },
];

export async function getTopics() {
  return topics;
}

export async function getTopic(slug: string) {
  const topic = topics.find((item) => item.slug === slug);
  if (!topic) {
    throw new Error(`Unknown topic: ${slug}`);
  }
  return topic;
}
