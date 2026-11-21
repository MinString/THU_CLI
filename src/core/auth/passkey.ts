import crypto from "node:crypto";
import type { JsonWebKey } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Fetch } from "thu-learn-lib";
import { ThuError } from "../errors.js";
import { getStateDir, type StateDirOptions } from "./session-store.js";
import {
  decryptJson,
  encryptJson,
  isEncryptedBlob,
  resolveMasterKey,
  type EncryptedBlob,
  type KeyringProvider,
} from "./secret-box.js";

/**
 * id.tsinghua.edu.cn Passkey（无密码登录 / WebAuthn）客户端。
 *
 * 学校的 WebAuthn 后端（/api/webauthn/*，协议参考 thu-info-lib passkey.ts）只要求
 * ES256 (alg -7) + attestation "none"，因此 CLI 用 node:crypto 实现软件验证器：
 * 注册 = 生成 P-256 密钥对 + 自造 CBOR attestation；登录 = 对 challenge 做
 * ES256 断言签名。签名计数器单调递增并持久化（学校侧校验防克隆）。
 */

export const PASSKEY_RP_ID = "id.tsinghua.edu.cn";
export const PASSKEY_ORIGIN = "https://id.tsinghua.edu.cn";

/** 持久化的本机 Passkey（~/.local/state/thu-cli/passkey.json，0600）。 */
export interface StoredPasskey {
  version: 1;
  userId: string;
  userHandle: string; // base64url，注册时 server 下发
  credentialId: string; // base64url
  rpId: string;
  name: string;
  createdAt: string;
  counter: number;
  privateKeyJwk: JsonWebKey;
}

// ---------- base64url ----------

export function toBase64url(bytes: Buffer): string {
  return bytes.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64url(value: string): Buffer {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

// ---------- 最小 CBOR（仅整数/字节串/文本串/Map，注册报文够用） ----------

type Cbor = number | string | Buffer | Map<string | number, Cbor>;

function cborHead(major: number, value: number): Buffer {
  if (value < 24) return Buffer.from([(major << 5) | value]);
  if (value < 256) return Buffer.from([(major << 5) | 24, value]);
  const b = Buffer.alloc(3);
  b[0] = (major << 5) | 25;
  b.writeUInt16BE(value, 1);
  return b;
}

export function cborEncode(value: Cbor): Buffer {
  if (Buffer.isBuffer(value)) return Buffer.concat([cborHead(2, value.length), value]);
  if (typeof value === "string") {
    const bytes = Buffer.from(value);
    return Buffer.concat([cborHead(3, bytes.length), bytes]);
  }
  if (typeof value === "number") return value < 0 ? cborHead(1, -1 - value) : cborHead(0, value);
  const entries = Array.from(value.entries()).flatMap(([k, v]) => [cborEncode(k), cborEncode(v)]);
  return Buffer.concat([cborHead(5, value.size), ...entries]);
}

// ---------- 存储 ----------

export function getPasskeyFilePath(opts?: StateDirOptions): string {
  return path.join(getStateDir(opts), "passkey.json");
}

export interface PasskeyOptions extends StateDirOptions {
  /** 覆盖 keyring 实现（测试注入）。 */
  keyring?: KeyringProvider | undefined;
  /** keyring 不可用时的口令。 */
  passphrase?: string | undefined;
}

/** 读取并解密本机 Passkey；兼容旧版明文文件（读到后需调用 savePasskey 迁移）。 */
export async function loadPasskey(opts?: PasskeyOptions): Promise<StoredPasskey | null> {
  let raw: string;
  try {
    raw = await fs.readFile(getPasskeyFilePath(opts), "utf-8");
  } catch (err: unknown) {
    if (err instanceof Error && (err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "本机 Passkey 文件损坏或不可读。",
      action: "ASK_USER_LOGIN",
      hint: "请重新登录并按提示重新开启 Passkey（会覆盖旧文件）。",
      cause: err,
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "本机 Passkey 文件不是合法 JSON。",
      action: "ASK_USER_LOGIN",
      hint: "请重新登录并重新开启 Passkey。",
      cause: err,
    });
  }

  if (!isEncryptedBlob(parsed)) {
    // 旧版明文：直接返回，由调用方决定是否迁移
    return parsed as StoredPasskey;
  }

  const blob: EncryptedBlob = parsed;
  const { key } = await resolveMasterKey(
    { keyring: opts?.keyring, passphrase: opts?.passphrase },
    blob,
  );
  return decryptJson(blob, key) as StoredPasskey;
}

/** 加密落盘（AES-256-GCM，主密钥在系统 keyring 或口令派生）。 */
export async function savePasskey(key: StoredPasskey, opts?: PasskeyOptions): Promise<void> {
  const dir = getStateDir(opts);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });

  const {
    key: masterKey,
    source,
    salt,
  } = await resolveMasterKey({
    keyring: opts?.keyring,
    passphrase: opts?.passphrase,
  });
  const blob = encryptJson(key, masterKey, source, salt);

  const file = getPasskeyFilePath(opts);
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(blob, null, 2), { mode: 0o600 });
  await fs.chmod(tmp, 0o600);
  await fs.rename(tmp, file);
}

