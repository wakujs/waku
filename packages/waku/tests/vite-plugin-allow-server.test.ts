import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { API, JsxEmit, ModuleKind, ScriptTarget } from 'typescript/sync';
import { createServer, isRunnableDevEnvironment, normalizePath } from 'vite';
import { afterAll, expect, onTestFinished, test } from 'vitest';
import { allowServerPlugin } from '../src/lib/vite-plugins/allow-server.js';

const ts = new API();
afterAll(() => ts.close());

const compileTsx = (code: string) =>
  ts.transpileModule(code, {
    compilerOptions: {
      module: ModuleKind.ESNext,
      target: ScriptTarget.ES2022,
      jsx: JsxEmit.ReactJSX,
    },
  }).outputText;

const runTransform = async (code: string) => {
  const plugin = allowServerPlugin();
  if (!(typeof plugin.transform === 'object')) {
    throw new Error('Plugin transform is not defined');
  }
  const output = await plugin.transform.handler.call({} as never, code, 'dummy id', {} as never);
  return output;
};

test('transforms client modules only in the RSC environment', async () => {
  const root = normalizePath(realpathSync(mkdtempSync(path.join(tmpdir(), 'waku-allow-server-'))));
  writeFileSync(path.join(root, 'client.js'), "'use client'; export const value = 1;");
  writeFileSync(path.join(root, 'server.js'), 'export const value = 1;');
  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true, ws: false },
    environments: { rsc: { consumer: 'server' } },
    plugins: [allowServerPlugin()],
  });
  onTestFinished(async () => {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  });

  const rsc = server.environments.rsc!;
  if (!isRunnableDevEnvironment(rsc)) {
    throw new Error('expected a runnable environment');
  }
  const clientModule = await rsc.runner.import(normalizePath(path.join(root, 'client.js')));
  expect(clientModule.value).toThrow(
    'It is not possible to invoke a client function from the server',
  );
  const serverModule = await rsc.runner.import(normalizePath(path.join(root, 'server.js')));
  expect(serverModule.value).toBe(1);
  const client = server.environments.client;
  expect((await client.transformRequest('/client.js'))?.code).toContain('export const value = 1');
});

test('skips files without a use client directive even if the string exists', async () => {
  const output = await runTransform(
    `\
const label = "use client";
export const value = label;
`,
  );
  expect(output).toBeUndefined();
});

test('throws when allowServer receives an unexpected number of arguments', async () => {
  await expect(
    runTransform(`\
'use client';
import { unstable_allowServer } from 'waku/client';
export const bad = unstable_allowServer(1, 2);
`),
  ).rejects.toThrowError('allowServer should have exactly one argument');
});

test('throws when allowServer receives zero arguments', async () => {
  await expect(
    runTransform(`\
'use client';
import { unstable_allowServer } from 'waku/client';
export const bad = unstable_allowServer();
`),
  ).rejects.toThrowError('allowServer should have exactly one argument');
});

test('keeps only allowServer dependencies and removes allowServer imports', async () => {
  const output = await runTransform(
    compileTsx(`\
'use client';

import { helper } from './helper';
import { unstable_allowServer as allowServer } from 'waku/client';

const base = 1;
function getValue(x: number) {
  return helper(x + base);
}

const unused = 123;
export const allowed = allowServer(getValue(unused));
export const extra = 'client';
`),
  );

  expect(output).toMatchInlineSnapshot(`
    ""use client";import { helper } from './helper';
    const base = 1;
    function getValue(x) {
        return helper(x + base);
    }
    const unused = 123;
    export const allowed = getValue(unused);
    export const extra = () => { throw new Error('It is not possible to invoke a client function from the server: "extra"') };
    "
  `);
});

test('keeps default and namespace imports only when allowServer needs them', async () => {
  const output = await runTransform(
    compileTsx(`\
'use client';

import createStore from './create-store';
import clamp, { unused } from './clamp';
import * as limits from './limits';
import Button from './button';
import * as styles from './styles';
import { unstable_allowServer as allowServer } from 'waku/client';

const parse = (n: number) => clamp(n, limits.MIN, limits.MAX);
export const store = allowServer(createStore(parse));
export const App = () => <Button className={styles.app} onClick={unused} />;
`),
  );

  expect(output).toMatchInlineSnapshot(`
    ""use client";import createStore from './create-store';
    import clamp, { unused } from './clamp';
    import * as limits from './limits';
    const parse = (n) => clamp(n, limits.MIN, limits.MAX);
    export const store = createStore(parse);
    export const App = () => { throw new Error('It is not possible to invoke a client function from the server: "App"') };
    "
  `);
});

