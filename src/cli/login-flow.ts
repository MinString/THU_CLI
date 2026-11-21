import { ThuError } from "../core/errors.js";

/**
 * 登录重试策略：失败后**退回上一层**而不是直接退出。
 *
 * - BAD_CREDENTIAL（密码错）→ 回到「输入学号/密码」，账号也允许改
 * - 验证码错误 / 验证码过期 → 回到「二次认证方式选择」，可重新发送
 * - 网络/上游问题 → 整轮重来（有次数上限）
 * - 用户取消（Ctrl+C / q）→ 直接退出，不重试
 */

export type RetryLayer = "credentials" | "twoFactor" | "whole" | "abort";

export interface LoginRetryDecision {
  layer: RetryLayer;
  message: string;
}

/** 判断一个错误应该退回哪一层重试。纯函数，便于测试。 */
export function decideRetry(err: unknown): LoginRetryDecision {
  if (isUserCancel(err)) {
    return { layer: "abort", message: err instanceof Error ? err.message : String(err) };
  }
  if (err instanceof ThuError) {
    switch (err.code) {
      case "INVALID_ARGS":
        // 账号或密码错误
        return { layer: "credentials", message: err.message };
      case "AUTH_REQUIRED":
        // 二次认证失败 / 验证码错误 / 验证码过期 / 用户放弃方式选择
        if (/验证码|二次认证|二维码|扫码/.test(err.message)) {
          return { layer: "twoFactor", message: err.message };
        }
        return { layer: "whole", message: err.message };
      case "NETWORK_OFF_CAMPUS":
      case "UPSTREAM_TIMEOUT":
      case "RATE_LIMITED":
        return { layer: "whole", message: err.message };
      case "CONFIRMATION_REQUIRED":
      case "CONFIG_MISSING":
      case "UPSTREAM_CHANGED":
      case "INTERNAL_ERROR":
      default:
        // 上游改版/内部错误，重试无意义
        return { layer: "abort", message: err.message };
    }
  }
  return { layer: "abort", message: err instanceof Error ? err.message : String(err) };
}

/** 用户主动取消（Ctrl+C 或输入 q）——不应重试。 */
export function isUserCancel(err: unknown): boolean {
  return err instanceof Error && /用户取消|aborted|cancelled|canceled|SIGINT/i.test(err.message);
}

export interface RetryBudget {
  credentials: number;
  twoFactor: number;
  whole: number;
}

export const DEFAULT_BUDGET: RetryBudget = { credentials: 3, twoFactor: 3, whole: 2 };

export function decrement(budget: RetryBudget, layer: RetryLayer): RetryBudget {
  if (layer === "credentials") return { ...budget, credentials: budget.credentials - 1 };
  if (layer === "twoFactor") return { ...budget, twoFactor: budget.twoFactor - 1 };
  if (layer === "whole") return { ...budget, whole: budget.whole - 1 };
  return budget;
}

export function canRetry(budget: RetryBudget, layer: RetryLayer): boolean {
  if (layer === "credentials") return budget.credentials > 0;
  if (layer === "twoFactor") return budget.twoFactor > 0;
  if (layer === "whole") return budget.whole > 0;
  return false;
}
