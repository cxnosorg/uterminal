import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';

const targets = { all: ['deb', 'rpm'], deb: ['deb'], rpm: ['rpm'] }[process.argv[2]];
if (!targets) throw new Error('Usage: node scripts/package-linux.mjs all|deb|rpm');
if (process.platform !== 'linux') throw new Error('Build DEB/RPM packages on Linux (or WSL/Linux CI)');

function homepage() {
  if (process.env.UTERMINAL_HOMEPAGE) return process.env.UTERMINAL_HOMEPAGE;
  if (process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY) {
    return `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}`;
  }
  try {
    const remote = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
    const url = remote.replace(/^git@([^:]+):/, 'https://$1/').replace(/\.git$/, '');
    if (/^https?:\/\//.test(url)) return url;
  } catch {
    /* The project might have been downloaded as an archive. */
  }
  throw new Error('Missing project homepage: set UTERMINAL_HOMEPAGE to the project HTTP(S) URL');
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

run('npm', ['run', 'build']);
run(process.execPath, [
  path.resolve('node_modules/electron-builder/cli.js'),
  '--linux',
  ...targets,
  '--x64',
  '--publish',
  'never',
  '--config.npmRebuild=false',
  `--config.extraMetadata.homepage=${homepage()}`
]);
