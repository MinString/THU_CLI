import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CookieJar } from "thu-learn-lib";
import type { StoredPasskey } from "./passkey.js";
import { ThuError } from "../errors.js";

/**
 * 本地持久化会话（~/.local/state/thu-cli/sessions.json，权限 0600）。
 *
 * learnJar 是 thu-learn-lib (vendored) 的内部 cookie jar 序列化形态：
 * Record<hostname, Record<cookieName, cookieValue>>，跨进程直接注入还原。
 */
export interface StoredSession {
  version: 1;
  username?: string;
  fingerPrint: string;
  fingerGenPrint?: string;
  fingerGenPrint3?: string;
  learnJar: CookieJar;
  updatedAt: string;
}

export interface StateDirOptions {
  /** 测试注入用：覆盖 XDG_STATE_HOME */
  stateDirOverride?: string;
}

export function getStateDir(opts?: StateDirOptions): string {
  if (opts?.stateDirOverride !== undefined) return opts.stateDirOverride;
  const xdgState = process.env.XDG_STATE_HOME;
  return path.join(xdgState ?? path.join(os.homedir(), ".local", "state"), "thu-cli");
}

export function getSessionFilePath(opts?: StateDirOptions): string {
  return path.join(getStateDir(opts), "sessions.json");
}

export function generateFingerPrint(): string {
  return crypto.randomBytes(16).toString("hex");
}

export function cloneJar(jar: CookieJar): CookieJar {
  return structuredClone(jar);
}

export async function loadSession(opts?: StateDirOptions): Promise<StoredSession | null> {
  try {
    const raw = await fs.readFile(getSessionFilePath(opts), "utf-8");
    const parsed: unknown = JSON.parse(raw);
    if (!isStoredSession(parsed)) {
      throw new ThuError({
        code: "AUTH_REQUIRED",
        message: "本地会话文件格式不对（可能被截断或手动改坏）。",
        action: "ASK_USER_LOGIN",
        hint: "请运行 `thu auth logout` 清掉它，再 `thu auth login` 重新登录。",
      });
    }
    return parsed;
  } catch (err: unknown) {
    if (err instanceof ThuError) throw err;
    if (
      err instanceof Error &&
      err.name === "Error" &&
      (err as NodeJS.ErrnoException).code === "ENOENT"
    ) {
      return null;
    }
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "本地会话文件损坏或无权限读取。",
      action: "ASK_USER_LOGIN",
      hint: "请运行 `thu auth logout` 清掉它，再 `thu auth login` 重新登录。",
      cause: err,
    });
  }
}

/** 最小结构校验：防止截断/手改的文件在深处变成难懂的 TypeError。 */
export function isStoredSession(v: unknown): v is StoredSession {
  if (typeof v !== "object" || v === null) return false;
  const s = v as Record<string, unknown>;
  if (s.version !== 1 || typeof s.fingerPrint !== "string" || s.fingerPrint === "") return false;
  if (s.username !== undefined && typeof s.username !== "string") return false;
  if (typeof s.updatedAt !== "string") return false;
  const jar = s.learnJar;
  if (typeof jar !== "object" || jar === null || Array.isArray(jar)) return false;
  return Object.values(jar as Record<string, unknown>).every(
    (c) =>
      typeof c === "object" &&
      c !== null &&
      !Array.isArray(c) &&
      Object.values(c as Record<string, unknown>).every((x) => typeof x === "string"),
  );
}

export async function saveSession(session: StoredSession, opts?: StateDirOptions): Promise<void> {
  const dir = getStateDir(opts);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });

  const file = getSessionFilePath(opts);
  const tmpFile = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(session, null, 2), { mode: 0o600 });
  await fs.chmod(tmpFile, 0o600);
  await fs.rename(tmpFile, file);
}

export async function loadPasskeyFile(opts?: StateDirOptions): Promise<StoredPasskey | null> {
  const { loadPasskey } = await import("./passkey.js");
  return loadPasskey(opts);
}

export async function clearSession(opts?: StateDirOptions): Promise<void> {
  await fs.rm(getSessionFilePath(opts), { force: true });
}

/** 校验已落盘的会话文件权限是否为 0600（安全验收用）。 */
export async function assertSessionFileMode(opts?: StateDirOptions): Promise<void> {
  const stat = await fs.stat(getSessionFilePath(opts));
  const mode = stat.mode & 0o777;
  if (mode !== 0o600) {
    throw new ThuError({
      code: "INTERNAL_ERROR",
      message: `会话文件权限异常: ${mode.toString(8)}（应为 600）`,
      hint: "请运行 `thu auth logout` 后重新登录以修复权限。",
    });
  }
}

/** 同步读取（退出钩子用）；不存在或损坏返回 null，不抛错。 */
export function loadSessionSync(opts?: StateDirOptions): StoredSession | null {
  try {
    const parsed: unknown = JSON.parse(fsSync.readFileSync(getSessionFilePath(opts), "utf-8"));
    return isStoredSession(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** 同步原子写（退出钩子用），权限 0600。 */
export function saveSessionSync(session: StoredSession, opts?: StateDirOptions): void {
  const dir = getStateDir(opts);
  fsSync.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = getSessionFilePath(opts);
  const tmpFile = `${file}.${String(process.pid)}.sync.tmp`;
  fsSync.writeFileSync(tmpFile, JSON.stringify(session, null, 2), { mode: 0o600 });
  fsSync.chmodSync(tmpFile, 0o600);
  fsSync.renameSync(tmpFile, file);
}

/**
 * 登录流程专用：读旧会话只为复用 fingerPrint，文件损坏时当作没有（否则坏文件会把登录本身也挡住）。
 */
export async function loadSessionForLogin(opts?: StateDirOptions): Promise<StoredSession | null> {
  try {
    return await loadSession(opts);
  } catch {
    return null;
  }
}
