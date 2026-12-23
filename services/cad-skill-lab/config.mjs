import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { createHash } from 'node:crypto';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SERVICE = path.join(ROOT, 'services/cad-skill-lab');
export const SKILL = path.join(SERVICE, 'vendor/cad-visual-consistency');
export const DATA = path.join(ROOT, '.cad-skill-lab');
export const hash = data => createHash('sha256').update(data).digest('hex');
export async function readJson(p) { return JSON.parse(await fs.readFile(p, 'utf8')); }
export async function writeJson(p, value) {
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p + '.tmp', JSON.stringify(value, null, 2), { mode: 0o600 });
  await fs.rename(p + '.tmp', p);
}
export async function exists(p) { try { await fs.access(p); return true; } catch { return false; } }
export async function safeFile(root, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\\') || relative.includes(':') || relative.split('/').some(x => !x || x === '.' || x === '..') || path.isAbsolute(relative)) throw new Error('不允许的文件路径');
  if ((await fs.lstat(root)).isSymbolicLink()) throw new Error('不允许链接根目录');
  const base = await fs.realpath(root);
  let current = base;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    if ((await fs.lstat(current)).isSymbolicLink()) throw new Error('不允许链接文件');
  }
  const resolved = await fs.realpath(current);
  if (!resolved.startsWith(base + path.sep) || !(await fs.stat(resolved)).isFile()) throw new Error('文件不在任务目录内');
  return resolved;
}
export function normalizeImageUrl(raw) {
  const u = new URL(raw);
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) throw new Error('生图服务必须是无凭据、无查询参数的 HTTPS 地址');
  u.pathname = u.pathname.replace(/\/$/, '').replace(/\/images\/(?:edits|generations)$/, '');
  if (u.pathname === '') u.pathname = '/v1';
  if (u.pathname === '/') u.pathname = '/v1';
  return u.toString().replace(/\/$/, '');
}
export function providerOnlyConfig(text) {
  const roots = [];
  const provider = [];
  let section = '';
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) section = line.trim();
    if (!section && /^\s*(model|model_provider|model_reasoning_effort)\s*=/.test(line)) roots.push(line);
    if (/^\[model_providers(?:\.|\])/.test(section)) provider.push(line);
  }
  // Deliberately omit all global MCP servers, plugins, hooks, projects and instructions.
  return roots.join('\n') + '\napproval_policy = "on-request"\nsandbox_mode = "workspace-write"\n\n' + provider.join('\n') + '\n';
}
export async function verifySkill() {
  const manifest = await readJson(path.join(SERVICE, 'vendor/manifest.json'));
  const walk = async (folder, prefix = '') => {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isSymbolicLink()) throw new Error('Skill 不允许链接文件');
      if (entry.name === '__pycache__' || entry.name === '.DS_Store') continue;
      if (entry.isDirectory()) await walk(path.join(folder, entry.name), name + '/');
      else if (!Object.hasOwn(manifest.files, name)) throw new Error('Skill 中出现清单外文件：' + name);
    }
  };
  await walk(SKILL);
  for (const [name, expected] of Object.entries(manifest.files)) {
    if (hash(await fs.readFile(await safeFile(SKILL, name))) !== expected) throw new Error(`Skill 文件校验失败：${name}`);
  }
  return Object.keys(manifest.files).length;
}
export async function loadConfig() {
  const local = async p => { try { return parseEnv(await fs.readFile(p, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; } };
  const project = await local(path.join(ROOT, '.env'));
  const override = await local(path.join(SERVICE, '.env.local'));
  const env = { ...project, ...process.env, ...override };
  const base = env.CAD_IMAGE_BASE_URL || env.AI_BASE_URL;
  const image = {
    baseUrl: base ? normalizeImageUrl(base) : '',
    model: env.CAD_IMAGE_MODEL || env.AI_IMAGE_MODEL || env.IMAGE_MODEL || '',
    key: env.CAD_IMAGE_API_KEY || env.AI_IMAGE_API_KEY || env.CODEX2API_API_KEY || env.AI_API_KEY || '',
    size: env.CAD_IMAGE_SIZE || '1536x864',
  };
  const sourceHome = env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const codexHome = path.join(DATA, 'codex-home');
  await fs.mkdir(codexHome, { recursive: true });
  const sourceConfig = await fs.readFile(path.join(sourceHome, 'config.toml'), 'utf8').catch(e => { if (e.code === 'ENOENT') return ''; throw e; });
  await fs.writeFile(path.join(codexHome, 'config.toml'), providerOnlyConfig(sourceConfig), { mode: 0o600 });
  const auth = path.join(sourceHome, 'auth.json');
  if (await exists(auth)) {
    await fs.copyFile(auth, path.join(codexHome, 'auth.json'));
    await fs.chmod(path.join(codexHome, 'auth.json'), 0o600);
  }
  const python = env.CAD_LAB_PYTHON || path.join(os.homedir(), '.cad-visual/1.5.13', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const npmEntry = path.join(process.env.APPDATA || '', 'npm/node_modules/@openai/codex/bin/codex.js');
  const cli = env.CAD_LAB_CODEX_JS || (process.platform === 'win32' && await exists(npmEntry) ? npmEntry : '');
  const cliCommand = cli ? process.execPath : 'codex';
  const cliArgs = cli ? [cli] : [];
  const childEnv = { ...process.env, CODEX_HOME: codexHome, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' };
  // Image secrets are injected ONLY into the fixed relay subprocess, not into Codex.
  for (const key of Object.keys(childEnv)) if (/^(CAD_IMAGE_|AI_|IMAGE_|CODEX2API_)/.test(key)) delete childEnv[key];
  Object.assign(childEnv, { CAD_IMAGE_BASE_URL: image.baseUrl, CAD_IMAGE_MODEL: image.model, CAD_IMAGE_SIZE: image.size });
  const providerSecrets = [...sourceConfig.matchAll(/^\s*[^=\n]*(?:token|key|authorization|secret)[^=\n]*=\s*"([^"]+)"/gmi)].map(m => m[1]);
  const secrets = [image.key, ...providerSecrets, ...Object.entries(env).filter(([k]) => /KEY|TOKEN|SECRET|PASSWORD/.test(k)).map(([,v]) => v)];
  const redact = value => {
    let text = String(value);
    for (const secret of secrets) if (typeof secret === 'string' && secret.length >= 8) text = text.split(secret).join('[REDACTED]');
    return text.replace(/Bearer\s+[\w.-]+/gi, 'Bearer [REDACTED]').replace(/sk-[A-Za-z0-9_-]{12,}/g, '[REDACTED]');
  };
  return { image, python, cliCommand, cliArgs, childEnv, redact, port: Number(env.CAD_LAB_PORT || 4186), skillFiles: await verifySkill() };
}
