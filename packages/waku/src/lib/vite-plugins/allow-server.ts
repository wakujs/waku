import { MagicString } from 'magic-string';
import type { Plugin } from 'vite';
import { parseAstAsync } from 'vite';

type ProgramNode = Awaited<ReturnType<typeof parseAstAsync>>;
type BodyItem = ProgramNode['body'][number];
type VariableDeclaration = BodyItem & {
  type: 'VariableDeclaration';
};
type VariableDeclarator = VariableDeclaration['declarations'][number];
type BindingPattern = VariableDeclarator['id'];
type ExportNamedDeclaration = BodyItem & {
  type: 'ExportNamedDeclaration';
};
type ExportSpecifier = ExportNamedDeclaration['specifiers'][number] & {
  type: 'ExportSpecifier';
};
type ExpressionStatement = BodyItem & {
  type: 'ExpressionStatement';
};
type Expression = ExpressionStatement['expression'];
type AstNode = BodyItem | Expression | VariableDeclarator; // not fully covered
type CallExpression = Expression & { type: 'CallExpression' };
type CallArguments = CallExpression['arguments'];

const isNode = (value: unknown): value is AstNode =>
  typeof (value as { type?: unknown })?.type === 'string'; // heuristic

const isNodeWithRange = (node: AstNode): node is AstNode & { start: number; end: number } =>
  typeof (node as { start?: unknown })?.start === 'number' &&
  typeof (node as { end?: unknown })?.end === 'number';

const getExportedName = (specifier: ExportSpecifier) =>
  specifier.exported.type === 'Identifier'
    ? specifier.exported.name
    : String(specifier.exported.value);

const getLocalExportName = (specifier: ExportSpecifier) =>
  specifier.local.type === 'Identifier'
    ? specifier.local.name
    : typeof specifier.local.value === 'string'
      ? specifier.local.value
      : null;

const getExpressionFromArguments = (args: CallArguments) => {
  if (args.length !== 1) {
    throw new Error('allowServer should have exactly one argument');
  }
  const arg = args[0]!;
  const argument = arg.type === 'SpreadElement' ? arg.argument : arg;
  if (!isNodeWithRange(argument)) {
    throw new Error('Missing range');
  }
  return argument;
};

const isUseDirective = (stmt: BodyItem, directive: string) =>
  stmt.type === 'ExpressionStatement' &&
  stmt.expression.type === 'Literal' &&
  stmt.expression.value === directive;

const getDeclarationId = (item: BodyItem) =>
  (item.type === 'FunctionDeclaration' || item.type === 'ClassDeclaration') &&
  item.id?.type === 'Identifier' &&
  item.id;

// Property names, labels, and the words in `import.meta` and `new.target` do not refer to a binding.
const isPlainName = (node: AstNode, field: string) =>
  node.type === 'MetaProperty' ||
  field === 'label' ||
  ((field === 'key' || (node.type === 'MemberExpression' && field === 'property')) &&
    !(node as { computed?: boolean }).computed);

type BindingIdentifier = BindingPattern & { type: 'Identifier' };

const getBindingIdentifiers = (pattern: BindingPattern): BindingIdentifier[] => {
  switch (pattern.type) {
    case 'Identifier':
      return [pattern];
    case 'ObjectPattern':
      return pattern.properties.flatMap((property) =>
        getBindingIdentifiers(property.type === 'RestElement' ? property.argument : property.value),
      );
    case 'ArrayPattern':
      return pattern.elements.flatMap((element) =>
        element
          ? getBindingIdentifiers(element.type === 'RestElement' ? element.argument : element)
          : [],
      );
    case 'AssignmentPattern':
      return getBindingIdentifiers(pattern.left);
  }
};

const getBindingNames = (pattern: BindingPattern) =>
  (getBindingIdentifiers(pattern) ?? []).map((id) => id.name);

const getDeclaredNames = (stmt: BodyItem): string[] => {
  if (stmt.type === 'ImportDeclaration') {
    return stmt.specifiers.map((s) => s.local.name);
  }
  if (stmt.type === 'VariableDeclaration') {
    return stmt.declarations.flatMap((d) => getBindingNames(d.id));
  }
  const declId = getDeclarationId(stmt);
  return declId ? [declId.name] : [];
};

const getChildNodes = (node: AstNode): AstNode[] =>
  Object.values(node).flatMap((value: unknown) =>
    (Array.isArray(value) ? value : [value]).filter(isNode),
  );

