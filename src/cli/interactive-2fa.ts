import os from "node:os";
import {
  maskPhone,
  type DoubleAuthApproaches,
  type DoubleAuthIO,
  type TwoFactorMethod,
} from "../core/auth/double-auth.js";
import { logger } from "../core/logger.js";
import { ResendCodeSignal } from "../core/auth/double-auth.js";
import { ThuError } from "../core/errors.js";
import { promptText } from "./prompt.js";

/** 把可选方式列成终端菜单，让用户选一个。 */
export function buildMenu(approaches: DoubleAuthApproaches): string {
  const lines: string[] = ["检测到二次认证，请选择验证方式:"];
  let i = 1;
  if (approaches.hasWeChat) lines.push(`  ${i++}) 清华大学信息服务（企业微信）验证`);
  if (approaches.phone) lines.push(`  ${i++}) 短信验证（${maskPhone(approaches.phone)}）`);
  if (approaches.hasTotp) lines.push(`  ${i++}) TOTP 动态验证码`);
  lines.push("  q) 放弃登录");
  lines.push("请选择: ");
  return lines.join("\n");
}

/** 菜单文本 → 方式列表（供测试）。 */
export function availableMethods(approaches: DoubleAuthApproaches): TwoFactorMethod[] {
  const out: TwoFactorMethod[] = [];
  if (approaches.hasWeChat) out.push("wechat");
  if (approaches.phone) out.push("mobile");
  if (approaches.hasTotp) out.push("totp");
  return out;
}

/** 终端版二次认证 IO（唯一交互通道，Agent 调用时不会走到这里）。 */
export function createTerminalDoubleAuthIO(): DoubleAuthIO {
  return {
    async pickMethod(approaches) {
      const methods = availableMethods(approaches);
      for (let attempt = 0; attempt < 3; attempt++) {
        const answer = (await promptText(buildMenu(approaches))).toLowerCase();
        if (answer === "q" || answer === "quit") return null;
        const n = Number.parseInt(answer, 10);
        if (Number.isInteger(n) && n >= 1 && n <= methods.length) {
          return methods[n - 1]!;
        }
      }
      return null;
    },

    async enterCode(method) {
      const hint =
        method === "wechat"
          ? "企业微信（清华大学信息服务）收到的验证码"
          : method === "mobile"
            ? "短信收到的验证码"
            : "动态口令应用显示的验证码";
      const code = await promptText(`请输入${hint}（r=重新发送，b=换方式）: `);
      const value = code.trim();
      if (value.toLowerCase() === "r") {
        // 抛出可识别信号：由 runDoubleAuth 内部重新 SEND_CODE
        throw new ResendCodeSignal();
      }
      if (value.toLowerCase() === "b") {
        // 放弃当前方式，让外层回到方式选择
        throw new ThuError({
          code: "AUTH_REQUIRED",
          message: "二次认证失败: 用户要求重新选择验证方式",
          action: "ASK_USER_LOGIN",
          hint: "请重新运行登录。",
        });
      }
      return value === "" ? null : code;
    },

    async confirmTrustDevice() {
      const answer = (await promptText("信任此设备（之后登录免二次认证）？[Y/n]: ")).toLowerCase();
      return answer === "" || answer === "y" || answer === "yes";
    },

    deviceName() {
      return `thu-cli@${os.hostname()}`;
    },

    log(msg) {
      logger.debug(msg);
    },
  };
}
