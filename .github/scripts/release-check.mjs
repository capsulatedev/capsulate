#!/usr/bin/env node
// OPS-65: the checks and the publish step of a doorway release through npm trusted publishing.
//
// It runs in the public repository capsulatedev/capsulate, from its release workflow (both files are
// copied there on every re-sync, see docs/DOORWAY_PUBLIC.md: this file becomes
// .github/scripts/release-check.mjs and release.yml becomes .github/workflows/release.yml). It also
// runs in this monorepo's doorway CI job, whose root holds the same four workspaces. Node core only.
//
//   verify [--tag vX.Y.Z]           the four packages agree: one version (equal to the tag), the SDK
//                                   range, repository, bins, publish access and apps/mcp/server.json
//   workflows                       (public repository only) no workflow there runs on pull_request_target
//                                   or workflow_run, and only release.yml, release-python.yml and
//                                   release-openai-agents.yml may ask for an OIDC token
//   pack [--expect <json>]          the integrity of each package's tarball (npm pack --dry-run); with
//                                   --expect, fail unless each equals the one the verify job tested
//   publish --tag <dist-tag>        npm publish each package the registry does not have yet, SDK first,
//                                   then wait until the registry serves all four
//   confirm --expect <json> --tag <dist-tag>
//                                   the registry serves each version with that integrity, provenance,
//                                   the dist-tag and the CLI's and the MCP server's commands
//   mcp-registry                    listed=true|false: the MCP registry already has server.json's version;
//                                   publish=true only for a release (not a prerelease) it does not list yet
//
// In GitHub Actions each command writes its outputs to $GITHUB_OUTPUT and a summary to
// $GITHUB_STEP_SUMMARY. Exit code 1 with one "::error::" line per problem.

import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Publish order: the SDK first, since the other three depend on it.
export const PACKAGES = [
  { name: '@capsulate/sdk', dir: 'packages/sdk' },
  { name: '@capsulate/ai-tools', dir: 'packages/ai-tools', needsSdk: true },
  { name: '@capsulate/cli', dir: 'apps/cli', needsSdk: true, bin: { cap: 'dist/index.js' } },
  { name: '@capsulate/mcp', dir: 'apps/mcp', needsSdk: true, bin: { 'capsulate-mcp': 'dist/index.js' }, serverJson: 'apps/mcp/server.json' },
];

// npm trusted publishing (and provenance) needs repository.url to equal the publishing repository.
export const REPOSITORY_URL = 'git+https://github.com/capsulatedev/capsulate.git';
export const NPM_REGISTRY = 'https://registry.npmjs.org';
export const MCP_REGISTRY = 'https://registry.modelcontextprotocol.io';

// SemVer 2.0 without build metadata (npm drops it, so a tag carrying it could never match).
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?$/;

export function isVersion(v) {
  return typeof v === 'string' && SEMVER.test(v);
}