const isVarScope = (node: AstNode) =>
  node.type === 'ArrowFunctionExpression' ||
  node.type === 'FunctionExpression' ||
  node.type === 'FunctionDeclaration' ||
  (node as { type: string }).type === 'StaticBlock';

// A `var` is visible in the whole function, not only in the block that declares it.
const getVarNames = (node: AstNode): string[] => [
  ...(node.type === 'VariableDeclaration' && node.kind === 'var' ? getDeclaredNames(node) : []),
  ...getChildNodes(node).flatMap((child) => (isVarScope(child) ? [] : getVarNames(child))),
];

// Names that a function, a class, a block, a loop or a catch clause declares for the code inside it.
const getLocalNames = (node: AstNode): string[] => {
  if (node.type === 'BlockStatement' || (node as { type: string }).type === 'StaticBlock') {
    const { body } = node as unknown as { body: BodyItem[] };
    return [...body.flatMap((stmt) => getDeclaredNames(stmt)), ...getVarNames(node)];
  }
  if (node.type === 'ForStatement') {
    return node.init ? getDeclaredNames(node.init as BodyItem) : [];
  }
  if (node.type === 'ForInStatement' || node.type === 'ForOfStatement') {
    return getDeclaredNames(node.left as BodyItem);
  }
  if ((node as { type: string }).type === 'CatchClause') {
    const { param } = node as unknown as { param: BindingPattern | null };
    return param ? getBindingNames(param) : [];
  }
  if (node.type === 'ClassExpression') {
    return node.id ? [node.id.name] : [];
  }
  if (
    node.type === 'ArrowFunctionExpression' ||
    node.type === 'FunctionExpression' ||
    node.type === 'FunctionDeclaration'
  ) {
    const names = node.params.flatMap(
      (param) =>
        getBindingNames(
          (param as { argument?: BindingPattern }).argument ?? (param as BindingPattern),
        ) ?? [],
    );
    return node.type === 'FunctionExpression' && node.id ? [...names, node.id.name] : names;
  }
  return [];
};

// All cases of a switch share one scope, which does not include the value it switches on.
const getSwitchNames = (node: AstNode): string[] =>
  node.type === 'SwitchStatement'
    ? node.cases.flatMap((c) => c.consequent.flatMap((stmt) => getDeclaredNames(stmt as BodyItem)))
    : [];

// An exported name is declared again as a stub.
const shouldKeepStatement = (
  stmt: BodyItem,
  dependencies: Set<string>,
  exportNames: Set<string>,
) => {
  const names = getDeclaredNames(stmt);
  return (
    names.some((name) => dependencies.has(name)) && !names.some((name) => exportNames.has(name))
  );
};

