import { ThuError } from "../errors.js";
import type { Fetch } from "thu-learn-lib";

/**
 * 清华统一身份认证「二次认证」协议客户端。
 *
 * 协议（逆向自 thu-info-lib packages/thu-info-lib/src/lib/core.ts，form-urlencoded POST）：
 *   1. action=FIND_APPROACHES → { object: { hasWeChatBool, phone, hasTotp } }
 *   2. action=SEND_CODE, type=<wechat|mobile|totp>
 *   3. action=VERITY_TOTP_CODE | VERITY_CODE, vericode=<code> → { object: { redirectUrl } }
 *   4. （可选）saveFinger 信任设备 → 此后走 checkSingle 免二次认证
 *   5. GET ID_HOST + redirectUrl → 含 ticket 锚点的 HTML（交给 vendor login 继续漫游）
 */

export const DOUBLE_AUTH_URL = "https://id.tsinghua.edu.cn/b/doubleAuth/login";
export const SAVE_FINGER_URL = "https://id.tsinghua.edu.cn/b/doubleAuth/personal/saveFinger";
export const ID_HOST_URL = "https://id.tsinghua.edu.cn";

export type TwoFactorMethod = "wechat" | "mobile" | "totp";

/** 用户在验证码阶段要求「重新发送」。 */
export class ResendCodeSignal extends Error {
  constructor() {
    super("resend-code");
    this.name = "ResendCodeSignal";
  }
}

export interface DoubleAuthApproaches {
  hasWeChat: boolean;
  /** 脱敏后的手机号，如 "138****1234"；可能为 null */
  phone: string | null;
  hasTotp: boolean;
}

/** 终端/其它前端的 IO 抽象（测试可注入）。 */
export interface DoubleAuthIO {
  /** 展示可用方式并让用户选一个；返回 null 表示放弃。 */
  pickMethod(approaches: DoubleAuthApproaches): Promise<TwoFactorMethod | null>;
  /** 提示用户输入验证码；返回 null 表示放弃。 */
  enterCode(method: TwoFactorMethod, phone: string | null): Promise<string | null>;
  /** 是否信任此设备（免后续二次认证）。 */
  confirmTrustDevice(): Promise<boolean>;
  /** 信任设备时上报的设备名。 */
  deviceName(): string;
  /** 进度提示（stderr 性质）。 */
  log(msg: string): void;
}

export interface DoubleAuthOptions {
  fetch: Fetch;
  io: DoubleAuthIO;
  /** 与登录表单一致的 fingerPrint，信任设备时上报。 */
  fingerPrint: string;
}

interface ApiEnvelope {
  result: string;
  msg: string;
  object: {
    hasWeChatBool?: boolean;
    phone?: string | null;
    hasTotp?: boolean;
    redirectUrl?: string;
  };
}

/** 手机号脱敏：138****1234；null 或过短则原样。 */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  if (phone.length < 7) return phone;
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
}

async function formPost(
  fetch: Fetch,
  url: string,
  params: Record<string, string>,
): Promise<ApiEnvelope> {
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  const text = await resp.text();
  try {
    return JSON.parse(text) as ApiEnvelope;
  } catch (err) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: `二次认证接口返回了非 JSON 内容（HTTP ${resp.status}）`,
      action: "REPORT_BUG",
      hint: "学校二次认证接口可能已改版，请检查上游 thu-info-lib 的 doubleAuth 实现。",
      cause: err,
    });
  }
}

function fail(msg: string): ThuError {
  return new ThuError({
    code: "AUTH_REQUIRED",
    message: `二次认证失败: ${msg}`,
    action: "ASK_USER_LOGIN",
    hint: "请重试 `thu auth login`；若持续失败请检查验证码是否过期。",
  });
}

/**
 * 完成二次认证并返回最终跳转页 HTML（含 ticket 锚点）。
 * 由 vendored thu-learn-lib 的 twoFactorHandler 调用。
 */