export async function clearPasskey(opts?: StateDirOptions): Promise<void> {
  await fs.rm(getPasskeyFilePath(opts), { force: true });
}

// ---------- 协议 ----------

export interface EnrollmentOptions {
  rp: { id?: string };
  user?: { id?: string };
  challenge?: string;
  attestation?: string;
  pubKeyCredParams?: { alg?: number }[];
}

function getJson(fetch: Fetch, url: string): Promise<unknown> {
  return fetch(url, { method: "GET", headers: { Accept: "application/json" } })
    .then((r) => r.text())
    .then((t) => JSON.parse(t) as unknown);
}

interface WebauthnResult {
  ok?: boolean;
  msg?: string;
  username?: string;
}

async function postJson(fetch: Fetch, url: string, body: unknown): Promise<WebauthnResult> {
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  return JSON.parse(await resp.text()) as WebauthnResult;
}

export function devicePayload(fingerPrint: string): Record<string, string> {
  return {
    browser: "thu-cli",
    os: process.platform,
    deviceType: "desktop",
    deviceModel: "",
    uaString: "thu-cli",
    deviceId: fingerPrint,
  };
}

interface ValidEnrollmentOptions {
  rp: { id: string };
  user: { id: string };
  challenge: string;
  attestation: string;
  pubKeyCredParams: { alg: number }[];
}

function validateEnrollmentOptions(
  options: EnrollmentOptions,
): asserts options is ValidEnrollmentOptions {
  if (
    options.rp.id !== PASSKEY_RP_ID ||
    options.attestation !== "none" ||
    !options.pubKeyCredParams?.some((p) => p.alg === -7) ||
    typeof options.user?.id !== "string" ||
    typeof options.challenge !== "string"
  ) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "学校当前的 Passkey 注册设置与预期不符。",
      action: "REPORT_BUG",
      hint: "学校可能调整了 WebAuthn 策略，请检查上游 thu-info-lib 的 passkey.ts。",
    });
  }
}

/** 生成注册 attestation（fmt=none，UV 置位，计数器 0）。 */
export function buildAttestation(
  privateKey: crypto.KeyObject,
  credentialId: Buffer,
  options: ValidEnrollmentOptions,
): { clientDataJSON: string; attestationObject: string } {
  const jwk = privateKey.export({ format: "jwk" }) as { x: string; y: string };
  const x = fromBase64url(jwk.x);
  const y = fromBase64url(jwk.y);
  const cose = cborEncode(
    new Map<number, Cbor>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, x],
      [-3, y],
    ]),
  );
  const len = Buffer.alloc(2);
  len.writeUInt16BE(credentialId.length, 0);
  const rpHash = crypto.createHash("sha256").update(options.rp.id).digest();
  const authData = Buffer.concat([
    rpHash,
    Buffer.from([0x45]),
    Buffer.alloc(4),
    Buffer.alloc(16),
    len,
    credentialId,
    cose,
  ]);
  const clientData = Buffer.from(
    JSON.stringify({
      type: "webauthn.create",
      challenge: options.challenge,
      origin: PASSKEY_ORIGIN,
      crossOrigin: false,
    }),
  );
  return {
    clientDataJSON: toBase64url(clientData),
    attestationObject: toBase64url(
      cborEncode(
        new Map<string, Cbor>([
          ["fmt", "none"],
          ["attStmt", new Map()],
          ["authData", authData],
        ]),
      ),
    ),
  };
}

/**
 * 注册本机 Passkey（要求当前 ID 会话已登录，例如密码登录成功后立即调用）。
 */
export async function enrollPasskey(params: {
  fetch: Fetch;
  userId: string;
  fingerPrint: string;
  name?: string;
  stateDir?: PasskeyOptions;
}): Promise<StoredPasskey> {
  const { fetch, userId, fingerPrint } = params;
  const options = (await getJson(
    fetch,
    `https://${PASSKEY_RP_ID}/api/webauthn/enrollment/options`,
  )) as EnrollmentOptions;
  validateEnrollmentOptions(options);

  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const credentialId = crypto.randomBytes(32);
  const { clientDataJSON, attestationObject } = buildAttestation(privateKey, credentialId, options);
  const credentialIdB64 = toBase64url(credentialId);

  const result = await postJson(fetch, `https://${PASSKEY_RP_ID}/api/webauthn/enrollment/verify`, {
    id: credentialIdB64,
    rawId: credentialIdB64,
    type: "public-key",
    transports: [],
    response: { clientDataJSON, attestationObject },
    username: userId,
    device: devicePayload(fingerPrint),
  });
  if (result.ok !== true) {
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: `Passkey 注册失败: ${result.msg ?? "未知错误"}`,
      action: "ASK_USER_LOGIN",
      hint: "请稍后重试，或继续使用密码登录。",
    });
  }

  const stored: StoredPasskey = {
    version: 1,
    userId,
    userHandle: options.user.id,
    credentialId: credentialIdB64,
    rpId: PASSKEY_RP_ID,
    name: params.name ?? "thu-cli",
    createdAt: new Date().toISOString(),
    counter: 0,
    privateKeyJwk: privateKey.export({ format: "jwk" }),
  };
  await savePasskey(stored, params.stateDir);
  return stored;
}