test('keeps destructured declarations only when allowServer needs them', async () => {
  const output = await runTransform(`\
'use client';
import { unstable_allowServer as allowServer } from 'waku/client';
import { createScope, createPair, createOther } from './scope';

const { atom, options: { initial = 1 }, ...rest } = createScope();
const [, first, [second], ...others] = createPair();
const { useOther } = createOther();
export const one = allowServer(atom(initial));
export const two = allowServer([rest, first]);
export const three = allowServer([second, others]);
export const Other = () => useOther();
`);

  expect(output).toMatchInlineSnapshot(`
    ""use client";import { createScope, createPair, createOther } from './scope';
    const { atom, options: { initial = 1 }, ...rest } = createScope();
    const [, first, [second], ...others] = createPair();
    export const one = atom(initial);
    export const two = [rest, first];
    export const three = [second, others];
    export const Other = () => { throw new Error('It is not possible to invoke a client function from the server: "Other"') };
    "
  `);
});

test('does not take a property name for a dependency', async () => {
  const output = await runTransform(`\
'use client';
import { unstable_allowServer as allowServer } from 'waku/client';
import theme from './client-theme';
import * as map from './client-map';

const { width } = window.screen;
const key = 'size';
export const sizes = allowServer({ theme: 'dark', width: 0, [key]: [1].map(String) });
export const App = () => [theme, map, width];
`);

  expect(output).toMatchInlineSnapshot(`
    ""use client";const key = 'size';
    export const sizes = { theme: 'dark', width: 0, [key]: [1].map(String) };
    export const App = () => { throw new Error('It is not possible to invoke a client function from the server: "App"') };
    "
  `);
});

test('does not keep a declaration of a name it stubs', async () => {
  const output = await runTransform(`\
'use client';
import { unstable_allowServer as allowServer } from 'waku/client';
import { Button } from './button';
import { createScope } from './scope';

const { store, Provider } = createScope();
export const getStore = allowServer(() => [store, Button]);
export { Button, Provider };
`);

  expect(output).toMatchInlineSnapshot(`
    ""use client";export const getStore = () => [store, Button];
    export const Button = () => { throw new Error('It is not possible to invoke a client function from the server: "Button"') };
    export const Provider = () => { throw new Error('It is not possible to invoke a client function from the server: "Provider"') };
    "
  `);
});

test('keeps what every variable of a kept declaration needs', async () => {
  const output = await runTransform(`\
'use client';
import { unstable_allowServer as allowServer } from 'waku/client';
import { getLimit } from './limit';

const initial = 1, limit = getLimit();
export const value = allowServer(initial);
`);

  expect(output).toMatchInlineSnapshot(`
    ""use client";import { getLimit } from './limit';
    const initial = 1, limit = getLimit();
    export const value = initial;
    "
  `);
});

test('supports allowServer aliasing and export specifiers', async () => {
  const output = await runTransform(`\
"use client";
import { unstable_allowServer as allow } from 'waku/client';

const value = 42;
const aliasSource = value;
export const result = allow(aliasSource);
export { aliasSource as exposed };
`);

  expect(output).toMatchInlineSnapshot(`
    ""use client";const value = 42;
    const aliasSource = value;
    export const result = aliasSource;
    export const exposed = () => { throw new Error('It is not possible to invoke a client function from the server: "exposed"') };
    "
  `);
});

test('handles multiple allowServer exports with shared dependencies', async () => {
  const output = await runTransform(
    compileTsx(`\
'use client';
import { unstable_allowServer as allowServer } from 'waku/client';

const base = 1;
function timesTwo(x: number) {
  return x * 2 + base;
}
function wrapper(n: number) {
  return timesTwo(n) + base;
}

const unused = 'drop me';
export const first = allowServer(timesTwo);
export const second = allowServer(wrapper);
`),
  );

  expect(output).toMatchInlineSnapshot(`
    ""use client";const base = 1;
    function timesTwo(x) {
        return x * 2 + base;
    }
    function wrapper(n) {
        return timesTwo(n) + base;
    }
    export const first = timesTwo;
    export const second = wrapper;
    "
  `);
});

test('removes unused allowServer import when never invoked', async () => {
  const output = await runTransform(`\
'use client';
import { unstable_allowServer } from 'waku/client';
export const value = 1;
`);

  expect(output).toMatchInlineSnapshot(`
    ""use client";export const value = () => { throw new Error('It is not possible to invoke a client function from the server: "value"') };
    "
  `);
});

