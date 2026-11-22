/**
 * 本地短期响应缓存（规格 §六.2）。
 *
 * - 位置：~/.local/state/thu-cli/cache/（目录 0700，文件 0600——卡余额等也算敏感数据）
 * - 键按「账号 + 命名空间 + 参数」隔离，换账号不会串数据
 * - 只缓存成功结果；读写失败一律当作未命中，绝不影响主流程
 * - `--no-cache` 或环境变量 THU_NO_CACHE=1 时跳过读取（仍会写入新结果）
 */
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { getStateDir, loadSession } from "./auth/session-store.js";

/** 规格推荐 TTL（毫秒）。 */
export const TTL = {
  /** 课表、课程列表、学期 */
  SLOW: 12 * 60 * 60_000,
  /** 作业、公告、成绩 */
  MEDIUM: 5 * 60_000,
  /** 校园卡、电费 */
  FAST: 60_000,
} as const;

let bypass = false;
let lastHit = false;

/** 全局开关：`--no-cache`。 */
export function setCacheBypass(v: boolean): void {
  bypass = v;
}

function isBypassed(): boolean {
  return bypass || process.env.THU_NO_CACHE === "1";
}

/** 本进程最近一次 withCache 是否命中（用于填充信封 meta.cached）。 */
export function lastCacheHit(): boolean {
  return lastHit;
}

export function getCacheDir(): string {
  return path.join(getStateDir(), "cache");
}

interface Entry<T> {
  v: 1;
  stored_at: number;
  value: T;
}

function keyFile(scope: string, namespace: string, params: unknown): string {
  const hash = crypto
    .createHash("sha256")
    .update(JSON.stringify([scope, namespace, params ?? null]))
    .digest("hex")
    .slice(0, 32);
  return path.join(getCacheDir(), `${namespace.replace(/[^a-z0-9_.-]/gi, "_")}-${hash}.json`);
}

async function currentScope(): Promise<string> {
  try {
    return (await loadSession())?.username ?? "anonymous";
  } catch {
    return "anonymous";
  }
}

/**
 * 带缓存执行 fn。ttlMs<=0 时直接执行。
 * `now` 参数仅供测试注入。
 */
export async function withCache<T>(
  namespace: string,
  params: unknown,
  ttlMs: number,
  fn: () => Promise<T>,
  now: () => number = Date.now,
): Promise<T> {
  // 嵌套调用（如 hw 内部调 courses）时只有最外层决定 meta.cached
  const outer = depth === 0;
  depth++;
  try {
    const { value, hit } = await lookup(namespace, params, ttlMs, fn, now);
    if (outer) lastHit = hit;
    return value;
  } finally {
    depth--;
  }
}

let depth = 0;

async function lookup<T>(
  namespace: string,
  params: unknown,
  ttlMs: number,
  fn: () => Promise<T>,
  now: () => number,
): Promise<{ value: T; hit: boolean }> {
  if (ttlMs <= 0) return { value: await fn(), hit: false };
  const file = keyFile(await currentScope(), namespace, params);

  if (!isBypassed()) {
    try {
      // 磁盘内容不可信（可能是旧版本/损坏），先按 unknown 校验结构
      const raw: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
      const entry = raw as Partial<Entry<T>> | null;
      if (entry?.v === 1 && typeof entry.stored_at === "number" && "value" in entry) {
        const age = now() - entry.stored_at;
        if (age >= 0 && age < ttlMs) return { value: entry.value, hit: true };
      }
    } catch {
      /* 未命中 */
    }
  }

  const value = await fn();
  try {
    fs.mkdirSync(getCacheDir(), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${String(process.pid)}.tmp`;
    const entry: Entry<T> = { v: 1, stored_at: now(), value };
    fs.writeFileSync(tmp, JSON.stringify(entry), { mode: 0o600 });
    fs.renameSync(tmp, file); // 原子替换，并发进程不会读到半截文件
  } catch {
    /* 写失败不影响结果 */
  }
  return { value, hit: false };
}

/** 清空缓存（auth logout / 切换账号时调用）。 */
export function clearCache(): number {
  const dir = getCacheDir();
  let n = 0;
  try {
    for (const f of fs.readdirSync(dir)) {
      fs.rmSync(path.join(dir, f), { force: true });
      n++;
    }
  } catch {
    /* 目录不存在 */
  }
  return n;
}
