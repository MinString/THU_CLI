import { ThuError } from "../errors.js";
import type { Fetch } from "thu-learn-lib";

/**
 * 实名认证登录（「国家网络身份认证」APP 扫码）。
 *
 * 协议（逆向自 id.tsinghua.edu.cn/ui/auth/js/smrzQ.js）：
 *   1. GET 登录页 → 解析 #SMRZAppid / #SMRZSeq 隐藏域（同时建立会话 cookie）
 *   2. GET /api/identity/identityVerification_for_login?mode=mode_Login&appId=…&seq=…
 *      → { success: true, qrCode: "<二维码内容>", bizSeq: "<流水号>" }
 *   3. 终端渲染二维码，用户用「国家网络身份认证」APP 扫码确认
 *   4. 每 2s POST /api/identity/check（最多 120 次；二维码实测约 2 分 45 秒就失效）
 *      { bizSeq, singleLogin_SMRZ, fingerPrint, fingerGenPrint, fingerGenPrint3, deviceName }
 *      → { result: "success", msg, object }
 *        · msg === "认证失败，返回结果码" → 失败（object 为原因）
 *        · object 非空且非 "0" → 成功，object = 回调 URL，GET 之即完成登录态
 */

export const ID_HOST_URL = "https://id.tsinghua.edu.cn";
const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 120;

export interface SmrzOptions {
  fetch: Fetch;
  /** 登录页入口 URL（含 appid hash），如 .../do/off/ui/auth/login/form/<hash>/0 */
  loginPageUrl: string;
  fingerPrint: string;
  fingerGenPrint: string;
  fingerGenPrint3: string;
  deviceName: string;
  /** 信任浏览器（统一登录，后续校内系统免密）。默认 true。 */
  singleLogin?: boolean;
  /** 渲染二维码内容（终端画 QR / 测试断言）。 */
  renderQr: (content: string) => Promise<void>;
  /** 进度提示。 */
  log: (msg: string) => void;
  /** 每次轮询后的回调，返回 true 表示中止。 */
  shouldAbort?: () => boolean;
  /** 测试注入。 */
  sleep?: (ms: number) => Promise<void>;
}

function parseHidden(html: string, id: string): string | null {
  const re = new RegExp(`<input[^>]*id="${id}"[^>]*value="([^"]*)"`, "i");
  return re.exec(html)?.[1] ?? null;
}

export function extractSmrzParams(loginPageHtml: string): { appId: string; seq: string } {
  const appId = parseHidden(loginPageHtml, "SMRZAppid");
  const seq = parseHidden(loginPageHtml, "SMRZSeq"); // seq 允许为空
  if (appId === null && loginPageHtml.includes("checkSingle")) {
    // 带着有效 id 会话请求时，学校只给免密页（不是改版）
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "统一身份认证会话仍有效，登录页没有给出扫码参数。",
      action: "ASK_USER_LOGIN",
      hint: "已经登录了，可以直接用；要重新扫码请先 `thu auth logout`。",
    });
  }
  if (appId === null) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "登录页缺少 SMRZAppid 参数，实名认证扫码可能已改版。",
      action: "REPORT_BUG",
      hint: "请检查 id.tsinghua.edu.cn/ui/auth/js/smrzQ.js 的最新实现。",
    });
  }
  return { appId, seq: seq ?? "0" };
}

interface IdentityQrResponse {
  success: boolean;
  qrCode?: string;
  bizSeq?: string;
  msg?: string;
}

interface CheckResponse {
  result: string;
  msg?: string;
  object?: unknown;
}

export function isCheckSuccess(r: CheckResponse): boolean {
  return (
    r.result === "success" && typeof r.object === "string" && r.object !== "" && r.object !== "0"
  );
}

function describeCheckObject(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  return "";
}

export function isCheckFailure(r: CheckResponse): boolean {
  return r.result === "success" && r.msg === "认证失败，返回结果码";
}

/**
 * 执行扫码登录。成功时 GET 回调 URL 建立登录态，返回回调 URL。
 * 之后的 learn 漫游由调用方（vendored login 的静默路径）完成。
 */