// A prerelease (0.9.0-rc.1) must never become what `npm install @capsulate/cli` picks.
export function distTagFor(version) {
  return version.includes('-') ? 'next' : 'latest';
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function readJson(root, rel, problems) {
  const file = join(root, rel);
  if (!existsSync(file)) {
    problems.push(`${rel} is missing`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    problems.push(`${rel} is not valid JSON (${err.message})`);
    return null;
  }
}

// Every rule the registry, the trusted publisher or a user's install depends on.
export function verify(root, { tag } = {}) {
  const problems = [];
  const rootPkg = readJson(root, 'package.json', problems);
  if (rootPkg) {
    const want = PACKAGES.map((p) => p.dir).sort();
    const have = [...(rootPkg.workspaces ?? [])].sort();
    if (!sameJson(want, have)) problems.push(`package.json workspaces are ${JSON.stringify(rootPkg.workspaces)}, expected ${JSON.stringify(want)}`);
  }

  const manifests = PACKAGES.map((p) => ({ p, m: readJson(root, `${p.dir}/package.json`, problems) }));
  const versions = [...new Set(manifests.filter((x) => x.m).map((x) => x.m.version))];
  const version = versions.length === 1 ? versions[0] : null;
  if (versions.length > 1) {
    problems.push(`the four packages must share one version, found ${manifests.filter((x) => x.m).map((x) => `${x.p.name}@${x.m.version}`).join(', ')}`);
  } else if (version !== null && !isVersion(version)) {
    problems.push(`version ${JSON.stringify(version)} is not a SemVer version without build metadata`);
  }
  if (tag !== undefined && version !== null && tag !== `v${version}`) {
    problems.push(`tag ${tag} does not match the packages' version ${version} (expected v${version})`);
  }

  for (const { p, m } of manifests) {
    if (!m) continue;
    const at = `${p.dir}/package.json`;
    if (m.name !== p.name) problems.push(`${at}: name is ${m.name}, expected ${p.name}`);
    if (m.private) problems.push(`${at}: "private" is set, npm would refuse to publish it`);
    if (m.repository?.url !== REPOSITORY_URL) problems.push(`${at}: repository.url is ${m.repository?.url}, expected ${REPOSITORY_URL} (trusted publishing and provenance check it)`);
    if (m.repository?.directory !== p.dir) problems.push(`${at}: repository.directory is ${m.repository?.directory}, expected ${p.dir}`);
    if (m.publishConfig?.access !== 'public') problems.push(`${at}: publishConfig.access must be "public"`);
    if (!Array.isArray(m.files) || !m.files.includes('dist')) problems.push(`${at}: "files" must include dist`);
    if (!sameJson(m.bin, p.bin)) problems.push(`${at}: bin is ${JSON.stringify(m.bin)}, expected ${JSON.stringify(p.bin)} (npm 11 drops a bin path it cannot resolve)`);
    if (p.needsSdk && version !== null) {
      const range = m.dependencies?.['@capsulate/sdk'];
      if (range !== `^${version}`) problems.push(`${at}: depends on @capsulate/sdk ${range}, expected ^${version}`);
    }
    if (p.serverJson) {
      const server = readJson(root, p.serverJson, problems);
      if (server) {
        if (m.mcpName !== server.name) problems.push(`${at}: mcpName is ${m.mcpName}, ${p.serverJson} name is ${server.name} (the MCP registry checks they match)`);
        if (version !== null && server.version !== version) problems.push(`${p.serverJson}: version is ${server.version}, expected ${version}`);
        const description = typeof server.description === 'string' ? server.description : '';
        if (description.length < 1 || description.length > 100) problems.push(`${p.serverJson}: description is ${description.length} characters, the MCP registry schema allows 1 to 100`);
        const npmEntries = (server.packages ?? []).filter((e) => e.registryType === 'npm' && e.identifier === p.name);
        if (npmEntries.length !== 1) problems.push(`${p.serverJson}: needs exactly one npm package entry for ${p.name}`);
        else if (version !== null && npmEntries[0].version !== version) problems.push(`${p.serverJson}: package ${p.name} version is ${npmEntries[0].version}, expected ${version}`);
      }
    }
  }

  const ok = problems.length === 0;
  return { ok, problems, version: ok ? version : null, distTag: ok ? distTagFor(version) : null };
}

// The workflows that may ask GitHub for an OIDC token: npm trusts release.yml; PyPI trusts release-python.yml for
// "capsulate" (FEAT-33) and release-openai-agents.yml for "capsulate-openai-agents" (FEAT-119).
export const OIDC_WORKFLOWS = ['release.yml', 'release-python.yml', 'release-openai-agents.yml'];

// The way TanStack's trusted publisher was abused on 2026-05-11: a pull_request_target run from a fork
// wrote the cache that the release job then restored. Neither trigger belongs in the public repository,
// and no other workflow there may mint an OIDC token npm would accept.
export function checkWorkflows(root) {
  const dir = join(root, '.github', 'workflows');
  const problems = [];
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort() : [];
  if (!files.includes('release.yml')) problems.push('.github/workflows/release.yml is missing');
  for (const f of files) {
    const text = readFileSync(join(dir, f), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    for (const trigger of ['pull_request_target', 'workflow_run']) {
      if (new RegExp(`\\b${trigger}\\b`).test(text)) problems.push(`.github/workflows/${f} runs on ${trigger}`);
    }
    if (!OIDC_WORKFLOWS.includes(f) && /\bid-token\s*:\s*write\b/.test(text)) problems.push(`.github/workflows/${f} asks for id-token: write; only ${OIDC_WORKFLOWS.join(', ')} may`);
  }
  return problems;
}

// The tarball each package would publish. npm pack fixes file times and order, and the build is
// deterministic, so two jobs that build the same commit with the same npm get the same integrity.
export function pack(root, { run = defaultRun } = {}) {
  const integrity = {};
  for (const p of PACKAGES) {
    const out = run('npm', ['pack', '--dry-run', '--json', '--ignore-scripts', '--workspace', p.name], { cwd: root });
    let entries;
    try {
      entries = JSON.parse(out);
    } catch {
      throw new Error(`npm pack --dry-run --json for ${p.name} did not print JSON`);
    }
    const entry = Array.isArray(entries) ? entries.find((e) => e.name === p.name) : null;
    if (!entry?.integrity) throw new Error(`npm pack --dry-run --json printed no integrity for ${p.name}`);
    integrity[p.name] = entry.integrity;
  }
  return integrity;
}

export function compareIntegrity(expect, actual) {
  const problems = [];
  for (const p of PACKAGES) {
    if (!expect?.[p.name]) problems.push(`no expected integrity for ${p.name}`);
    else if (expect[p.name] !== actual?.[p.name]) problems.push(`${p.name}: this build packs ${actual?.[p.name]}, the verify job tested ${expect[p.name]}`);
  }
  return problems;
}

// The registry itself, never a cache: `npm view` can answer from one (docs/DOORWAY_PUBLIC.md).
export async function packument(name, { fetchFn = fetch } = {}) {
  const url = `${NPM_REGISTRY}/${name.replace('/', '%2f')}`;
  const res = await fetchFn(url, { headers: { accept: 'application/json', 'cache-control': 'no-cache' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET ${url} answered ${res.status}`);
  return res.json();
}

export async function registryHas(name, version, opts) {
  const doc = await packument(name, opts);
  return Boolean(doc?.versions?.[version]);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One package at a time, SDK first. A version already on the registry is skipped, so a re-run after
// a failure half-way publishes only what is missing (npm refuses to publish a version twice anyway).
export async function publish(root, { version, distTag, run = defaultRun, fetchFn = fetch, log = console.log, wait = sleep, waitMs = 10 * 60_000, pollMs = 15_000 } = {}) {
  const published = [];
  const skipped = [];
  for (const p of PACKAGES) {
    if (await registryHas(p.name, version, { fetchFn })) {
      log(`${p.name}@${version} is already on the registry, skipped`);
      skipped.push(p.name);
      continue;
    }
    log(`npm publish ${p.name}@${version} --tag ${distTag}`);
    // --provenance makes the publish fail rather than go out unsigned if npm cannot attest it.
    // --ignore-scripts: the workflow built every package already; nothing else runs with the token.
    run('npm', ['publish', '--workspace', p.name, '--tag', distTag, '--access', 'public', '--provenance', '--ignore-scripts'], { cwd: root, stdio: 'inherit' });
    published.push(p.name);
  }
  // A publish shows on the registry a few minutes after npm prints "+ pkg@version".
  const deadline = Date.now() + waitMs;
  for (;;) {
    const missing = [];
    for (const p of PACKAGES) if (!(await registryHas(p.name, version, { fetchFn }))) missing.push(p.name);
    if (missing.length === 0) break;
    if (Date.now() >= deadline) throw new Error(`the registry still does not serve ${missing.map((n) => `${n}@${version}`).join(', ')}`);
    log(`waiting for the registry to serve ${missing.join(', ')}`);
    await wait(pollMs);
  }
  return { published, skipped };
}

export async function confirm({ version, distTag, expect, fetchFn = fetch }) {
  const problems = [];
  const rows = [];
  for (const p of PACKAGES) {
    const doc = await packument(p.name, { fetchFn });
    const m = doc?.versions?.[version];
    if (!m) {
      problems.push(`${p.name}@${version} is not on the registry`);
      continue;
    }
    if (m.dist?.integrity !== expect?.[p.name]) problems.push(`${p.name}@${version}: the registry serves ${m.dist?.integrity}, the verify job tested ${expect?.[p.name]}`);
    if (!m.dist?.attestations?.provenance) problems.push(`${p.name}@${version}: no provenance attestation on the registry`);
    if (doc['dist-tags']?.[distTag] !== version) problems.push(`${p.name}: dist-tag ${distTag} is ${doc['dist-tags']?.[distTag]}, expected ${version}`);
    if (!sameJson(m.bin, p.bin)) problems.push(`${p.name}@${version}: bin on the registry is ${JSON.stringify(m.bin)}, expected ${JSON.stringify(p.bin)}`);
    rows.push(`| ${p.name} | ${version} | ${m.dist?.attestations?.provenance ? 'yes' : 'no'} | \`${m.dist?.integrity ?? ''}\` |`);
  }
  return { ok: problems.length === 0, problems, rows };
}

// The MCP registry has no dist-tags: a prerelease it lists could become the version clients pick.
export function shouldPublishToMcpRegistry({ listed, distTag }) {
  return !listed && distTag === 'latest';
}

export async function mcpRegistryHas(name, version, { fetchFn = fetch } = {}) {
  const url = `${MCP_REGISTRY}/v0.1/servers/${encodeURIComponent(name)}/versions/${encodeURIComponent(version)}`;
  const res = await fetchFn(url, { headers: { accept: 'application/json' } });
  if (res.status === 200) return true;
  if (res.status === 404) return false;
  throw new Error(`GET ${url} answered ${res.status}`);
}

function defaultRun(cmd, args, { cwd, stdio } = {}) {
  if (stdio === 'inherit') {
    execFileSync(cmd, args, { cwd, stdio: 'inherit' });
    return '';
  }
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 });
}

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
    const key = a.slice(2);
    const value = rest[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`--${key} needs a value`);
    flags[key] = value;
    i++;
  }
  return { command, flags };
}

