import { existsSync } from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import fse from 'fs-extra/esm';

function hasPnpmWorkspace(dir: string): boolean {
  if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) {
    return true;
  }
  const parent = path.dirname(dir);
  return parent !== dir && hasPnpmWorkspace(parent);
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

  fse.copySync(templateDir, root);

  // Waku uses Vite, so `react-server-dom-webpack` doesn't need its webpack peer.
  if (packageManager === 'npm' || packageManager === 'bun') {
    newPackageJson.packageExtensions = {
      'react-server-dom-webpack': {
        peerDependenciesMeta: { webpack: { optional: true } },
      },
    };
  } else if (packageManager === 'yarn' || !hasPnpmWorkspace(root)) {
    const configFile =
      packageManager === 'pnpm' ? 'pnpm-workspace.yaml' : '.yarnrc.yml';
    await fsPromises.writeFile(
      path.join(root, configFile),
      `packageExtensions:
  "react-server-dom-webpack@*":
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
    ),
  );

  if (existsSync(path.join(root, 'gitignore'))) {
    await fsPromises.rename(
      path.join(root, 'gitignore'),
      path.join(root, '.gitignore'),
    );
  }
}
