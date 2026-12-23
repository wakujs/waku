import { Link } from 'waku';
import { Card } from '../components/card';
import { Counter } from '../components/counter';
import { getTopics } from '../data/topics';

export default async function HomePage() {
  const topics = await getTopics();
  const time = new Date().toUTCString();

  return (
    <>
      <title>Waku</title>
      <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Welcome to Waku</h1>
      <p className="mt-4 text-lg text-gray-600">
        To get started, edit <code className="text-base text-gray-900">src/pages/index.tsx</code>.
      </p>
      <div className="mt-12 grid gap-5 md:grid-cols-3">
        <Card title="Server component" file="src/pages/index.tsx">
          <p>Rendered once, not on every request.</p>
          <p className="mt-4 text-sm text-gray-900">{time}</p>
        </Card>
        <Card title="Client component" file="src/components/counter.tsx">
          <p>Runs in the browser.</p>
          <Counter />
        </Card>
        <Card title="Pages from data" file="src/pages/topics/[slug].tsx">
          <p>One file, a page for each topic.</p>
          <ul className="mt-4 space-y-2">
            {topics.map((topic) => (
              <li key={topic.slug}>
                <Link to={`/topics/${topic.slug}`} className="text-red-700 hover:underline">
                  {topic.title}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}

export const getConfig = async () => {
  return {
    render: 'static',
  } as const;
};
