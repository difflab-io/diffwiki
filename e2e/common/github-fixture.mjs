import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// api -------------------------------------------------------------------------

const execFileAsync = promisify(execFile);
const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(THIS_DIR, '../..');
export const BIN = path.join(REPO_ROOT, 'apps/diffwiki/dist/bin.js');
export const DEFAULT_LIVE_REPO = 'difflab-io/diffwiki-e2e';
export const LIVE_OUTPUTS_DIR = path.join(REPO_ROOT, 'e2e/outputs/live');
export const GITHUB_FIXTURES_DIR = path.join(THIS_DIR, 'fixtures/github');

export function isLiveGitHubMode() {
  return process.env.DIFFWIKI_LIVE_E2E === '1';
}

export function resolveLiveRepo() {
  return process.env.DIFFWIKI_E2E_REPO?.trim() || DEFAULT_LIVE_REPO;
}

export async function runCmd(command, args, opts) {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      cwd: opts?.cwd,
      env: opts?.env ? { ...process.env, ...opts.env } : process.env,
      maxBuffer: 20 * 1024 * 1024,
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return {
      code: typeof err?.code === 'number' ? err.code : 1,
      stdout: err?.stdout ?? '',
      stderr: err?.stderr ?? String(err),
    };
  }
}

export async function runCmdChecked(command, args, opts) {
  const res = await runCmd(command, args, opts);
  if (res.code !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed (${res.code}): ${(res.stderr || res.stdout).trim()}`);
  }
  return res;
}

export async function runCli(args, homeDir, cwd) {
  return runCmd(process.execPath, [BIN, ...args], {
    cwd,
    env: { DIFFWIKI_HOME: homeDir },
  });
}

/**
 * Create an isolated GitHub E2E context.
 * - Default (CI): seeds a local bare Git repo with ruleset-enforcing pre-receive
 *   hook and a stateful `gh` shim backed by committed JSON fixtures in
 *   `e2e/common/fixtures/github/`.
 * - Live (`DIFFWIKI_LIVE_E2E=1`): runs directly against `DIFFWIKI_E2E_REPO`
 *   (default `difflab-io/diffwiki-e2e`), optionally refreshing committed JSON
 *   fixtures when `DIFFWIKI_RECORD_FIXTURES=1`.
 */
export async function createGitHubRunContext(prefix = 'run') {
  const isLive = isLiveGitHubMode();
  const repo = resolveLiveRepo();
  const remoteUrl = `https://github.com/${repo}.git`;
  const stamp = new Date()
    .toISOString()
    .replace(/[-:T.Z]/g, '')
    .slice(0, 14);
  const rand = crypto.randomBytes(3).toString('hex');
  const runId = `${prefix}-${stamp}-${rand}`;
  const workDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), `dw-gh-e2e-${runId}-`)));
  const homeDir = path.join(workDir, 'home');
  await fs.mkdir(homeDir, { recursive: true });
  await fs.mkdir(LIVE_OUTPUTS_DIR, { recursive: true });

  const prevEnv = {
    DIFFWIKI_HOME: process.env.DIFFWIKI_HOME,
    PATH: process.env.PATH,
    GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
    GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM,
  };

  if (isLive) {
    if (process.env.DIFFWIKI_RECORD_FIXTURES === '1') {
      await recordLiveGitHubFixtures(repo);
    }
    process.env.DIFFWIKI_HOME = homeDir;
    return {
      repo,
      remoteUrl,
      runId,
      isLive: true,
      workDir,
      homeDir,
      outputsDir: LIVE_OUTPUTS_DIR,
      env: { ...process.env, DIFFWIKI_HOME: homeDir },
      createdBranches: new Set(),
      createdPrNumbers: new Set(),
      prevEnv,
    };
  }

  const bareRemoteDir = await seedOfflineBareRepo(workDir);
  const gitConfigPath = path.join(workDir, 'gitconfig');
  const gitConfigBody = [
    '[user]',
    '\tname = diffwiki-e2e',
    '\temail = diffwiki-e2e@users.noreply.github.com',
    `[url "${bareRemoteDir}"]`,
    `\tinsteadOf = https://github.com/${repo}.git`,
    `\tinsteadOf = https://github.com/${repo}`,
    '',
  ].join('\n');
  await fs.writeFile(gitConfigPath, gitConfigBody, 'utf8');

  const binDir = path.join(workDir, 'bin');
  await fs.mkdir(binDir, { recursive: true });
  const statePath = path.join(workDir, 'gh-state.json');
  await fs.writeFile(statePath, JSON.stringify({ nextPrNumber: 1, prs: [] }, null, 2), 'utf8');
  await writeOfflineGhShim(path.join(binDir, 'gh'), {
    repo,
    bareRemoteDir,
    fixturesDir: GITHUB_FIXTURES_DIR,
    statePath,
  });

  const nextPath = `${binDir}${path.delimiter}${process.env.PATH ?? ''}`;
  process.env.DIFFWIKI_HOME = homeDir;
  process.env.PATH = nextPath;
  process.env.GIT_CONFIG_GLOBAL = gitConfigPath;
  process.env.GIT_CONFIG_NOSYSTEM = '1';

  return {
    repo,
    remoteUrl,
    runId,
    isLive: false,
    workDir,
    homeDir,
    outputsDir: LIVE_OUTPUTS_DIR,
    bareRemoteDir,
    env: {
      ...process.env,
      DIFFWIKI_HOME: homeDir,
      PATH: nextPath,
      GIT_CONFIG_GLOBAL: gitConfigPath,
      GIT_CONFIG_NOSYSTEM: '1',
    },
    createdBranches: new Set(),
    createdPrNumbers: new Set(),
    prevEnv,
  };
}

