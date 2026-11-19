import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertSessionFileMode,
  clearSession,
  generateFingerPrint,
  getSessionFilePath,
  loadSession,
  saveSession,
  type StoredSession,
} from "../../src/core/auth/session-store.js";

const dirs: string[] = [];

async function newSandbox(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "thu-cli-test-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

function fakeSession(): StoredSession {
  return {
    version: 1,
    username: "testuser",
    fingerPrint: generateFingerPrint(),
    learnJar: { "learn.tsinghua.edu.cn": { JSESSIONID: "abc", "XSRF-TOKEN": "tok" } },
    updatedAt: new Date().toISOString(),
  };
}

describe("session-store（DESIGN.md 第五节）", () => {
  it("save → 落盘权限必须 0600，目录 0700", async () => {
    const dir = await newSandbox();
    await saveSession(fakeSession(), { stateDirOverride: dir });

    const fileStat = await stat(getSessionFilePath({ stateDirOverride: dir }));
    expect(fileStat.mode & 0o777).toBe(0o600);
    const dirStat = await stat(dir);
    expect(dirStat.mode & 0o777).toBe(0o700);
    await assertSessionFileMode({ stateDirOverride: dir });
  });

  it("save → load 往返一致，CookieJar 可还原", async () => {
    const dir = await newSandbox();
    const session = fakeSession();
    await saveSession(session, { stateDirOverride: dir });

    const loaded = await loadSession({ stateDirOverride: dir });
    expect(loaded).not.toBeNull();
    expect(loaded?.fingerPrint).toBe(session.fingerPrint);
    expect(loaded?.learnJar).toEqual(session.learnJar);
  });

  it("无会话文件时 load 返回 null（不抛错）", async () => {
    const dir = await newSandbox();
    expect(await loadSession({ stateDirOverride: dir })).toBeNull();
  });

  it("logout 清除会话文件且幂等", async () => {
    const dir = await newSandbox();
    await saveSession(fakeSession(), { stateDirOverride: dir });
    await clearSession({ stateDirOverride: dir });
    await clearSession({ stateDirOverride: dir }); // 幂等
    expect(await loadSession({ stateDirOverride: dir })).toBeNull();
  });

  it("generateFingerPrint 返回 32 位 hex 且随机", () => {
    const a = generateFingerPrint();
    const b = generateFingerPrint();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).not.toBe(b);
  });
});