test('does not require allowServer to come from waku/client', async () => {
  const output = await runTransform(`\
'use client';
import { unstable_allowServer } from './custom-allow';
const impl = () => "ok";
export const allowed = unstable_allowServer(impl);
`);

  expect(output).toMatchInlineSnapshot(`
    ""use client";const impl = () => "ok";
    export const allowed = impl;
    "
  `);
});

test('handles default allowServer export', async () => {
  const output = await runTransform(`\
'use client';
import { unstable_allowServer } from 'waku/client';
const fn = () => 1;
export default unstable_allowServer(fn);
`);

  expect(output).toMatchInlineSnapshot(`
    ""use client";export default () => { throw new Error('It is not possible to invoke a client function from the server: "default"') };
    "
  `);
});

test('stubs default exports while preserving allowServer dependencies', async () => {
  const output = await runTransform(`\
'use client';
import { unstable_allowServer } from 'waku/client';
const runner = () => "ok";
const other = 123;
export default unstable_allowServer(runner);
export const extra = other;
`);

  expect(output).toMatchInlineSnapshot(`
    ""use client";export default () => { throw new Error('It is not possible to invoke a client function from the server: "default"') };
    export const extra = () => { throw new Error('It is not possible to invoke a client function from the server: "extra"') };
    "
  `);
});

test('removes re-exports and stubs them while keeping allowServer deps', async () => {
  const output = await runTransform(`\
'use client';
export { helper } from './helper';
import { unstable_allowServer as allowServer } from 'waku/client';

const base = 5;
function build() { return base; }

export const ok = allowServer(build);
`);

  expect(output).toMatchInlineSnapshot(`
    ""use client";const base = 5;
    function build() { return base; }
    export const ok = build;
    export const helper = () => { throw new Error('It is not possible to invoke a client function from the server: "helper"') };
    "
  `);
});

test('stubs bare named exports that are not allowServer', async () => {
  const output = await runTransform(`\
'use client';
const local = 1;
export { local };
`);

  expect(output).toMatchInlineSnapshot(`
    ""use client";export const local = () => { throw new Error('It is not possible to invoke a client function from the server: "local"') };
    "
  `);
});

test('stubs bare named exports even when backing value uses allowServer', async () => {
  const output = await runTransform(`\
'use client';
import { unstable_allowServer } from 'waku/client';
const impl = () => 'ok';
const allowed = unstable_allowServer(impl);
export { allowed };
`);

  expect(output).toMatchInlineSnapshot(`
    ""use client";const impl = () => 'ok';
    export const allowed = impl;
    "
  `);
});

test('transforms client modules and stubs non-allowServer exports', async () => {
  const output = await runTransform(
    compileTsx(`\
'use client';

import { Component, createContext, useContext, memo } from 'react';
import { atom } from 'jotai/vanilla';
import { unstable_allowServer as allowServer } from 'waku/client';

const initialCount = 1;
const TWO = 2;
function double (x: number) {
  return x * TWO;
}
export const countAtom = allowServer(atom(double(initialCount)));

export const Empty = () => null;

function Private() {
  return "Secret";
}
const SecretComponent = () => <p>Secret</p>;
const SecretFunction = (n: number) => 'Secret' + n;

export function Greet({ name }: { name: string }) {
  return <>Hello {name}</>;
}

export class MyComponent extends Component {
  render() {
    return <p>Class Component</p>;
  }
}

const MyContext = createContext();

export const useMyContext = () => useContext(MyContext);

const MyProvider = memo(MyContext);

export const NAME = 'World';

export default function App() {
  return (
    <MyProvider value="Hello">
      <div>Hello World</div>
    </MyProvider>
  );
}
`),
  );

  expect(output).toMatchInlineSnapshot(`
    ""use client";import { atom } from 'jotai/vanilla';
    const initialCount = 1;
    const TWO = 2;
    function double(x) {
        return x * TWO;
    }
    export const countAtom = atom(double(initialCount));
    export const Empty = () => { throw new Error('It is not possible to invoke a client function from the server: "Empty"') };
    export const Greet = () => { throw new Error('It is not possible to invoke a client function from the server: "Greet"') };
    export const MyComponent = () => { throw new Error('It is not possible to invoke a client function from the server: "MyComponent"') };
    export const useMyContext = () => { throw new Error('It is not possible to invoke a client function from the server: "useMyContext"') };
    export const NAME = () => { throw new Error('It is not possible to invoke a client function from the server: "NAME"') };
    export default () => { throw new Error('It is not possible to invoke a client function from the server: "default"') };
    "
  `);
});

