import { PackageValue } from 'enhancer-package';
import { Link } from 'waku';
import { Labels } from '../components/labels';

export default function StaticPage() {
  return (
    <>
      <h1>Static page</h1>
      <Labels />
      <PackageValue />
      <Link to="/dynamic">Dynamic page</Link>
    </>
  );
}

export const getConfig = async () => ({ render: 'static' }) as const;