/**
 * 回调地址可能是相对路径（实测 2026-11-25 直接 fetch 报 Invalid URL）或带 HTML 实体，
 * 统一解析成 id 域下的绝对地址。
 */
export function resolveCallbackUrl(raw: string): string {
  const v = raw
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/&amp;/g, "&");
  return new URL(v, `${ID_HOST_URL}/`).href;
}

export async function runSmrzLogin(opts: SmrzOptions): Promise<string> {
  const { fetch, log } = opts;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  // 1. 登录页（建立会话 + 拿 appId/seq）
  const pageResp = await fetch(opts.loginPageUrl);
  const pageHtml = await pageResp.text();
  const { appId, seq } = extractSmrzParams(pageHtml);

  // 2. 申请二维码
  const qrResp = await fetch(
    `${ID_HOST_URL}/api/identity/identityVerification_for_login?mode=mode_Login&appId=${encodeURIComponent(appId)}&seq=${encodeURIComponent(seq)}`,
  );
  const qrText = await qrResp.text();
  let qr: IdentityQrResponse;
  try {
    qr = JSON.parse(qrText) as IdentityQrResponse;
  } catch (err) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "实名认证二维码接口返回非 JSON（未绑定实名信息或接口改版）。",
      action: "ASK_USER_LOGIN",
      hint: "若尚未绑定实名认证，请先用账号密码登录一次并绑定，再使用扫码登录。",
      cause: err,
    });
  }
  if (!qr.success || !qr.qrCode || !qr.bizSeq) {
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: `获取实名认证二维码失败: ${qr.msg ?? "未知错误"}`,
      action: "ASK_USER_LOGIN",
      hint: "实名认证扫码需要先绑定「国家网络身份认证」APP（见登录页使用说明 PDF）。",
    });
  }
  const bizSeq = qr.bizSeq;

  // 3. 终端渲染二维码
  // 实测 2026-11-25：二维码约 2 分 45 秒就失效（服务端返回「二维码已失效」），不是 4 分钟
  log("请使用「国家网络身份认证」APP 扫描二维码（约 2 分钟内有效，请尽快确认）：");
  await opts.renderQr(qr.qrCode);

  // 4. 轮询
  for (let attempt = 1; attempt <= MAX_POLL_ATTEMPTS; attempt++) {
    await sleep(POLL_INTERVAL_MS);
    if (opts.shouldAbort?.()) {
      throw new ThuError({
        code: "AUTH_REQUIRED",
        message: "用户取消了扫码登录。",
        action: "ASK_USER_LOGIN",
        hint: "重新运行 `thu auth login` 可再次尝试。",
      });
    }

    const body = new URLSearchParams({
      bizSeq,
      singleLogin_SMRZ: String(opts.singleLogin ?? true),
      fingerPrint: opts.fingerPrint,
      fingerGenPrint: opts.fingerGenPrint,
      fingerGenPrint3: opts.fingerGenPrint3,
      deviceName: opts.deviceName,
    });
    const resp = await fetch(`${ID_HOST_URL}/api/identity/check`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    let r: CheckResponse;
    try {
      r = JSON.parse(await resp.text()) as CheckResponse;
    } catch {
      continue; // 网络抖动，继续轮询
    }

    if (isCheckFailure(r)) {
      throw new ThuError({
        code: "AUTH_REQUIRED",
        message: `实名认证失败: ${describeCheckObject(r.object)}`,
        action: "ASK_USER_LOGIN",
        hint: "请在 APP 上重新确认，或改用账号密码登录。",
      });
    }
    if (isCheckSuccess(r)) {
      const callbackUrl = resolveCallbackUrl(r.object as string);
      log("扫码认证成功，正在建立登录态…");
      await fetch(callbackUrl);
      return callbackUrl;
    }
    if (attempt % 15 === 0) log(`等待扫码确认… (${attempt}/${MAX_POLL_ATTEMPTS})`);
  }

  throw new ThuError({
    code: "AUTH_REQUIRED",
    message: "扫码超时（未在有效期内确认）。",
    action: "ASK_USER_LOGIN",
    hint: "二维码已过期，请重新运行 `thu auth login` 获取新码。",
  });
}
