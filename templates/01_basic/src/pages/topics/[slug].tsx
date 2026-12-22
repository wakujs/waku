import { Link } from 'waku';
import type { PageProps } from 'waku/router';
import { requestNotFound } from 'waku/router/server';
import { getTopic, getTopics } from '../../lib/topics';

export default async function TopicPage({ params: { slug } }: PageProps<'/topics/[slug]'>) {
  const topic = await getTopic(slug);

  if (!topic) {
    requestNotFound();
    return null;
  }

  return (
    <article className="max-w-2xl">
      <title>{topic.title}</title>
      <h1 className="text-4xl font-bold tracking-tight">{topic.title}</h1>
      <p className="mt-4 text-lg text-gray-600">{topic.body}</p>
      <p className="mt-8 flex gap-6">
        <a href={topic.guide} className="text-red-700 hover:underline">
          Read the guide
        </a>
        <Link to="/" className="text-red-700 hover:underline">
          Return home
        </Link>
      </p>
    </article>
  );
}

export const getConfig = async () => {
  const topics = await getTopics();

  return {
    render: 'static',
    staticPaths: topics.map((topic) => topic.slug),
  } as const;
};
