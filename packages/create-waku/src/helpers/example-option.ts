import { Readable } from 'node:stream';
import type { ReadableStream } from 'stream/web';
import pc from 'picocolors';
import * as tar from 'tar';

type RepoInfo = {
  username: string | undefined;
  name: string | undefined;
  branch: string | undefined;
  filePath: string | undefined;
};

// GitHub allows 60 unauthenticated API requests per hour per IP address.
const githubApiHeaders = process.env.GITHUB_TOKEN
  ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
  : {};

async function isUrlOk(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'HEAD', headers: githubApiHeaders });
    return res.status === 200;
  } catch {
    return false;
  }
}

// Part of the GitHub "Get a repository" API response type.
// https://docs.github.com/en/rest/repos/repos?apiVersion=2022-11-28#get-a-repository
interface GetRepoInfo {
  default_branch: string;
}
async function fetchRepoInfo(url: URL): Promise<RepoInfo | undefined> {
  const [, username, name, t, _branch, ...file] = url.pathname.split('/');
  const filePath = file.join('/');

  if (
    // Support repos whose entire purpose is to be a waku example, e.g.
    // https://github.com/:username/:my-cool-waku-example-repo-name.
    t === undefined ||
    // Support GitHub URL that ends with a trailing slash, e.g.
    // https://github.com/:username/:my-cool-waku-example-repo-name/
    // In this case "t" will be an empty string while the next part "_branch" will be undefined
    (t === '' && _branch === undefined)
  ) {
    try {
      const infoResponse = await fetch(
        `https://api.github.com/repos/${username}/${name}`,
        { headers: githubApiHeaders },
      );
      if (infoResponse.status !== 200) {
        return;
      }

      const info = (await infoResponse.json()) as GetRepoInfo;
      return { username, name, branch: info['default_branch'], filePath };
    } catch {
      return;
    }
  }

  if (username && name && _branch && t === 'tree') {
    return { username, name, branch: _branch, filePath };
  }
}

function hasRepo({
  username,
  name,
  branch,
  filePath,
}: RepoInfo): Promise<boolean> {
  const contentsUrl = `https://api.github.com/repos/${username}/${name}/contents`;
  const packagePath = `${filePath ? `/${filePath}` : ''}/package.json`;

  return isUrlOk(contentsUrl + packagePath + `?ref=${branch}`);
}

async function downloadTarStream(url: string) {
  const res = await fetch(url);

  if (!res.body) {
    throw new Error(`Failed to download: ${url}`);
  }

  return Readable.fromWeb(res.body as ReadableStream);
}

async function downloadAndExtractRepo(
  root: string,
  { username, name, branch, filePath }: RepoInfo,
) {
  await tar.x({
    input: await downloadTarStream(
      `https://codeload.github.com/${username}/${name}/tar.gz/${branch}`,
    ),
    cwd: root,
    strip: filePath ? filePath.split('/').length + 1 : 1,
    filter: (p) =>
      p.startsWith(
        `${name}-${branch?.replace(/\//g, '-')}${
          filePath ? `/${filePath}/` : '/'
        }`,
      ),
  });
}

function getValidURL(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch (error) {
    const err = error as Error & { code: string | undefined };
    if (err.code !== 'ERR_INVALID_URL') {
      console.error(error);
      process.exit(1);
    }
  }
}

type ParsedExampleOption = {
  example: string;
  repoInfo: RepoInfo;
};

export async function parseExampleOption(
  example: string | undefined,
): Promise<ParsedExampleOption | null> {
  if (!example) {
    return null;
  }

  const repoUrl = getValidURL(example);

  if (!repoUrl) {
    console.error(
      `Not a valid URL ${pc.red(
        `"${example}"`,
      )}. Please check the URL syntax and try again.`,
    );
    process.exit(1);
  }

  // NOTE check github origin
  if (
    repoUrl.origin !== 'https://github.com' &&
    repoUrl.origin !== 'https://www.github.com'
  ) {
    console.error(
      `Invalid URL: ${pc.red(
        `"${example}"`,
      )}. Only GitHub repositories are supported. Please use a GitHub URL and try again.`,
    );
    process.exit(1);
  }

  const repoInfo = await fetchRepoInfo(repoUrl);
  // NOTE validate reproInfo
  if (!repoInfo) {
    console.error(
      `Found invalid GitHub URL: ${pc.red(
        `"${example}"`,
      )}. Please fix the URL and try again.`,
    );
    process.exit(1);
  }

  // NOTE Do the repo exist?
  if (!(await hasRepo(repoInfo))) {
    console.error(
      `Could not locate the repository for ${pc.red(
        `"${example}"`,
      )}. Please check that the repository exists and try again.`,
    );
    process.exit(1);
  }

  return { example, repoInfo };
}

export async function downloadAndExtract(
  root: string,
  { example, repoInfo }: ParsedExampleOption,
): Promise<void> {
  console.log(
    `Downloading files from repo ${pc.cyan(example)}. This might take a moment.
`,
  );
  await downloadAndExtractRepo(root, repoInfo);
}