const transformExportedClientThings = (mod: ProgramNode) => {
  const exportNames = new Set<string>();
  // HACK this doesn't cover all cases
  const allowServerItems = new Map<string, Expression & { start: number; end: number }>();
  const allowServerDependencies = new Set<string>();
  const visited = new WeakSet<AstNode>();
  const findDependencies = (node: AstNode, outerNames: string[] = []) => {
    if (visited.has(node)) {
      return;
    }
    visited.add(node);
    if (node.type === 'VariableDeclarator') {
      // A declared name is not a use of it.
      getBindingIdentifiers(node.id).forEach((id) => visited.add(id as AstNode));
    }
    const localNames = [...outerNames, ...getLocalNames(node)];
    if (node.type === 'Identifier') {
      if (
        !localNames.includes(node.name) &&
        !allowServerItems.has(node.name) &&
        !exportNames.has(node.name)
      ) {
        allowServerDependencies.add(node.name);
      }
    }
    Object.entries(node).forEach(([field, value]: [string, unknown]) => {
      if (isPlainName(node, field)) {
        return;
      }
      (Array.isArray(value) ? value : [value]).forEach((v: unknown) => {
        if (isNode(v)) {
          findDependencies(
            v,
            field === 'cases' ? [...localNames, ...getSwitchNames(node)] : localNames,
          );
        }
      });
    });
  };
  // Pass 1: find allowServer identifier
  let allowServer = 'unstable_allowServer';
  for (const item of mod.body) {
    if (
      item.type === 'ImportDeclaration' &&
      item.source.type === 'Literal' &&
      item.source.value === 'waku/client'
    ) {
      for (const specifier of item.specifiers) {
        if (
          specifier.type === 'ImportSpecifier' &&
          specifier.imported.type === 'Identifier' &&
          specifier.imported.name === allowServer
        ) {
          allowServer = specifier.local.name;
          break;
        }
      }
      break;
    }
  }
  // Pass 2: collect export names and allowServer names
  for (const item of mod.body) {
    if (item.type === 'ExportNamedDeclaration') {
      if (item.declaration?.type === 'FunctionDeclaration' && item.declaration.id) {
        exportNames.add(item.declaration.id.name);
      } else if (item.declaration?.type === 'ClassDeclaration' && item.declaration.id) {
        exportNames.add(item.declaration.id.name);
      } else if (item.declaration?.type === 'VariableDeclaration') {
        for (const d of item.declaration.declarations) {
          if (d.id.type === 'Identifier') {
            if (
              d.init?.type === 'CallExpression' &&
              d.init.callee.type === 'Identifier' &&
              d.init.callee.name === allowServer
            ) {
              const arg = getExpressionFromArguments(d.init.arguments);
              allowServerItems.set(d.id.name, arg);
              findDependencies(d.init);
            } else {
              exportNames.add(d.id.name);
            }
          }
        }
      }
      for (const s of item.specifiers) {
        if (s.type === 'ExportSpecifier') {
          const localName = getLocalExportName(s);
          if (localName && allowServerItems.has(localName)) {
            continue;
          }
          exportNames.add(getExportedName(s));
        }
      }
    } else if (item.type === 'ExportDefaultDeclaration') {
      exportNames.add('default');
    } else if (item.type === 'ExportAllDeclaration') {
      if (item.exported?.type === 'Identifier') {
        exportNames.add(item.exported.name);
      }
    } else if (item.type === 'VariableDeclaration') {
      for (const d of item.declarations) {
        if (
          d.id.type === 'Identifier' &&
          d.init?.type === 'CallExpression' &&
          d.init.callee.type === 'Identifier' &&
          d.init.callee.name === allowServer
        ) {
          const arg = getExpressionFromArguments(d.init.arguments);
          allowServerItems.set(d.id.name, arg);
          findDependencies(d.init);
        }
      }
    }
  }
  // Pass 3: collect dependencies
  let dependenciesSize: number;
  do {
    dependenciesSize = allowServerDependencies.size;
    for (const item of mod.body) {
      if (
        item.type !== 'ImportDeclaration' &&
        shouldKeepStatement(item, allowServerDependencies, exportNames)
      ) {
        findDependencies(item);
      }
    }
  } while (dependenciesSize < allowServerDependencies.size);
  allowServerDependencies.delete(allowServer);
  return { allowServerDependencies, allowServerItems, exportNames };
};

const hasDirective = (mod: ProgramNode, directive: string) => {
  for (const item of mod.body) {
    if (
      item.type === 'ExpressionStatement' &&
      item.expression.type === 'Literal' &&
      item.expression.value === directive
    ) {
      return true;
    }
  }
  return false;
};

export function allowServerPlugin(): Plugin {
  return {
    name: 'waku:vite-plugins:allow-server',
    applyToEnvironment: (environment) => environment.name === 'rsc',
    transform: {
      filter: { code: 'use client' },
      async handler(code) {
        const mod = await parseAstAsync(code, {
          jsx: true,
          lang: 'tsx',
        } as never);
        if (!hasDirective(mod, 'use client')) {
          return;
        }

        const { allowServerDependencies, allowServerItems, exportNames } =
          transformExportedClientThings(mod);

        const s = new MagicString(code);
        for (const item of mod.body) {
          if (!isNodeWithRange(item)) {
            throw new Error('Expected NodeWithRange');
          }
          if (isUseDirective(item, 'use client')) {
            s.remove(item.start, item.end);
            continue;
          }
          if (shouldKeepStatement(item, allowServerDependencies, exportNames)) {
            continue;
          }
          s.remove(item.start, item.end);
        }

        for (const [allowServerName, callExp] of allowServerItems) {
          const expressionSource = code.slice(callExp.start, callExp.end);
          s.append(`\nexport const ${allowServerName} = ${expressionSource};`);
        }
        let newCode = s.toString().replace(/\n+/g, '\n');
        for (const name of exportNames) {
          const value = `() => { throw new Error('It is not possible to invoke a client function from the server: ${JSON.stringify(name)}') }`;
          newCode += `\nexport ${name === 'default' ? name : `const ${name} =`} ${value};`;
        }
        return '"use client";' + newCode.trim() + '\n';
      },
    },
  };
}
