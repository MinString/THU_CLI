import crypto from "node:crypto";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  decryptJson,
  deriveFromPassphrase,
  encryptJson,
  isEncryptedBlob,
  resolveMasterKey,
  type EncryptedBlob,
  type KeyringProvider,
} from "../../src/core/auth/secret-box.js";
import { loadPasskey, savePasskey, type StoredPasskey } from "../../src/core/auth/passkey.js";

const dirs: string[] = [];
async function sandbox(): Promise<string> {
  const d = await mkdtemp(path.join(tmpdir(), "thu-cli-secret-"));
  dirs.push(d);
  return d;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

/** 内存版 keyring（模拟系统密钥环）。 */
function memoryKeyring(initial?: Buffer): KeyringProvider & { stored: () => Buffer | null } {
  let value = initial ?? null;
  return {
    available: () => Promise.resolve(true),
    get: () => Promise.resolve(value),
    set: (k: Buffer) => {
      value = Buffer.from(k);
      return Promise.resolve();
    },
    stored: () => value,
  };
}

const sample = { hello: "world", n: 42, nested: { arr: [1, 2, 3] } };

describe("AES-256-GCM 加解密", () => {
  it("往返一致", () => {
    const key = crypto.randomBytes(32);
    const blob = encryptJson(sample, key, "keyring");
    expect(isEncryptedBlob(blob)).toBe(true);
    expect(decryptJson(blob, key)).toEqual(sample);
  });

  it("密文不含明文（检查落盘内容不泄密）", () => {
    const key = crypto.randomBytes(32);
    const blob = encryptJson({ password: "超级秘密口令" }, key, "keyring");
    expect(JSON.stringify(blob)).not.toContain("超级秘密口令");
  });

  it("篡改密文 → 解密失败（GCM 认证）", () => {
    const key = crypto.randomBytes(32);
    const blob = encryptJson(sample, key, "keyring");
    const raw = Buffer.from(blob.ciphertext, "base64");
    raw[0] = (raw[0] ?? 0) ^ 0xff;
    const tampered: EncryptedBlob = { ...blob, ciphertext: raw.toString("base64") };
    expect(() => decryptJson(tampered, key)).toThrowError(
      expect.objectContaining({ code: "AUTH_REQUIRED" }),
    );
  });

  it("错误密钥 → 解密失败", () => {
    const blob = encryptJson(sample, crypto.randomBytes(32), "keyring");
    expect(() => decryptJson(blob, crypto.randomBytes(32))).toThrow();
  });

  it("每次加密 IV 不同（同明文不同密文）", () => {
    const key = crypto.randomBytes(32);
    const a = encryptJson(sample, key, "keyring");
    const b = encryptJson(sample, key, "keyring");
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it("未知格式版本 → 明确报错", () => {
    const blob = encryptJson(sample, crypto.randomBytes(32), "keyring");
    expect(() => decryptJson({ ...blob, v: 99 as 1 }, crypto.randomBytes(32))).toThrowError(
      expect.objectContaining({ code: "UPSTREAM_CHANGED" }),
    );
  });
});

describe("resolveMasterKey", () => {
  it("keyring 有密钥 → 直接使用，不生成新密钥", async () => {
    const existingKey = crypto.randomBytes(32);
    const keyring = memoryKeyring(existingKey);
    const { key, source } = await resolveMasterKey({ keyring });
    expect(source).toBe("keyring");
    expect(key.equals(existingKey)).toBe(true);
  });

  it("keyring 为空 → 生成随机密钥并写入 keyring（不落盘）", async () => {
    const keyring = memoryKeyring();
    const { key, source } = await resolveMasterKey({ keyring });
    expect(source).toBe("keyring");
    expect(keyring.stored()?.equals(key)).toBe(true);
    expect(key.length).toBe(32);
  });

  it("passphrase 模式 → scrypt 派生，salt 不同则密钥不同", () => {
    const a = deriveFromPassphrase("hunter2", Buffer.alloc(16, 1));
    const b = deriveFromPassphrase("hunter2", Buffer.alloc(16, 2));
    expect(a.length).toBe(32);
    expect(a.equals(b)).toBe(false);
  });

  it("已用口令加密但未提供口令 → AUTH_REQUIRED 且提示 unlock", async () => {
    const existing: EncryptedBlob = {
      v: 1,
      alg: "aes-256-gcm",
      source: "passphrase",
      salt: crypto.randomBytes(16).toString("base64"),
      iv: "",
      tag: "",
      ciphertext: "",
    };
    await expect(resolveMasterKey({ keyring: memoryKeyring() }, existing)).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
      hint: expect.stringContaining("unlock") as string,
    });
  });

  it("keyring 写入失败且无口令 → 拒绝保存（绝不回落明文）", async () => {
    const failing: KeyringProvider = {
      available: () => Promise.resolve(false),
      get: () => Promise.resolve(null),
      set: () => Promise.reject(new Error("no keyring")),
    };
    await expect(resolveMasterKey({ keyring: failing })).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    });
  });
});

describe("Passkey 落盘加密", () => {
  function fakePasskey(): StoredPasskey {
    return {
      version: 1,
      userId: "2026000001",
      userHandle: "MjAyNjAxMjUzOQ",
      credentialId: "cred-id",
      rpId: "id.tsinghua.edu.cn",
      name: "thu-cli",
      createdAt: new Date().toISOString(),
      counter: 3,
      privateKeyJwk: { kty: "EC", crv: "P-256", d: "SECRET-D-VALUE", x: "x", y: "y" },
    };
  }

  it("savePasskey 落盘内容为密文（私钥 d 不可见）", async () => {
    const dir = await sandbox();
    const keyring = memoryKeyring();
    const key = fakePasskey();
    await savePasskey(key, { stateDirOverride: dir, keyring });

    const raw = await readFile(path.join(dir, "passkey.json"), "utf-8");
    expect(raw).not.toContain("SECRET-D-VALUE");
    expect(isEncryptedBlob(JSON.parse(raw))).toBe(true);
  });

  it("save → load 往返还原（同 keyring）", async () => {
    const dir = await sandbox();
    const keyring = memoryKeyring();
    const original = fakePasskey();
    await savePasskey(original, { stateDirOverride: dir, keyring });
    const loaded = await loadPasskey({ stateDirOverride: dir, keyring });
    expect(loaded).toEqual(original);
  });

  it("换 keyring（密钥丢失）→ 解密失败而非静默出错", async () => {
    const dir = await sandbox();
    await savePasskey(fakePasskey(), { stateDirOverride: dir, keyring: memoryKeyring() });
    await expect(
      loadPasskey({ stateDirOverride: dir, keyring: memoryKeyring(crypto.randomBytes(32)) }),
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });

  it("兼容旧版明文文件（可读，供迁移）", async () => {
    const dir = await sandbox();
    await mkdir(dir, { recursive: true });
    const legacy = fakePasskey();
    await writeFile(path.join(dir, "passkey.json"), JSON.stringify(legacy));
    const loaded = await loadPasskey({ stateDirOverride: dir, keyring: memoryKeyring() });
    expect(loaded?.credentialId).toBe("cred-id");
  });

  it("文件权限保持 0600", async () => {
    const dir = await sandbox();
    await savePasskey(fakePasskey(), { stateDirOverride: dir, keyring: memoryKeyring() });
    const { stat } = await import("node:fs/promises");
    const st = await stat(path.join(dir, "passkey.json"));
    expect(st.mode & 0o777).toBe(0o600);
  });
});
