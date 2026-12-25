import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Options, SyncOptions } from 'execa';
import { execa, execaSync } from 'execa';
import { afterEach, beforeAll, describe, expect, onTestFailed, onTestFinished, test } from 'vitest';

const CLI_PATH = path.join(import.meta.dirname, '../../dist/index.js');

const projectName = 'test-waku-app';
const genPath = path.join(import.meta.dirname, projectName);
const genPathWithSubfolder = path.join(import.meta.dirname, '.test', projectName);

const printErrors = (command: string, stdout: any, stderr: any) => {
  console.error('======= command');
  console.error(command);
  console.error('======= stdout');
  console.error(stdout);
  console.error('======= stderr');
  console.error(stderr);
  console.error('=======');
};

const run = <SO extends SyncOptions>(args: string[], options?: SO) => {
  const command = `node ${CLI_PATH} ${args.join(' ')}`;
  const result = execaSync('node', [CLI_PATH, ...args], options);
  onTestFailed(() => printErrors(command, result.stdout, result.stderr));
  return result;
};

const runAsync = <Opts extends Options>(args: string[], options?: Opts) => {
  const command = `node ${CLI_PATH} ${args.join(' ')}`;
  const childProcess = execa('node', [CLI_PATH, ...args], options);
  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];
  childProcess.stdout?.on('data', (chunk) => stdoutLines.push(chunk.toString()));
  childProcess.stderr?.on('data', (chunk) => stderrLines.push(chunk.toString()));
  onTestFailed(() => printErrors(command, stdoutLines.join('\n'), stderrLines.join('\n')));
  return childProcess;
};

const createTempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'create-waku-'));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

// Helper to create a non-empty directory
const createNonEmptyDir = (overrideFolder?: string) => {
  // Create the temporary directory
  const newNonEmptyFolder = overrideFolder || genPath;
  fs.mkdirSync(newNonEmptyFolder, { recursive: true });

  // Create a package.json file
  const pkgJson = path.join(newNonEmptyFolder, 'package.json');
  fs.writeFileSync(pkgJson, '{ "foo": "bar" }');
};

const clearAnyPreviousFolders = () => {
  if (fs.existsSync(genPath)) {
    fs.rmSync(genPath, { recursive: true, force: true });
  }
  if (fs.existsSync(genPathWithSubfolder)) {
    fs.rmSync(genPathWithSubfolder, { recursive: true, force: true });
  }
};

const readDependencies = (filePath: string): string[] => {
  const packageJson = JSON.parse(fs.readFileSync(filePath).toString());
  return Object.keys(packageJson.dependencies || {});
};

// the index of the template determines how many times to press "down" to select it
type TemplateCaseArgs = { name: string; index: number; dependencies: string[] };

const templateChooseCases = (() => {
  // grab the current list of templates
  const templatesRootPath = path.join(import.meta.dirname, '../../templates');
  const templates = fs.readdirSync(templatesRootPath).sort();

  const seenDependencies: Set<string>[] = [];

  const cases: TemplateCaseArgs[] = [];

  // for each template, get the dependencies from the package.json
  // TODO there might be a better way to determine what template was actually chosen
  templates.forEach((templateName, templateIndex) => {
    const filePath = path.join(templatesRootPath, templateName, 'package.json');
    const dependencies = readDependencies(filePath);
    // filter templates so that only unique dependency combinations are tested
    for (const seen of seenDependencies) {
      if (dependencies.length === seen.size && dependencies.every((item) => seen.has(item))) {
        return;
      }
    }
    seenDependencies.push(new Set(dependencies));
    cases.push({
      name: templateName,
      index: templateIndex,
      dependencies: dependencies,
    });
  });
  return cases;
})();

