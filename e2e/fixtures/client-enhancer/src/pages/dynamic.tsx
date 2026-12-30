import { PackageValue } from 'enhancer-package';
import { Labels } from '../components/labels';

export default function DynamicPage() {
  return (
    <>
      <h1>Dynamic page</h1>
      <Labels />
      <PackageValue />
    </>
  );
}

export const getConfig = async () => ({ render: 'dynamic' }) as const;