function output(pairs) {
  const lines = Object.entries(pairs).map(([k, v]) => `${k}=${v}`);
  for (const l of lines) console.log(l);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines.join('\n') + '\n');
}

function summary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown + '\n');
}

function fail(problems) {
  for (const p of problems) console.error(`::error::${p}`);
  process.exit(1);
}

function parseExpect(json) {
  try {
    const value = JSON.parse(json ?? '');
    if (value && typeof value === 'object') return value;
  } catch {}
  fail(['--expect must be the JSON object of integrities that "pack" printed']);
}

async function main(argv) {
  const { command, flags } = parseArgs(argv);
  const root = resolve(flags.root ?? '.');
  const checked = () => {
    const r = verify(root);
    if (!r.ok) fail(r.problems);
    return r;
  };
  switch (command) {
    case 'verify': {
      const r = verify(root, { tag: flags.tag });
      if (!r.ok) fail(r.problems);
      output({ version: r.version, dist_tag: r.distTag });
      summary(`### Release ${r.version} (npm dist-tag \`${r.distTag}\`)\n\n${PACKAGES.map((p) => `- ${p.name}@${r.version}`).join('\n')}`);
      return;
    }
    case 'workflows': {
      const problems = checkWorkflows(root);
      if (problems.length) fail(problems);
      console.log(`workflows: no pull_request_target or workflow_run; id-token only in ${OIDC_WORKFLOWS.join(', ')}`);
      return;
    }
    case 'pack': {
      checked();
      const actual = pack(root);
      if (flags.expect !== undefined) {
        const problems = compareIntegrity(parseExpect(flags.expect), actual);
        if (problems.length) fail(problems);
      }
      output({ integrity: JSON.stringify(actual) });
      summary(`| Package | Tarball integrity |\n|---|---|\n${PACKAGES.map((p) => `| ${p.name} | \`${actual[p.name]}\` |`).join('\n')}`);
      return;
    }
    case 'publish': {
      const r = checked();
      if (flags.tag !== r.distTag) fail([`--tag ${flags.tag} is not the dist-tag for ${r.version} (${r.distTag})`]);
      const { published, skipped } = await publish(root, { version: r.version, distTag: r.distTag });
      summary(`Published: ${published.join(', ') || 'none'}. Already on npm: ${skipped.join(', ') || 'none'}.`);
      return;
    }
    case 'confirm': {
      const r = checked();
      if (flags.tag !== r.distTag) fail([`--tag ${flags.tag} is not the dist-tag for ${r.version} (${r.distTag})`]);
      const c = await confirm({ version: r.version, distTag: r.distTag, expect: parseExpect(flags.expect) });
      summary(`| Package | Version | Provenance | Integrity on the registry |\n|---|---|---|---|\n${c.rows.join('\n')}`);
      if (!c.ok) fail(c.problems);
      return;
    }
    case 'mcp-registry': {
      const r = checked();
      const server = JSON.parse(readFileSync(join(root, 'apps/mcp/server.json'), 'utf8'));
      const listed = await mcpRegistryHas(server.name, r.version);
      output({ listed: String(listed), publish: String(shouldPublishToMcpRegistry({ listed, distTag: r.distTag })) });
      return;
    }
    default:
      fail([`unknown command ${JSON.stringify(command)}: verify, workflows, pack, publish, confirm or mcp-registry`]);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((err) => fail([err.message]));
}
