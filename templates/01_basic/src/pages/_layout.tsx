import '../styles.css';
import type { ReactNode } from 'react';
import { Link } from 'waku';

type RootLayoutProps = { children: ReactNode };

export default async function RootLayout({ children }: RootLayoutProps) {
  return (
    <div className="min-h-svh bg-gray-50 text-gray-900">
      <meta name="description" content="An internet website!" />
      <link rel="icon" type="image/png" href="/images/favicon.png" />
      <div className="mx-auto max-w-5xl px-6">
        <header className="flex flex-wrap items-center justify-between gap-4 py-6">
          <Link to="/" className="flex items-center gap-2 font-semibold">
            <img src="/images/favicon.png" alt="" width={24} height={24} />
            Waku starter
          </Link>
          <nav className="flex gap-5 text-sm text-gray-600">
            <a href="https://waku.gg/guides" className="hover:text-gray-900">
              Docs
            </a>
            <a href="https://github.com/wakujs/waku-examples" className="hover:text-gray-900">
              Examples
            </a>
            <a href="https://discord.gg/MrQdmzd" className="hover:text-gray-900">
              Discord
            </a>
          </nav>
        </header>
        <main className="py-12 sm:py-20">{children}</main>
      </div>
    </div>
  );
}

export const getConfig = async () => {
  return {
    render: 'static',
  } as const;
};
