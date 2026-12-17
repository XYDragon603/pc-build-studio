// 运行时版本与数据快照（2.2.5）。
//
// 2.2.4 之前：软件版本常量没有随版本更新（v2.2.4 仍报 2.2.3），数据快照 ID 只在推荐结果里按“参与推荐的配件价格”计算，
// 不包含数据补丁覆盖层；目录在服务启动时读取一次，之后数据文件更新不会生效，也没有接口能看到实际运行的是哪个提交、哪份目录。
// 本模块统一提供：应用 / 引擎 / 兼容性规则版本、Git 提交（直接读 .git，不依赖 git 命令）、目录数据源文件指纹与快照 ID。
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCORING_VERSION, SOFTWARE_VERSION } from './scoring-profiles.mjs';

export const APP_VERSION = SOFTWARE_VERSION;
export const ENGINE_VERSION = SCORING_VERSION;
/** 兼容性规则与输出结构版本：旧字段（bios / power / gpuPowerConnector …）由标准检查结果派生 */
export const COMPATIBILITY_VERSION = '2.3.0-rc.1';
/** 方案备份格式：1 = 2.2.4 及以前（只有 builds）；2 = 带版本元数据 */
export const BACKUP_FORMAT = 2;

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** 读 .git（支持 worktree 的 gitdir 文件与 packed-refs）；读不到返回 null */
export function gitInfo(root = PROJECT_ROOT) {
  try {
    let gitDir = join(root, '.git');
    if (!existsSync(gitDir)) return null;
    if (statSync(gitDir).isFile()) {
      const ref = readFileSync(gitDir, 'utf8').match(/^gitdir:\s*(.+)$/m)?.[1]?.trim();
      if (!ref) return null;
      gitDir = isAbsolute(ref) ? ref : resolve(root, ref);
    }
    const commonDir = existsSync(join(gitDir, 'commondir')) ? resolve(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf8').trim()) : gitDir;
    const head = readFileSync(join(gitDir, 'HEAD'), 'utf8').trim();
    const branch = head.match(/^ref:\s*refs\/heads\/(.+)$/)?.[1] ?? null;
    let commit = branch ? null : head;
    if (branch) {
      for (const dir of [gitDir, commonDir]) {
        const file = join(dir, 'refs', 'heads', branch);
        if (existsSync(file)) { commit = readFileSync(file, 'utf8').trim(); break; }
      }
      if (!commit && existsSync(join(commonDir, 'packed-refs'))) {
        commit = readFileSync(join(commonDir, 'packed-refs'), 'utf8').split('\n').find(l => l.endsWith(` refs/heads/${branch}`))?.split(' ')[0] ?? null;
      }
    }
    return { commit, shortCommit: commit?.slice(0, 7) ?? null, branch, worktree: gitDir !== commonDir };
  } catch {
    return null;
  }
}

/** 目录构建读取的全部数据源（运行目录 + 项目 data/），顺序固定 */
export function catalogSourceFiles(directory = '.runtime', { patchOverlay } = {}) {
  const data = file => join(PROJECT_ROOT, 'data', file);
  // directory 为 null：不读运行目录（测试 / 独立存储），只跟踪项目 data/ 下的文件
  const runtime = directory === null ? [] : [
    ['zol-catalog', join(directory, 'zol-catalog.json')],
    ['buildcores-catalog', join(directory, 'buildcores-catalog.json')],
    ['blender-scores', join(directory, 'blender-scores.json')],
    ['zol-price-history', join(directory, 'zol-price-history.jsonl')],
    ['spec-overrides', join(directory, 'spec-overrides.json')],
  ];
  return [
    ...runtime,
    ['hardware-patches', patchOverlay ?? data('hardware-patches.json')],
    ['hardware-corrections', data('hardware-corrections.json')],
    ['verified-catalog', data('catalog.json')],
    ['perf-gaming', data('perf-gaming.json')],
    ['gpu-reference-tests', data('gpu-reference-tests.json')],
    ['scenario-performance', data('scenario-performance.json')],
  ].map(([name, path]) => ({ name, path: resolve(path) }));
}

/** 便宜的变化检测：各数据源的大小与修改时间 */
export function sourceStamp(files) {
  return files.map(f => {
    try { const s = statSync(f.path); return `${f.name}:${s.size}:${s.mtimeMs}`; } catch { return `${f.name}:missing`; }
  }).join('|');
}

/** 数据快照：各数据源 sha256 + 已应用补丁 ID；snapshotId 为前 16 位（同一份数据得到同一 ID，与文件修改时间无关） */
export function catalogSnapshot(files) {
  const entries = files.map(f => {
    try {
      const buf = readFileSync(f.path);
      const s = statSync(f.path);
      return { name: f.name, path: f.path, sha256: createHash('sha256').update(buf).digest('hex'), bytes: buf.length, modifiedAt: s.mtime.toISOString() };
    } catch { return { name: f.name, path: f.path, sha256: null, bytes: 0, modifiedAt: null }; }
  });
  let patches = [];
  const overlay = entries.find(e => e.name === 'hardware-patches');
  if (overlay?.sha256) {
    try { patches = (JSON.parse(readFileSync(overlay.path, 'utf8')).patches ?? []).map(p => ({ id: p.id, appliedAt: p.appliedAt ?? null, records: p.applied?.length ?? 0 })); } catch { patches = []; }
  }
  const snapshotId = createHash('sha256').update(entries.map(e => `${e.name}:${e.sha256 ?? 'missing'}`).join('|')).digest('hex').slice(0, 16);
  return { snapshotId, files: entries, patches };
}

/** 前端构建：web/dist/index.html 的时间与引用的脚本文件名；源码比构建新时标记 stale */
export function webBuildInfo(staticDir) {
  if (!staticDir) return null;
  try {
    const index = join(staticDir, 'index.html');
    const html = readFileSync(index, 'utf8');
    const builtAt = statSync(index).mtime;
    const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(m => m[1]);
    const srcDir = resolve(staticDir, '..', 'src');
    let newestSource = null;
    const walk = dir => {
      for (const name of existsSync(dir) ? readdirSafe(dir) : []) {
        const p = join(dir, name);
        const s = statSync(p);
        if (s.isDirectory()) walk(p);
        else if (/\.(tsx?|css|mjs)$/.test(name) && !/\.test\./.test(name) && (!newestSource || s.mtime > newestSource)) newestSource = s.mtime;
      }
    };
    walk(srcDir);
    return { staticDir: resolve(staticDir), builtAt: builtAt.toISOString(), assets, newestSourceAt: newestSource?.toISOString() ?? null, stale: newestSource ? newestSource > builtAt : null };
  } catch { return { staticDir: resolve(staticDir), builtAt: null, assets: [], stale: null }; }
}

function readdirSafe(dir) { try { return readdirSync(dir); } catch { return []; } }
