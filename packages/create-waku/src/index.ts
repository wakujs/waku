import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { json } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import * as p from '@clack/prompts';
import pc from 'picocolors';
import { downloadAndExtract, parseExampleOption } from './helpers/example-option.js';
import { installTemplate, readTemplateNames } from './helpers/install-template.js';

const userAgent = process.env.npm_config_user_agent || '';

const packageManager = /bun/.test(userAgent)
  ? 'bun'
  : /pnpm/.test(userAgent)
    ? 'pnpm'
    : /yarn/.test(userAgent)
      ? 'yarn'
      : 'npm';

const packageManagerVersion = userAgent.match(/^(?:npm|pnpm|bun)\/(\d+\.\d+\.\d+)(?:\s|$)/)?.[1];

const commands = {
  pnpm: {
    install: 'pnpm install',
    dev: 'pnpm dev',
    create: 'pnpm create waku@latest',
  },
  yarn: {
    install: 'yarn',
    dev: 'yarn dev',
    create: 'yarn create waku',
  },
  npm: {
    install: 'npm install',
    dev: 'npm run dev',
    create: 'npm create waku@latest',
  },
  bun: {
    install: 'bun install',
    dev: 'bun dev',
    create: 'bun create waku@latest',
  },
}[packageManager];

const templateRoot = path.join(fileURLToPath(import.meta.url), '../../templates');

// FIXME is there a better way with prompts?
const { values, positionals } = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  options: {
    choose: {
      type: 'boolean',
    },
    template: {
      type: 'string',
    },
    example: {
      type: 'string',
    },
    'project-name': {
      type: 'string',
    },
    'skip-install': {
      type: 'boolean',
    },
    help: {
      type: 'boolean',
      short: 'h',
    },
  },
});

const onCancel = () => {
  p.cancel(pc.red('✖') + ' Operation cancelled');
  process.exit(0);
};

async function doPrompts() {
  const isValidPackageName = (projectName: string) =>
    /^(?:@[a-z0-9-*~][a-z0-9-*._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(projectName);

  const toValidPackageName = (projectName: string) =>
    projectName
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/^[._]/, '')
      .replace(/[^a-z0-9-~]+/g, '-');

  const canSafelyOverwrite = (dir: string) =>
    !existsSync(dir) || readdirSync(dir).every((name) => name === '.git');

  const templateNames = await readTemplateNames(templateRoot);

  if (!values.example && values.template && !templateNames.includes(values.template)) {
    p.cancel(
      `${pc.red('✖')} Unknown template "${values.template}". ` +
        `Available templates: ${templateNames.join(', ')}. ` +
        `Use --example to scaffold from an example repository.`,
    );
    process.exit(1);
  }

  if (positionals.length > 1) {
    p.cancel(
      `${pc.red('✖')} Unexpected argument "${positionals[1]}".` +
        (packageManager === 'npm' ? ' Put the options after "--".' : ''),
    );
    process.exit(1);
  }

  const defaultProjectName = 'waku-project';
  const projectName =
    values['project-name'] ??
    positionals[0] ??
    (process.stdin.isTTY ? undefined : defaultProjectName);
  let targetDir = projectName || defaultProjectName;

  try {
    const results = await p.group(
      {
        projectName: () => {
          if (projectName !== undefined) {
            return Promise.resolve(projectName);
          }
          return p.text({
            defaultValue: targetDir,
            message: 'Project Name',
            placeholder: defaultProjectName,
          });
        },
        overwrites: ({ results }) => {
          targetDir =
            typeof results.projectName === 'string' ? results.projectName.trim() : targetDir;
          if (!targetDir) {
            throw new Error('Project name must not be empty');
          }
          if (!canSafelyOverwrite(path.resolve(targetDir))) {
            return p.confirm({
              message: `${results.projectName} is not empty. Remove existing files and continue?`,
              initialValue: false,
            });
          }
          return Promise.resolve(true);
        },
        checkOverwrites: ({ results }) => {
          if (!results.overwrites) {
            onCancel();
          }
          return Promise.resolve(true);
        },
        packageName: () => {
          if (isValidPackageName(targetDir)) {
            return Promise.resolve(undefined);
          }
          return p.text({
            message: 'Package name',
            validate: (dir: string | undefined) => {
              if (!isValidPackageName(dir || '')) {
                return 'Invalid package.json name';
              }
            },
          });
        },
        templateName: () => {
          if (!values.choose || values.template || values.example) {
            return Promise.resolve(values.template || values.example || templateNames[0]);
          }
          return p.select({
            message: 'Choose a starter template',
            options: templateNames.map((name) => ({
              label: name,
              value: name,
            })),
          });
        },
      },
      { onCancel },
    );

    return {
      ...results,
      packageName: results.packageName || toValidPackageName(targetDir),
      targetDir,
    };
  } catch (err) {
    if (err instanceof Error) {
      console.log(err.message);
    }
    process.exit(1);
  }
}

function displayUsage() {
  console.log(`
Usage: ${commands.create} [project-name] ${packageManager === 'npm' ? '-- ' : ''}[options]

Options:
  --choose              Choose from the template list
  --template            Specify a template
  --example             Specify an example, such as fs-router/form or a GitHub URL
  --project-name        Specify a project name
  --skip-install        Skip installation of dependencies
  --help                Display this help message
`);
}

async function notifyUpdate() {
  const { name, version } = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  );
  const latest = await new Promise<unknown>((resolve, reject) => {
    https
      .get(
        `https://registry.npmjs.org/${name}/latest`,
        { signal: AbortSignal.timeout(2000) },
        (res) => resolve(json(res)),
      )
      .on('error', reject);
  })
    .then((pkg) => (pkg as { version?: unknown }).version)
    .catch(() => {});
  if (typeof latest === 'string' && version.localeCompare(latest, 'en-US', { numeric: true }) < 0) {
    console.log(`A new version of 'create-waku' is available!`);
    console.log('You can use it by running: ');
    console.log();
    console.log(`    ${commands.create}`);
  }
}