export async function runDoubleAuth(opts: DoubleAuthOptions): Promise<string> {
  const { fetch, io, fingerPrint } = opts;

  // 1. 查询可用方式
  const r1 = await formPost(fetch, DOUBLE_AUTH_URL, { action: "FIND_APPROACHES" });
  if (r1.result !== "success") throw fail(r1.msg || "无法获取二次认证方式");
  const approaches: DoubleAuthApproaches = {
    hasWeChat: Boolean(r1.object.hasWeChatBool),
    phone: r1.object.phone ?? null,
    hasTotp: Boolean(r1.object.hasTotp),
  };
  io.log(
    `需要二次认证（可用: ${[
      approaches.hasWeChat ? "微信" : null,
      approaches.phone ? `短信 ${maskPhone(approaches.phone)}` : null,
      approaches.hasTotp ? "动态口令" : null,
    ]
      .filter(Boolean)
      .join(" / ")}）`,
  );

  // 2. 用户选择方式
  const method = await io.pickMethod(approaches);
  if (!method) throw fail("用户取消登录（方式选择）");

  // 3. 发送验证码
  const r2 = await formPost(fetch, DOUBLE_AUTH_URL, { action: "SEND_CODE", type: method });
  if (r2.result !== "success") throw fail(r2.msg || "验证码发送失败");
  io.log(
    method === "wechat"
      ? "验证码已通过企业微信（清华大学信息服务）发送，请查收"
      : method === "mobile"
        ? `验证码已发送至短信 ${maskPhone(approaches.phone)}`
        : "请在动态口令（TOTP）应用中查看当前验证码",
  );

  // 4. 输入并校验（支持 r=重发 / b=换方式）
  let code: string | null = null;
  const maxResend = 3;
  for (let attempt = 0; attempt <= maxResend; attempt++) {
    try {
      code = await io.enterCode(method, approaches.phone);
      break;
    } catch (err) {
      if (err instanceof ResendCodeSignal && attempt >= maxResend) {
        throw fail(`验证码重发次数已达上限（${String(maxResend)} 次）`);
      }
      if (err instanceof ResendCodeSignal) {
        io.log("正在重新发送验证码…");
        const resend = await formPost(fetch, DOUBLE_AUTH_URL, {
          action: "SEND_CODE",
          type: method,
        });
        if (resend.result !== "success") throw fail(resend.msg || "验证码重发失败");
        io.log("已重新发送，请查收");
        continue;
      }
      throw err;
    }
  }
  if (!code) throw fail("用户取消登录（验证码输入）");
  const r3 = await formPost(fetch, DOUBLE_AUTH_URL, {
    action: method === "totp" ? "VERITY_TOTP_CODE" : "VERITY_CODE",
    vericode: code.trim(),
  });
  if (r3.result !== "success") throw fail(r3.msg || "验证码校验失败");
  const redirectUrl = r3.object.redirectUrl;
  if (!redirectUrl) throw fail("上游未返回跳转地址");

  // 5. 信任设备（可跳过；达到设备数上限只警告）
  if (await io.confirmTrustDevice()) {
    const r4 = await formPost(fetch, SAVE_FINGER_URL, {
      fingerprint: fingerPrint,
      deviceName: io.deviceName(),
      radioVal: "是",
    });
    if (r4.result === "success") {
      io.log("已信任此设备，后续登录将免二次认证");
    } else if (r4.msg.includes("上限") || r4.msg.toLowerCase().includes("limit")) {
      io.log(`信任设备失败（已达设备数上限），本次登录继续: ${r4.msg}`);
    } else {
      io.log(`信任设备失败（不影响本次登录）: ${r4.msg}`);
    }
  }

  // 6. 取最终页面（含 ticket 锚点）
  const finalResp = await fetch(`${ID_HOST_URL}${redirectUrl}`);
  return await finalResp.text();
}