export interface LoginOptionsResponse {
  result?: string;
  object?: { rpId?: string; challenge?: string; allowCredentials?: { id: string }[] };
}

/** 构造断言签名（flags = UP|UV，计数器单调递增由调用方持久化）。 */
export function buildAssertion(params: {
  privateKey: crypto.KeyObject;
  rpId: string;
  challenge: string;
  counter: number;
}): { authenticatorData: string; clientDataJSON: string; signature: string } {
  const { privateKey, rpId, challenge, counter } = params;
  const authData = Buffer.concat([
    crypto.createHash("sha256").update(rpId).digest(),
    Buffer.from([0x05]),
    (() => {
      const c = Buffer.alloc(4);
      c.writeUInt32BE(counter, 0);
      return c;
    })(),
  ]);
  const clientData = Buffer.from(
    JSON.stringify({
      type: "webauthn.get",
      challenge,
      origin: PASSKEY_ORIGIN,
      crossOrigin: false,
    }),
  );
  const signed = Buffer.concat([authData, crypto.createHash("sha256").update(clientData).digest()]);
  const signature = crypto.sign("sha256", signed, { key: privateKey, dsaEncoding: "der" });
  return {
    authenticatorData: toBase64url(authData),
    clientDataJSON: toBase64url(clientData),
    signature: toBase64url(signature),
  };
}

/**
 * 用本机 Passkey 完成 WebAuthn 验证（拿到已认证的 ID 会话）。
 * 返回服务器确认的用户名。**只完成验证，不提交登录表单** —— 表单由
 * vendored helper 的 loginWithPasskey() 提交（i_pass = SM2(用户名)）。
 */
export async function verifyPasskeyLogin(params: {
  fetch: Fetch;
  stored: StoredPasskey;
  fingerPrint: string;
  stateDir?: PasskeyOptions;
}): Promise<string> {
  const { fetch, stored, fingerPrint } = params;
  if (stored.rpId !== PASSKEY_RP_ID) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "本机 Passkey 的 RP ID 与学校当前配置不一致。",
      action: "REPORT_BUG",
      hint: "请用密码重新登录并重新开启 Passkey。",
    });
  }

  const resp = (await getJson(
    fetch,
    `https://${PASSKEY_RP_ID}/api/webauthn/login/options`,
  )) as LoginOptionsResponse;
  const options = resp.object;
  if (resp.result !== "success" || options === undefined) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "学校当前的登录设置暂不支持 Passkey。",
      action: "REPORT_BUG",
      hint: "请检查上游 thu-info-lib 的 passkey.ts 是否有更新。",
    });
  }
  if (options.rpId !== PASSKEY_RP_ID || typeof options.challenge !== "string") {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "学校当前的登录设置暂不支持 Passkey。",
      action: "REPORT_BUG",
      hint: "请检查上游 thu-info-lib 的 passkey.ts 是否有更新。",
    });
  }
  if (
    options.allowCredentials !== undefined &&
    options.allowCredentials.length > 0 &&
    !options.allowCredentials.some((c) => c.id === stored.credentialId)
  ) {
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "此 Passkey 已不在服务器允许列表中（可能已被删除）。",
      action: "ASK_USER_LOGIN",
      hint: "请用密码登录后重新开启 Passkey。",
    });
  }

  const privateKey = crypto.createPrivateKey({ key: stored.privateKeyJwk, format: "jwk" });
  const counter = stored.counter + 1;
  const assertion = buildAssertion({
    privateKey,
    rpId: PASSKEY_RP_ID,
    challenge: options.challenge,
    counter,
  });

  const verified = await postJson(fetch, `https://${PASSKEY_RP_ID}/api/webauthn/login/verify`, {
    device: devicePayload(fingerPrint),
    username: stored.userId,
    id: stored.credentialId,
    rawId: stored.credentialId,
    type: "public-key",
    response: { ...assertion, userHandle: stored.userHandle },
  });
  if (verified.ok !== true) {
    const msg = verified.msg ?? "";
    if (/Malicious counter value|Cloned authenticators exist in parallel/i.test(msg)) {
      throw new ThuError({
        code: "AUTH_REQUIRED",
        message: "学校记录的 Passkey 签名计数与本机不一致（可能被克隆或重放）。",
        action: "ASK_USER_LOGIN",
        hint: "请用密码登录并重新开启 Passkey 以重置计数。",
      });
    }
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: `Passkey 验证未通过: ${msg || "未知错误"}`,
      action: "ASK_USER_LOGIN",
      hint: "请重试，或改用密码登录。",
    });
  }

  // 计数器递增持久化（无论后续表单是否成功，断言已发生）
  await savePasskey({ ...stored, counter }, params.stateDir);
  return verified.username ?? stored.userId;
}