async function init() {
  if (values.help) {
    displayUsage();
    return;
  }

  const exampleOption = await parseExampleOption(values.example);

  const { packageName, templateName, targetDir } = await doPrompts();
  const root = path.resolve(targetDir);

  console.log('Setting up project...');

  // doPrompts exits if the dir is not empty and overwriting was declined
  mkdirSync(root, { recursive: true });
  for (const name of readdirSync(root)) {
    if (name !== '.git') {
      rmSync(path.join(root, name), { recursive: true, force: true });
    }
  }

  if (exampleOption) {
    // If an example repository is provided, clone it.
    await downloadAndExtract(root, exampleOption);
  } else {
    // If an example repository is not provided for cloning, proceed
    // by installing from a template.
    await installTemplate(
      root,
      packageName,
      templateRoot,
      templateName,
      packageManager,
      packageManagerVersion,
    );
  }

  if (values['skip-install']) {
    console.log(`\nDone. Now run:\n`);
    console.log(`${pc.bold(pc.green(`cd ${targetDir}`))}`);
    console.log(`${pc.bold(pc.green(commands.install))}`);
    console.log(`${pc.bold(pc.green(commands.dev))}`);

    return;
  }

  // 1. check packageManager
  // 2. and then install dependencies
  console.log();
  console.log(`Installing dependencies by running ${commands.install}...`);

  const installProcess = spawn(packageManager, ['install'], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    cwd: root,
  });

  installProcess.on('close', (code) => {
    // process exit code
    if (code !== 0) {
      console.log(`Could not execute ${commands.install}. Please run`);
      console.log(`${pc.bold(pc.green(`cd ${targetDir}`))}`);
      console.log(`${pc.bold(pc.green(commands.install))}`);
      console.log(`${pc.bold(pc.green(commands.dev))}`);
      console.log();
      process.exitCode = 1;
    } else {
      console.log(`\nDone. Now run:\n`);
      console.log(`${pc.bold(pc.green(`cd ${targetDir}`))}`);
      console.log(`${pc.bold(pc.green(commands.dev))}`);
      console.log();
    }
  });
}

init()
  .then(notifyUpdate)
  .catch((e) => {
    console.log(e);
    process.exitCode = 1;
  });