test('does not take a local name of a callback for a dependency', async () => {
  const output = await runTransform(`\
'use client';
import { createContext } from 'react';
import { unstable_allowServer as allowServer } from 'waku/client';

const { Provider } = createContext(null);
const { Consumer } = createContext(null);
const rest = createContext(null);
const inner = createContext(null);
const outer = 1;
const shadowed = 2;

export const pick = allowServer(({ Provider }, [Consumer = outer], ...rest) => {
  const inner = Provider;
  return [inner, Consumer, rest];
});
export const both = allowServer(() => {
  {
    const shadowed = 3;
    void shadowed;
  }
  return shadowed;
});
`);

  expect(output).toMatchInlineSnapshot(`
    ""use client";const outer = 1;
    const shadowed = 2;
    export const pick = ({ Provider }, [Consumer = outer], ...rest) => {
      const inner = Provider;
      return [inner, Consumer, rest];
    };
    export const both = () => {
      {
        const shadowed = 3;
        void shadowed;
      }
      return shadowed;
    };
    "
  `);
});

test('does not take a loop, catch, switch or expression name for a dependency', async () => {
  const output = await runTransform(`\
'use client';
import { createContext } from 'react';
import { unstable_allowServer as allowServer } from 'waku/client';

const { A, B, C, D, E, F, G } = createContext(null);
const list = [1];
const used = 2;
const kind = { value: 1 };

export const pick = allowServer((x) => {
  for (const A of list) x(A);
  for (const B in list) x(B);
  for (let C = 0; C < 1; C++) x(C);
  try {
    x();
  } catch ({ D }) {
    x(D);
  }
  switch (x) {
    default:
      const E = 1;
      x(E);
  }
  x(function F() { return F; }, class G { g = G; });
  for (x.y of list) x(used);
  switch (kind.value) {
    case 1:
      const kind = 3;
      x(kind);
  }
});
`);

  expect(output).not.toContain('createContext');
  expect(output).toContain('const list = [1];');
  expect(output).toContain('const used = 2;');
  expect(output).toContain('const kind = { value: 1 };');
});

test('does not take a var of a nested block for a dependency', async () => {
  const output = await runTransform(`\
'use client';
import { createContext } from 'react';
import { unstable_allowServer as allowServer } from 'waku/client';

const { A, B, C, D } = createContext(null);
const outer = 1;
const other = 2;

export const pick = allowServer((x, y = outer) => {
  if (x) {
    var A = 1;
    for (var { B } of x) x(B);
  }
  x(() => {
    var other = 3;
    return other;
  });
  x(class { static { if (x) { var C = 1; } const D = C; x(C, D); } });
  { var outer = 4; }
  return [A, B, other, outer];
});
`);

  expect(output).not.toContain('createContext');
  expect(output).toContain('const outer = 1;');
  expect(output).toContain('const other = 2;');
});

test('shares the names of a switch between its cases', async () => {
  const output = await runTransform(`\
'use client';
import { createContext } from 'react';
import { unstable_allowServer as allowServer } from 'waku/client';

const { Provider } = createContext(null);
const kind = 1;

export const pick = allowServer(() => {
  switch (kind) {
    case 1:
      return Provider();
    default:
      function Provider() {}
      const kind = 2;
  }
});
`);

  expect(output).not.toContain('createContext');
  expect(output).toContain('const kind = 1;');
});

test('does not take a declared name for a use of it', async () => {
  const output = await runTransform(`\
'use client';
import { createContext } from 'react';
import { unstable_allowServer as allowServer } from 'waku/client';

const size = 1;
var initial = 1, provider, { other = size } = {};
var provider = createContext(null);
var other = createContext(null);
export const value = allowServer(initial);
`);

  expect(output).toMatchInlineSnapshot(`
    ""use client";const size = 1;
    var initial = 1, provider, { other = size } = {};
    export const value = initial;
    "
  `);
});

test('does not take import.meta, new.target or a label for a dependency', async () => {
  const output = await runTransform(`\
'use client';
import { unstable_allowServer as allowServer } from 'waku/client';
import meta from './meta-context';
import target from './target-context';
import loop from './loop-context';

export const mode = allowServer(import.meta.env.MODE);
export const make = allowServer(function () {
  loop: for (;;) {
    break loop;
  }
  return new.target;
});
`);

  expect(output).not.toContain('-context');
  expect(output).toContain('export const mode = import.meta.env.MODE;');
});

test('transforms with trailing comment without new lines', async () => {
  const output = await runTransform(`\
'use client';
export const foo = 1;
// some comment`);

  expect(output).toMatchInlineSnapshot(`
    ""use client";// some comment
    export const foo = () => { throw new Error('It is not possible to invoke a client function from the server: "foo"') };
    "
  `);
});