export async function writeLiveArtifact(name, content) {
  await fs.mkdir(LIVE_OUTPUTS_DIR, { recursive: true });
  const file = path.join(LIVE_OUTPUTS_DIR, name);
  await fs.writeFile(file, content, 'utf8');
  return file;
}

export async function cleanupGitHubRunContext(ctx) {
  try {
    if (ctx.isLive) {
      for (const prNumber of ctx.createdPrNumbers) {
        await runCmd('gh', ['pr', 'close', String(prNumber), '--repo', ctx.repo, '--delete-branch']);
      }
      for (const branch of ctx.createdBranches) {
        await runCmd('gh', ['api', '-X', 'DELETE', `repos/${ctx.repo}/git/refs/heads/${encodeGitRef(branch)}`]);
      }
    }
  } finally {
    for (const [key, value] of Object.entries(ctx.prevEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await fs.rm(ctx.workDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

// helpers ---------------------------------------------------------------------

function encodeGitRef(branch) {
  return branch
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

async function recordLiveGitHubFixtures(repo) {
  await fs.mkdir(GITHUB_FIXTURES_DIR, { recursive: true });
  const repoOut = await runCmdChecked('gh', [
    'api',
    `repos/${repo}`,
    '--jq',
    '{full_name, default_branch, clone_url, permissions}',
  ]);
  await fs.writeFile(
    path.join(GITHUB_FIXTURES_DIR, 'repo.json'),
    `${JSON.stringify(JSON.parse(repoOut.stdout), null, 2)}\n`,
    'utf8',
  );
  const rulesetsOut = await runCmdChecked('gh', ['api', `repos/${repo}/rulesets?includes_parents=true`]);
  const rulesets = JSON.parse(rulesetsOut.stdout);
  await fs.writeFile(path.join(GITHUB_FIXTURES_DIR, 'rulesets.json'), `${JSON.stringify(rulesets, null, 2)}\n`, 'utf8');
  for (const rs of rulesets) {
    const detailOut = await runCmdChecked('gh', ['api', `repos/${repo}/rulesets/${rs.id}`]);
    await fs.writeFile(
      path.join(GITHUB_FIXTURES_DIR, `ruleset-${rs.id}.json`),
      `${JSON.stringify(JSON.parse(detailOut.stdout), null, 2)}\n`,
      'utf8',
    );
  }
}

async function seedOfflineBareRepo(workDir) {
  const bareDir = path.join(workDir, 'remote.git');
  const seedDir = path.join(workDir, 'seed-work');
  await fs.mkdir(bareDir, { recursive: true });
  await fs.mkdir(seedDir, { recursive: true });

  const cleanEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1' };
  await runCmdChecked('git', ['init', '--bare', '-b', 'main', bareDir], { env: cleanEnv });
  await runCmdChecked('git', ['init', '-b', 'main', seedDir], { env: cleanEnv });
  await runCmdChecked('git', ['config', 'user.name', 'diffwiki-e2e'], { cwd: seedDir, env: cleanEnv });
  await runCmdChecked('git', ['config', 'user.email', 'diffwiki-e2e@users.noreply.github.com'], {
    cwd: seedDir,
    env: cleanEnv,
  });

  const seedRaw = JSON.parse(await fs.readFile(path.join(GITHUB_FIXTURES_DIR, 'seed.json'), 'utf8'));
  for (const [relPath, content] of Object.entries(seedRaw.files)) {
    const abs = path.join(seedDir, relPath);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content, 'utf8');
  }
  await runCmdChecked('git', ['add', '-A'], { cwd: seedDir, env: cleanEnv });
  await runCmdChecked('git', ['commit', '-m', 'docs: seed diffwiki-e2e fixture'], { cwd: seedDir, env: cleanEnv });
  await runCmdChecked('git', ['remote', 'add', 'origin', bareDir], { cwd: seedDir, env: cleanEnv });
  await runCmdChecked('git', ['push', '-u', 'origin', 'main'], { cwd: seedDir, env: cleanEnv });
  await runCmdChecked('git', ['symbolic-ref', 'HEAD', 'refs/heads/main'], { cwd: bareDir, env: cleanEnv });

  await installRulesetPreReceiveHook(bareDir);
  await fs.rm(seedDir, { recursive: true, force: true });
  return bareDir;
}

async function installRulesetPreReceiveHook(bareDir) {
  const hookPath = path.join(bareDir, 'hooks', 'pre-receive');
  const script = `#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const fixturesDir = ${JSON.stringify(GITHUB_FIXTURES_DIR)};
const rulesets = JSON.parse(fs.readFileSync(path.join(fixturesDir, 'rulesets.json'), 'utf8'));
const details = rulesets
  .filter((r) => r.enforcement === 'active')
  .map((r) => JSON.parse(fs.readFileSync(path.join(fixturesDir, \`ruleset-\${r.id}.json\`), 'utf8')));

function matchesRef(refName, pattern) {
  if (pattern === '~DEFAULT_BRANCH') return refName === 'refs/heads/main';
  if (pattern.endsWith('/**')) return refName.startsWith(pattern.slice(0, -2));
  return refName === pattern;
}

const zero = '0000000000000000000000000000000000000000';
const input = fs.readFileSync(0, 'utf8').trim();
if (!input) process.exit(0);

for (const line of input.split('\\n')) {
  const [oldRev, newRev, refName] = line.trim().split(/\\s+/);
  if (!refName) continue;
  for (const rs of details) {
    const includes = rs.conditions?.ref_name?.include ?? [];
    const excludes = rs.conditions?.ref_name?.exclude ?? [];
    const matched = includes.some((p) => matchesRef(refName, p)) && !excludes.some((p) => matchesRef(refName, p));
    if (!matched) continue;
    const ruleTypes = new Set((rs.rules ?? []).map((r) => r.type));
    if (newRev === zero && ruleTypes.has('deletion')) {
      console.error(\`error: GH013: Repository rule violations found for \${refName}. Cannot delete protected branch.\`);
      process.exit(1);
    }
    if (oldRev !== zero && newRev !== zero && ruleTypes.has('non_fast_forward')) {
      try {
        execFileSync('git', ['merge-base', '--is-ancestor', oldRev, newRev], { stdio: 'ignore' });
      } catch {
        console.error(\`error: GH013: Repository rule violations found for \${refName}. Non-fast-forward updates are not allowed.\`);
        process.exit(1);
      }
    }
  }
}
`;
  await fs.writeFile(hookPath, script, 'utf8');
  await fs.chmod(hookPath, 0o755);
}

async function writeOfflineGhShim(shimPath, cfg) {
  const script = `#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const CFG = ${JSON.stringify(cfg)};
const args = process.argv.slice(2);

function readState() {
  return JSON.parse(fs.readFileSync(CFG.statePath, 'utf8'));
}

function writeState(state) {
  fs.writeFileSync(CFG.statePath, JSON.stringify(state, null, 2), 'utf8');
}

function gitBare(gitArgs) {
  return execFileSync('git', ['--git-dir', CFG.bareRemoteDir, ...gitArgs], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' },
  });
}

function getFlag(flagNames) {
  for (let i = 0; i < args.length; i++) {
    if (flagNames.includes(args[i]) && i + 1 < args.length) return args[i + 1];
  }
  return undefined;
}

function hasFlag(flagNames) {
  return args.some((a) => flagNames.includes(a));
}

function extractJq(obj, expr) {
  if (!expr) return JSON.stringify(obj);
  if (expr === '.permissions.push') return String(Boolean(obj?.permissions?.push));
  if (expr === '.login') return String(obj?.login ?? '');
  if (expr === '.clone_url') return String(obj?.clone_url ?? '');
  return JSON.stringify(obj);
}

function computePrFiles(baseRef, headRef) {
  try {
    const out = gitBare(['diff', '--name-only', \`refs/heads/\${baseRef}...refs/heads/\${headRef}\`]).trim();
    if (!out) return [];
    return out.split('\\n').filter(Boolean).map((p) => ({ path: p }));
  } catch {
    return [];
  }
}

function computePrCommits(baseRef, headRef) {
  try {
    const sep = '---DW-COMMIT-END---';
    const raw = gitBare(['log', '--reverse', \`--format=%s%x1f%b\${sep}\`, \`refs/heads/\${baseRef}..refs/heads/\${headRef}\`]);
    return raw
      .split(sep)
      .map((chunk) => chunk.trim())
      .filter(Boolean)
      .map((chunk) => {
        const [headline = '', body = ''] = chunk.split('\\x1f');
        return { messageHeadline: headline.trim(), messageBody: body.trim() };
      });
  } catch {
    return [];
  }
}

if (args[0] === '--version') {
  console.log('gh version 2.60.0 (recorded-fixture)');
  process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'status') {
  console.log('github.com\\n  ✓ Logged in to github.com account diffwiki-e2e');
  process.exit(0);
}

if (args[0] === 'api') {
  const method = getFlag(['-X', '--method']) ?? 'GET';
  const jq = getFlag(['--jq']);
  const endpoint = args.slice(1).find((a, idx, arr) => !a.startsWith('-') && arr[idx - 1] !== '-X' && arr[idx - 1] !== '--method' && arr[idx - 1] !== '--jq') ?? '';

  if (method === 'DELETE' && endpoint.includes('/git/refs/heads/')) {
    const encoded = endpoint.split('/git/refs/heads/')[1];
    const branch = encoded.split('/').map(decodeURIComponent).join('/');
    try {
      gitBare(['update-ref', '-d', \`refs/heads/\${branch}\`]);
    } catch {
      /* already deleted */
    }
    process.exit(0);
  }

  if (endpoint === 'user') {
    console.log(extractJq({ login: 'diffwiki-e2e' }, jq));
    process.exit(0);
  }

  if (endpoint.startsWith(\`repos/\${CFG.repo}/rulesets\`)) {
    const idMatch = /\\/rulesets\\/(\\d+)$/.exec(endpoint);
    const file = idMatch ? \`ruleset-\${idMatch[1]}.json\` : 'rulesets.json';
    const data = JSON.parse(fs.readFileSync(path.join(CFG.fixturesDir, file), 'utf8'));
    console.log(extractJq(data, jq));
    process.exit(0);
  }

  if (endpoint === \`repos/\${CFG.repo}\`) {
    const data = JSON.parse(fs.readFileSync(path.join(CFG.fixturesDir, 'repo.json'), 'utf8'));
    console.log(extractJq(data, jq));
    process.exit(0);
  }

  console.error(\`offline gh shim: unsupported api call: \${method} \${endpoint}\`);
  process.exit(1);
}

if (args[0] === 'pr') {
  const sub = args[1];
  const state = readState();

  if (sub === 'list') {
    const head = getFlag(['--head']);
    const base = getFlag(['--base']);
    const filterState = (getFlag(['--state']) ?? 'open').toLowerCase();
    const limit = Number(getFlag(['--limit']) ?? 100);
    const items = state.prs
      .filter((pr) => (filterState === 'all' ? true : pr.state.toLowerCase() === filterState))
      .filter((pr) => (head ? pr.headRefName === head : true))
      .filter((pr) => (base ? pr.baseRefName === base : true))
      .slice(0, limit);
    console.log(JSON.stringify(items));
    process.exit(0);
  }

  if (sub === 'create') {
    const headRefName = getFlag(['--head']) ?? '';
    const baseRefName = getFlag(['--base']) ?? 'main';
    const title = getFlag(['--title']) ?? '';
    const body = getFlag(['--body']) ?? '';
    const number = state.nextPrNumber++;
    const url = \`https://github.com/\${CFG.repo}/pull/\${number}\`;
    state.prs.push({
      number,
      url,
      headRefName,
      baseRefName,
      title,
      body,
      state: 'OPEN',
      mergeable: 'MERGEABLE',
      mergeStateStatus: 'CLEAN',
      updatedAt: new Date().toISOString(),
    });
    writeState(state);
    console.log(url);
    process.exit(0);
  }

  if (sub === 'edit') {
    const num = Number(args[2]);
    const pr = state.prs.find((p) => p.number === num);
    if (!pr) {
      console.error(\`PR #\${num} not found\`);
      process.exit(1);
    }
    const title = getFlag(['--title']);
    const body = getFlag(['--body']);
    if (title !== undefined) pr.title = title;
    if (body !== undefined) pr.body = body;
    pr.updatedAt = new Date().toISOString();
    writeState(state);
    process.exit(0);
  }

  if (sub === 'view') {
    const num = Number(args[2]);
    const pr = state.prs.find((p) => p.number === num);
    if (!pr) {
      console.error(\`PR #\${num} not found\`);
      process.exit(1);
    }
    const payload = {
      number: pr.number,
      url: pr.url,
      state: pr.state,
      title: pr.title,
      body: pr.body,
      headRefName: pr.headRefName,
      baseRefName: pr.baseRefName,
      files: pr.state === 'OPEN' ? computePrFiles(pr.baseRefName, pr.headRefName) : [],
      commits: computePrCommits(pr.baseRefName, pr.headRefName),
    };
    console.log(JSON.stringify(payload));
    process.exit(0);
  }

  if (sub === 'merge') {
    const num = Number(args[2]);
    const pr = state.prs.find((p) => p.number === num);
    if (!pr) {
      console.error(\`PR #\${num} not found\`);
      process.exit(1);
    }
    const headTree = gitBare(['rev-parse', \`refs/heads/\${pr.headRefName}^{tree}\`]).trim();
    const baseParent = gitBare(['rev-parse', \`refs/heads/\${pr.baseRefName}\`]).trim();
    const msg = \`\${pr.title || 'Merge PR'} (#\${pr.number})\`;
    const newCommit = execFileSync(
      'git',
      ['--git-dir', CFG.bareRemoteDir, 'commit-tree', headTree, '-p', baseParent, '-m', msg],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_AUTHOR_NAME: 'diffwiki-e2e',
          GIT_AUTHOR_EMAIL: 'diffwiki-e2e@users.noreply.github.com',
          GIT_COMMITTER_NAME: 'diffwiki-e2e',
          GIT_COMMITTER_EMAIL: 'diffwiki-e2e@users.noreply.github.com',
        },
      },
    ).trim();
    gitBare(['update-ref', \`refs/heads/\${pr.baseRefName}\`, newCommit]);
    pr.state = 'MERGED';
    pr.updatedAt = new Date().toISOString();
    writeState(state);
    if (hasFlag(['--delete-branch'])) {
      try {
        gitBare(['update-ref', '-d', \`refs/heads/\${pr.headRefName}\`]);
      } catch {
        /* ignore */
      }
    }
    process.exit(0);
  }

  if (sub === 'close') {
    const num = Number(args[2]);
    const pr = state.prs.find((p) => p.number === num);
    if (pr) {
      pr.state = 'CLOSED';
      pr.updatedAt = new Date().toISOString();
      writeState(state);
      if (hasFlag(['--delete-branch'])) {
        try {
          gitBare(['update-ref', '-d', \`refs/heads/\${pr.headRefName}\`]);
        } catch {
          /* ignore */
        }
      }
    }
    process.exit(0);
  }
}

console.error(\`offline gh shim: unsupported command: gh \${args.join(' ')}\`);
process.exit(1);
`;
  await fs.writeFile(shimPath, script, 'utf8');
  await fs.chmod(shimPath, 0o755);
}
