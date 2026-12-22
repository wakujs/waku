import { existsSync, readFileSync, realpathSync } from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import { copySync } from 'fs-extra/esm';

function hasPnpmWorkspace(dir: string): boolean {
  const packageJsonPath = path.join(dir, 'package.json');
  if (
    existsSync(path.join(dir, 'pnpm-workspace.yaml')) ||
    (existsSync(packageJsonPath) &&
      readFileSync(packageJsonPath, 'utf8').includes('"workspaces"'))
  ) {
    return true;
  }
  const parent = path.dirname(dir);
  return parent !== dir && hasPnpmWorkspace(parent);
}

function supportsPackageExtensions(
  packageManager: 'npm' | 'pnpm' | 'bun',
  version: string | undefined,
) {
  const minimum = {
    npm: '12.0.0',
    pnpm: '10.5.0', // Older pnpm versions require a packages field in `pnpm-workspace.yaml`.
    bun: '1.4.4',
  }[packageManager];
  if (
    version &&
    version.localeCompare(minimum, 'en-US', { numeric: true }) >= 0
  ) {
    return true;
  }
  console.warn(
    `webpack will be installed as a peer of react-server-dom-webpack. Use ${packageManager} ${minimum} or later to skip it.`,
  );
  return false;
}

export async function readTemplateNames(templateRoot: string) {
  // maybe include `.DS_Store` on macOS
  const names = (await fsPromises.readdir(templateRoot))
    .filter((dir) => !dir.startsWith('.'))
    .sort();
  return names;
}

export async function installTemplate(
  root: string,
  packageName: string,
  templateRoot: string,
  templateName: string,
  packageManager: 'npm' | 'pnpm' | 'yarn' | 'bun',
  packageManagerVersion: string | undefined,
) {
  const pkg = {
    name: packageName,
    version: '0.0.0',
  };

  const templateDir = path.join(templateRoot, templateName);

  // Read existing package.json from the root directory
  const packageJsonPath = path.join(root, 'package.json');

  // Read new package.json from the template directory
  const newPackageJsonPath = path.join(templateDir, 'package.json');
  const newPackageJson = JSON.parse(
    await fsPromises.readFile(newPackageJsonPath, 'utf-8'),
  );

  copySync(templateDir, root);

  if (packageManager === 'npm' || packageManager === 'bun') {
    if (supportsPackageExtensions(packageManager, packageManagerVersion)) {
      newPackageJson.packageExtensions = {
        'react-server-dom-webpack': {
          peerDependenciesMeta: { webpack: { optional: true } },
        },
      };
    }
  } else if (
    packageManager === 'pnpm' &&
    !hasPnpmWorkspace(realpathSync(root)) &&
    supportsPackageExtensions(packageManager, packageManagerVersion)
  ) {
    await fsPromises.writeFile(
      path.join(root, 'pnpm-workspace.yaml'),
      `packageExtensions:
  'react-server-dom-webpack@*':
    peerDependenciesMeta:
      webpack:
        optional: true
`,
    );
  }

  await fsPromises.writeFile(
    packageJsonPath,
    JSON.stringify(
      {
        ...newPackageJson,
        ...pkg,
      },
      null,
      2,
    ) + '\n',
  );

  if (existsSync(path.join(root, 'gitignore'))) {
    await fsPromises.rename(
      path.join(root, 'gitignore'),
      path.join(root, '.gitignore'),
    );
  }
}
