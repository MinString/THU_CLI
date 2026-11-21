import crypto from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { ThuError } from "../errors.js";

const execFileAsync = promisify(execFile);

/**
 * Passkey 私钥保护。
 *
 * 设计（参考 1Password CLI / gh CLI / git-credential-libsecret 的做法）：
 * - **主密钥不落盘**：存入系统密钥环（Linux: libsecret via secret-tool；
 *   macOS: Keychain；Windows: Credential Manager）。
 * - 落盘内容用 **AES-256-GCM** 加密（认证加密，防篡改），随机 IV + AAD 绑定用途。
 * - 密钥环不可用时：降级为「口令派生」（scrypt + 随机 salt），
 *   **绝不**回落到明文；无法获取口令则拒绝保存 Passkey。
 */

const SERVICE = "thu-cli";
const ACCOUNT = "passkey-master-key";
const SCHEMA_VERSION = 1;

export interface EncryptedBlob {
  v: typeof SCHEMA_VERSION;
  alg: "aes-256-gcm";
  /** 主密钥来源，便于排查/迁移 */
  source: "keyring" | "passphrase";
  salt?: string; // passphrase 模式：scrypt salt（base64）
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface KeyringProvider {
  available(): Promise<boolean>;
  get(): Promise<Buffer | null>;
  set(key: Buffer): Promise<void>;
}

/** Linux：secret-tool（libsecret）。macOS 用 security，Windows 用 cmdkey+DPAPI。 */
export function createSystemKeyringProvider(): KeyringProvider {
  const platform = process.platform;

  const readSecret = async (): Promise<string | null> => {
    try {
      if (platform === "linux") {
        const { stdout } = await execFileAsync("secret-tool", [
          "lookup",
          "service",
          SERVICE,
          "account",
          ACCOUNT,
        ]);
        return stdout.trim() || null;
      }
      if (platform === "darwin") {
        const { stdout } = await execFileAsync("security", [
          "find-generic-password",
          "-s",
          SERVICE,
          "-a",
          ACCOUNT,
          "-w",
        ]);
        return stdout.trim() || null;
      }
      // Windows/其它：暂不支持自动密钥环，交给 passphrase 兜底
      return null;
    } catch {
      return null;
    }
  };

  /** secret-tool 从 stdin 读密钥；execFile 无 input 选项，必须用 spawn 写管道。 */
  const writeSecret = async (value: string): Promise<void> => {
    if (platform === "linux") {
      await new Promise<void>((resolve, reject) => {
        const child = spawn("secret-tool", [
          "store",
          "--label",
          "thu-cli passkey master key",
          "service",
          SERVICE,
          "account",
          ACCOUNT,
        ]);
        let errText = "";
        child.stderr.on("data", (d: Buffer) => {
          errText += d.toString();
        });
        child.on("error", reject);
        child.on("close", (code) => {
          if (code === 0) resolve();
          else reject(new Error(`secret-tool store 失败(${String(code)}): ${errText}`));
        });
        child.stdin.end(value);
      });
      return;
    }
    if (platform === "darwin") {
      await execFileAsync("security", [
        "add-generic-password",
        "-U",
        "-s",
        SERVICE,
        "-a",
        ACCOUNT,
        "-w",
        value,
      ]);
      return;
    }
    throw new Error("当前平台不支持系统密钥环");
  };

  return {
    async available(): Promise<boolean> {
      if (platform !== "linux" && platform !== "darwin") return false;
      try {
        await execFileAsync(platform === "linux" ? "secret-tool" : "security", ["--version"]).catch(
          () => execFileAsync("true", []),
        );
        return true;
      } catch {
        return false;
      }
    },
    async get(): Promise<Buffer | null> {
      const value = await readSecret();
      return value ? Buffer.from(value, "base64") : null;
    },
    async set(key: Buffer): Promise<void> {
      await writeSecret(key.toString("base64"));
    },
  };
}

/** passphrase 兜底：scrypt 派生 32 字节主密钥。 */
export function deriveFromPassphrase(passphrase: string, salt: Buffer): Buffer {
  return crypto.scryptSync(passphrase, salt, 32, {
    N: 1 << 15,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
}

export interface ProtectOptions {
  keyring?: KeyringProvider | undefined;
  /** keyring 不可用时用于派生（通常由 CLI 交互获取）。 */
  passphrase?: string | undefined;
}

/** 获取或创建主密钥（keyring 优先）。 */
export async function resolveMasterKey(
  opts: ProtectOptions,
  existing?: EncryptedBlob,
): Promise<{ key: Buffer; source: "keyring" | "passphrase"; salt?: Buffer }> {
  const keyring = opts.keyring ?? createSystemKeyringProvider();

  if (existing?.source === "passphrase") {
    if (!opts.passphrase) {
      throw new ThuError({
        code: "AUTH_REQUIRED",
        message: "本机 Passkey 受口令保护，需要口令才能使用。",
        action: "ASK_USER_INPUT",
        hint: "运行 `thu auth passkey unlock` 输入口令，或重新登录并重新开启 Passkey。",
      });
    }
    const salt = Buffer.from(existing.salt ?? "", "base64");
    return { key: deriveFromPassphrase(opts.passphrase, salt), source: "passphrase" };
  }

  const fromKeyring = await keyring.get();
  if (fromKeyring) return { key: fromKeyring, source: "keyring" };

  if (opts.passphrase) {
    const salt = crypto.randomBytes(16);
    return { key: deriveFromPassphrase(opts.passphrase, salt), source: "passphrase", salt };
  }

  // 首次创建：生成随机主密钥写入 keyring
  const key = crypto.randomBytes(32);
  try {
    await keyring.set(key);
    return { key, source: "keyring" };
  } catch (err) {
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "无法写入系统密钥环，Passkey 不会被明文保存。",
      action: "ASK_USER_INPUT",
      hint: "请设置口令保护：`thu auth passkey enroll --passphrase`，或先配置系统密钥环。",
      cause: err,
    });
  }
}

const AAD = Buffer.from("thu-cli/passkey/v1");

export function encryptJson(
  payload: unknown,
  key: Buffer,
  source: "keyring" | "passphrase",
  salt?: Buffer,
): EncryptedBlob {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(AAD);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf-8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: SCHEMA_VERSION,
    alg: "aes-256-gcm",
    source,
    ...(salt ? { salt: salt.toString("base64") } : {}),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

export function decryptJson(blob: EncryptedBlob, key: Buffer): unknown {
  const meta: { v: number; alg: string } = blob;
  if (meta.v !== SCHEMA_VERSION || meta.alg !== "aes-256-gcm") {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "本机 Passkey 存储格式不受支持（可能来自旧版本）。",
      action: "REPORT_BUG",
      hint: "请用密码登录后重新开启 Passkey。",
    });
  }
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(blob.iv, "base64"));
    decipher.setAAD(AAD);
    decipher.setAuthTag(Buffer.from(blob.tag, "base64"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(blob.ciphertext, "base64")),
      decipher.final(),
    ]);
    return JSON.parse(plaintext.toString("utf-8")) as unknown;
  } catch (err) {
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "Passkey 解密失败（密钥不匹配或文件被篡改）。",
      action: "ASK_USER_LOGIN",
      hint: "请重新登录并重新开启 Passkey。",
      cause: err,
    });
  }
}

export function isEncryptedBlob(value: unknown): value is EncryptedBlob {
  return (
    typeof value === "object" &&
    value !== null &&
    "v" in value &&
    "alg" in value &&
    "ciphertext" in value
  );
}
