import { Link } from 'waku';

export default async function NotFoundPage() {
  return (
    <>
      <title>Page not found</title>
      <h1 className="text-4xl font-bold tracking-tight">Page not found</h1>
      <p className="mt-4 text-lg text-gray-600">
        To add a page, create a file in <code className="text-base text-gray-900">src/pages</code>.
      </p>
      <Link to="/" className="text-red-700 mt-8 inline-block hover:underline">
        Return home
      </Link>
    </>
  );
}

export const getConfig = async () => {
  return {
    render: 'static',
  } as const;
};
