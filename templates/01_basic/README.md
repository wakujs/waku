# Waku starter

This project was created with [`create-waku`](https://www.npmjs.com/package/create-waku).

## Commands

- `npm run dev` starts the development server at [http://localhost:3000](http://localhost:3000)
- `npm run build` creates a production build in `dist`
- `npm run start` serves the production build at [http://localhost:8080](http://localhost:8080)
- `npm run lint` checks the code with Oxlint
- `npm run format` formats the files with Oxfmt

## Project structure

- `src/pages` contains the pages. Each file becomes a route.
- `src/components` contains the components that the pages use.
- `src/data` contains the data and the code that loads it.
- `public` contains the files that are served as they are.

## Static and dynamic pages

Every page in this project is static. `npm run build` renders the server components once and writes the site to `dist/public`, which any static host can serve.

To render a page on every request, for example to show current data or read cookies, set `render` to `'dynamic'` in the page's `getConfig`:

```tsx
export const getConfig = async () => {
  return {
    render: 'dynamic',
  } as const;
};
```

Dynamic pages and [server functions](https://react.dev/reference/rsc/server-functions) need a server. `npm run start` runs one with Node.js, and Waku also has adapters for Vercel, Netlify, Cloudflare and other hosts. The [Static and Dynamic Rendering](https://waku.gg/guides/static-and-dynamic-rendering) guide has the details.

## Learn more

- [Waku guides](https://waku.gg/guides)
- [Waku examples](https://github.com/wakujs/waku-examples)
- [Discord](https://discord.gg/MrQdmzd)