describe('create-waku CLI with args', () => {
  beforeAll(() => clearAnyPreviousFolders());
  afterEach(() => clearAnyPreviousFolders());

  test('prompts for the project name if none supplied', () => {
    const terminal = 'Object.assign(process.stdin, { isTTY: true, setRawMode() {} })';
    const { stdout } = run([], {
      env: { NODE_OPTIONS: `--import="data:text/javascript,${encodeURIComponent(terminal)}"` },
    });
    expect(stdout).toContain('Project Name');
  });

  test('uses the default project name without a terminal', () => {
    const cwd = createTempDir();
    const { stdout } = run(['--skip-install'], { cwd });
    expect(stdout).not.toContain('Project Name');
    expect(fs.existsSync(path.join(cwd, 'waku-project/package.json'))).toBe(true);
  });

  test('accepts the project name as an argument', () => {
    const cwd = createTempDir();
    run([projectName, '--skip-install'], { cwd });
    expect(fs.existsSync(path.join(cwd, projectName, 'package.json'))).toBe(true);
  });

  test('rejects a second argument', () => {
    const cwd = createTempDir();
    const { stdout, exitCode } = run([projectName, 'fs-router/form'], { cwd, reject: false });
    expect(stdout).toContain('Unexpected argument "fs-router/form"');
    expect(exitCode).toBe(1);
    expect(fs.readdirSync(cwd)).toEqual([]);
  });

  test('should not prompt for the project name if supplied', () => {
    const { stdout } = run(['--project-name', projectName], {
      cwd: __dirname,
      timeout: 30000,
      reject: false,
    });
    expect(stdout).not.toContain('Project Name');
  }, 15000);

  test('prompts for the template selection', () => {
    const { stdout } = run(['--project-name', projectName, '--choose']);
    expect(stdout).toContain('Choose a starter template');
  });

  test('asks to overwrite non-empty target directory', () => {
    createNonEmptyDir();
    const { stdout } = run(['--project-name', projectName], {
      cwd: import.meta.dirname,
    });
    expect(stdout).toContain(`${projectName} is not empty. Remove existing files and continue?`);
  });

  test('keeps existing files when overwriting is declined', async () => {
    createNonEmptyDir();
    const cmd = runAsync(['--project-name', projectName, '--skip-install'], {
      cwd: import.meta.dirname,
      reject: false,
    });
    cmd.stdin.write('n');
    cmd.stdin.end();
    const { stdout, exitCode } = await cmd;
    expect(stdout).toContain('Operation cancelled');
    expect(stdout).not.toContain('Setting up project...');
    expect(exitCode).toBe(0);
    expect(fs.readFileSync(path.join(genPath, 'package.json'), 'utf8')).toBe('{ "foo": "bar" }');
  });

  test('asks to overwrite a non-empty target directory named through a missing directory', () => {
    createNonEmptyDir();
    const { stdout } = run(['--project-name', `missing/../${projectName}`], {
      cwd: import.meta.dirname,
    });
    expect(stdout).toContain('is not empty. Remove existing files and continue?');
  });

  test('keeps existing files when the overwrite prompt gets a bare Enter', async () => {
    createNonEmptyDir();
    const cmd = runAsync(['--project-name', projectName, '--skip-install'], {
      cwd: import.meta.dirname,
      reject: false,
    });
    cmd.stdin.write('\r');
    cmd.stdin.end();
    const { stdout } = await cmd;
    expect(stdout).toContain('Operation cancelled');
    expect(fs.readFileSync(path.join(genPath, 'package.json'), 'utf8')).toBe('{ "foo": "bar" }');
  });

  test('keeps the git repository when overwriting is confirmed', async () => {
    createNonEmptyDir();
    fs.mkdirSync(path.join(genPath, '.git'));
    fs.writeFileSync(path.join(genPath, 'notes.txt'), '');
    const cmd = runAsync(['--project-name', projectName, '--skip-install'], {
      cwd: import.meta.dirname,
      reject: false,
    });
    cmd.stdin.write('y');
    cmd.stdin.end();
    const { stdout } = await cmd;
    expect(stdout).toContain('Setting up project...');
    const names = fs.readdirSync(genPath);
    expect(names).toContain('.git');
    expect(names).toContain('src');
    expect(names).not.toContain('notes.txt');
  });

  test('does not ask to overwrite a directory that holds only a git repository', () => {
    fs.mkdirSync(path.join(genPath, '.git'), { recursive: true });
    const { stdout } = run(['--project-name', projectName, '--skip-install'], {
      cwd: import.meta.dirname,
    });
    expect(stdout).not.toContain('is not empty');
    expect(stdout).toContain('Setting up project...');
    expect(fs.readdirSync(genPath)).toContain('.git');
  });

  test('rejects a whitespace-only project name without touching cwd', () => {
    createNonEmptyDir();
    const { stdout, exitCode } = run(['--project-name', ' ', '--skip-install'], {
      cwd: genPath,
      reject: false,
    });
    expect(stdout).toContain('Project name must not be empty');
    expect(stdout).not.toContain('Setting up project...');
    expect(exitCode).toBe(1);
    expect(fs.readdirSync(genPath)).toEqual(['package.json']);
    expect(fs.readFileSync(path.join(genPath, 'package.json'), 'utf8')).toBe('{ "foo": "bar" }');
  });

  test('rejects an empty project name without touching cwd', () => {
    createNonEmptyDir();
    const { stdout, exitCode } = run(['--project-name=', '--skip-install'], {
      cwd: genPath,
      reject: false,
    });
    expect(stdout).toContain('Project name must not be empty');
    expect(stdout).not.toContain('Setting up project...');
    expect(exitCode).toBe(1);
    expect(fs.readdirSync(genPath)).toEqual(['package.json']);
    expect(fs.readFileSync(path.join(genPath, 'package.json'), 'utf8')).toBe('{ "foo": "bar" }');
  });

  test('exits with an error when the project directory cannot be created', () => {
    const cwd = createTempDir();
    fs.writeFileSync(path.join(cwd, '@scope'), '');
    const { stdout, exitCode } = run(['@scope/app', '--skip-install'], { cwd, reject: false });
    expect(stdout).toContain('Setting up project...');
    expect(exitCode).toBe(1);
  });

  test('exits with an error when the dependencies cannot be installed', () => {
    const cwd = createTempDir();
    const { stdout, exitCode } = run([projectName], {
      cwd,
      env: {
        npm_config_user_agent: 'npm',
        npm_config_offline: 'true',
        npm_config_cache: path.join(cwd, 'empty-cache'),
      },
      reject: false,
    });
    expect(stdout).toContain('Could not execute npm install.');
    expect(exitCode).toBe(1);
  });

  test('asks to overwrite non-empty target directory with subfolder', () => {
    createNonEmptyDir(genPathWithSubfolder);
    const { stdout } = run(['--project-name', `.test/${projectName}`], {
      cwd: import.meta.dirname,
    });
    expect(stdout).toContain(
      `.test/${projectName} is not empty. Remove existing files and continue?`,
    );
  });

  test('displays help message with --help flag', () => {
    const { stdout } = run(['--help'], { cwd: import.meta.dirname });
    expect(stdout).toContain('Usage:');
    expect(stdout).toContain('Options:');
    expect(stdout).toContain('--choose');
    expect(stdout).toContain('--template');
    expect(stdout).toContain('--example');
    expect(stdout).toContain('--project-name');
  });

  test('writes nothing to the temp directory', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'create-waku-'));
    run(['--help'], { env: { TMPDIR: tmpDir, TEMP: tmpDir, TMP: tmpDir } });
    expect(fs.readdirSync(tmpDir)).toEqual([]);
  });

  test('accepts template option from command line', () => {
    const { stdout } = run(['--project-name', projectName, '--template', '01_basic'], {
      cwd: import.meta.dirname,
    });
    expect(stdout).toContain('Setting up project...');
  }, 10000);

  test.each(['npm/12.0.0', 'bun/1.4.4'] as const)(
    'marks the webpack peer as optional for %s',
    (manager) => {
      const result = run(['--project-name', projectName, '--skip-install'], {
        cwd: import.meta.dirname,
        extendEnv: false,
        env: { PATH: process.env.PATH, npm_config_user_agent: manager },
      });
      const pkg = JSON.parse(fs.readFileSync(path.join(genPath, 'package.json'), 'utf8'));
      expect(pkg.packageExtensions).toHaveProperty(
        'react-server-dom-webpack.peerDependenciesMeta.webpack.optional',
        true,
      );
      expect(result.stderr).not.toContain('webpack will be installed');
    },
  );

  test.each(['', 'npm/11.4.2', 'bun/1.4.3'] as const)(
    'warns and omits packageExtensions for "%s"',
    (manager) => {
      const result = run(['--project-name', projectName, '--skip-install'], {
        cwd: import.meta.dirname,
        extendEnv: false,
        env: { PATH: process.env.PATH, npm_config_user_agent: manager },
      });
      const pkg = JSON.parse(fs.readFileSync(path.join(genPath, 'package.json'), 'utf8'));
      expect(pkg).not.toHaveProperty('packageExtensions');
      expect(result.stderr).toContain('webpack will be installed');
    },
  );

  test('skips creating pnpm-workspace.yaml for pnpm/10.4.1', () => {
    const cwd = createTempDir();
    const result = run(['--project-name', projectName, '--skip-install'], {
      cwd,
      extendEnv: false,
      env: { PATH: process.env.PATH, npm_config_user_agent: 'pnpm/10.4.1' },
    });
    const appDir = path.join(cwd, projectName);
    expect(fs.existsSync(path.join(appDir, 'package.json'))).toBe(true);
    expect(fs.existsSync(path.join(appDir, 'pnpm-workspace.yaml'))).toBe(false);
    expect(result.stderr).toContain('Use pnpm 10.5.0 or later');
  });

  test('marks the webpack peer as optional for pnpm/10.5.0', () => {
    const cwd = createTempDir();
    run(['--project-name', projectName, '--skip-install'], {
      cwd,
      extendEnv: false,
      env: { PATH: process.env.PATH, npm_config_user_agent: 'pnpm/10.5.0' },
    });
    const config = fs.readFileSync(path.join(cwd, projectName, 'pnpm-workspace.yaml'), 'utf8');
    expect(config).toContain(`packageExtensions:
  'react-server-dom-webpack@*':
    peerDependenciesMeta:
      webpack:
        optional: true`);
  });

  test.each([
    ['npm/12.0.0', '01_basic'],
    ['pnpm/10.5.0', '02_basic-js'],
  ] as const)('scaffolds files that pass oxfmt --check for %s with %s', (manager, template) => {
    const cwd = createTempDir();
    run(['--project-name', projectName, '--template', template, '--skip-install'], {
      cwd,
      extendEnv: false,
      env: { PATH: process.env.PATH, npm_config_user_agent: manager },
    });
    const { exitCode, stdout } = execaSync('oxfmt', ['--check'], {
      cwd: path.join(cwd, projectName),
      preferLocal: true,
      localDir: import.meta.dirname,
      reject: false,
    });
    expect(exitCode, stdout).toBe(0);
  });

  test.each([
    ['pnpm-workspace.yaml', "packages:\n  - 'apps/*'\n"],
    ['package.json', '{ "workspaces": ["apps/*"] }'],
  ])('reuses an ancestor workspace declared in %s', (file, content) => {
    const root = createTempDir();
    const cwd = path.join(root, 'apps');
    fs.mkdirSync(cwd);
    fs.writeFileSync(path.join(root, file), content);
    run(['--project-name', projectName, '--skip-install'], {
      cwd,
      extendEnv: false,
      env: { PATH: process.env.PATH, npm_config_user_agent: 'pnpm/10.5.0' },
    });
    const appDir = path.join(cwd, projectName);
    expect(fs.existsSync(path.join(appDir, 'package.json'))).toBe(true);
    expect(fs.existsSync(path.join(appDir, 'pnpm-workspace.yaml'))).toBe(false);
  });

  test('reuses an ancestor workspace reached through a symlink', async () => {
    const root = createTempDir();
    fs.mkdirSync(path.join(root, 'monorepo', 'apps'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'monorepo', 'pnpm-workspace.yaml'),
      "packages:\n  - 'apps/*'\n",
    );
    fs.symlinkSync(path.join(root, 'monorepo', 'apps'), path.join(root, 'linked-apps'), 'junction');
    const cmd = runAsync(['--project-name', `linked-apps/${projectName}`, '--skip-install'], {
      cwd: root,
      extendEnv: false,
      env: { PATH: process.env.PATH, npm_config_user_agent: 'pnpm/10.5.0' },
    });
    cmd.stdin.write(`${projectName}\r`);
    cmd.stdin.end();
    await cmd;
    const appDir = path.join(root, 'monorepo', 'apps', projectName);
    expect(fs.existsSync(path.join(appDir, 'package.json'))).toBe(true);
    expect(fs.existsSync(path.join(appDir, 'pnpm-workspace.yaml'))).toBe(false);
  });

  test('scaffolds under an ancestor package.json with a BOM', () => {
    const cwd = createTempDir();
    fs.writeFileSync(path.join(cwd, 'package.json'), '\uFEFF{}');
    run(['--project-name', projectName, '--skip-install'], {
      cwd,
      extendEnv: false,
      env: { PATH: process.env.PATH, npm_config_user_agent: 'pnpm/10.5.0' },
    });
    expect(fs.existsSync(path.join(cwd, projectName, 'pnpm-workspace.yaml'))).toBe(true);
  });

  test('rejects an unknown template with a helpful message', () => {
    const { stdout, stderr, exitCode } = run(
      ['--project-name', projectName, '--template', 'does-not-exist'],
      { cwd: import.meta.dirname, reject: false },
    );
    const output = stdout + stderr;
    expect(output).toContain('Unknown template "does-not-exist"');
    expect(output).toContain('--example');
    expect(exitCode).not.toBe(0);
  }, 10000);

  test.each([
    'https://github.com/wakujs/waku-examples/tree/main/fs-router/basic',
    'fs-router/basic',
  ])(
    'accepts example option %s from command line',
    { timeout: 30000, retry: process.env.CI ? 3 : 0 },
    (example) => {
      run(['--project-name', projectName, '--example', example, '--skip-install'], {
        cwd: import.meta.dirname,
        env: {
          NODE_OPTIONS: `--import=${pathToFileURL(path.join(import.meta.dirname, 'github-token-preload.js')).href}`,
        },
        timeout: 30000,
        reject: false,
      });
      expect(fs.readdirSync(genPath)).toContain('package.json');
    },
  );

  test('shows installation instructions after setup', () => {
    const { stdout } = run(['--project-name', projectName, '--template', '01_basic'], {
      cwd: import.meta.dirname,
      timeout: 30000,
      reject: false,
    });

    expect(stdout).toContain('Installing dependencies by running');
  }, 10000);

  test('handles choose flag to explicitly prompt for template', () => {
    const { stdout } = run(['--project-name', projectName, '--choose'], {
      cwd: import.meta.dirname,
    });
    expect(stdout).toContain('Choose a starter template');
  });

  test('starts installation process after template selection', () => {
    const { stdout } = run(['--project-name', projectName, '--template', '01_basic'], {
      cwd: import.meta.dirname,
      timeout: 30000,
      reject: false,
    });
    expect(stdout).toContain('Setting up project...');
    expect(stdout).toContain('Installing dependencies by running');
  }, 10000);

  test('shows completion message with instructions', () => {
    const { stdout } = run(
      ['--project-name', projectName, '--template', '01_basic', '--skip-install'],
      { cwd: import.meta.dirname, reject: false },
    );

    // Check for either successful installation or manual instructions
    const hasCompletionMessage =
      stdout.includes('Now run:') ||
      stdout.includes('Could not execute') ||
      stdout.includes('Done. Now run:');

    expect(hasCompletionMessage).toBe(true);
  });

  test.each(templateChooseCases)(
    'interactively choosing template #$index: $name',
    // this tests the --choose option is used when picking a template
    async ({ dependencies, index }: TemplateCaseArgs) => {
      const cmd = runAsync(['--project-name', projectName, '--choose', '--skip-install'], {
        cwd: import.meta.dirname,
        reject: false,
      });
      // We input 'j' (vimspeak for down) x times depending on the template's index
      // \r\n simulates enter
      const keyStrokes = new Array(index).fill('j').join('');
      cmd.stdin.write(`${keyStrokes}\r\n`);
      // close stdin otherwise the process will hang and test will timeout
      cmd.stdin.end();
      await cmd;
      const packageJsonPath = path.join(genPath, 'package.json');
      expect(fs.existsSync(packageJsonPath)).toBe(true);
      const actualDependencies = readDependencies(packageJsonPath);
      expect(new Set(actualDependencies)).toEqual(new Set(dependencies));
    },
  );
});
