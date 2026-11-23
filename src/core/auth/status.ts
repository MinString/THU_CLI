/**
 * 会话探活（CLI `thu auth status` 与 MCP `thu_auth_status` 共用）。
 *
 * 两层会话寿命不同，必须分开看：
 * - learn：网络学堂会话，learn 系列命令用
 * - id：统一身份认证会话（约 2 小时），教务 / 校园卡 / 电费 / 图书馆都靠它免密漫游。
 *   实测 2026-11-22：learn 仍 valid 时 id 已过期，导致这些命令全部 exit 3。
 */
import { createLearnHelperFromSession, persistLearnJar } from "./helper-factory.js";
import { loadSession } from "./session-store.js";
import { isNetworkError } from "../network.js";

export type ProbeState = "valid" | "expired" | "unreachable";

/** 任一 id 登录表单页（这里用图书馆座位那个）；GET 只读，不会消耗或签发票据。 */
const ID_PROBE_FORM =
  "https://id.tsinghua.edu.cn/do/off/ui/auth/login/form/ef84f6d6784f6b834e5214f432d6173f/0";

/** 按 id 表单页内容判断会话：信任设备免密通道（checkSingle）= 有效；密码表单（i_user）= 过期。 */
export function classifyIdFormHtml(html: string): "valid" | "expired" | "unknown" {
  if (html.includes("checkSingle")) return "valid";
  if (html.includes("i_user")) return "expired";
  return "unknown";
}

function mask(u: string | undefined): string | null {
  if (!u) return null;
  return u.length > 6 ? `${u.slice(0, 4)}***${u.slice(-2)}` : "***";
}

export interface AuthStatus {
  /** learn 与 id 都有效才为 true。 */
  authenticated: boolean;
  username: string | null;
  updated_at: string | null;
  learn: ProbeState | "missing";
  id: ProbeState | "missing";
}

export async function collectAuthStatus(): Promise<AuthStatus> {
  const session = await loadSession();
  if (!session) {
    return {
      authenticated: false,
      username: null,
      updated_at: null,
      learn: "missing",
      id: "missing",
    };
  }
  let learn: ProbeState = "valid";
  let id: ProbeState = "valid";
  try {
    const { helper } = await createLearnHelperFromSession();
    try {
      await helper.getSemesterIdList();
      await persistLearnJar(session, helper);
    } catch (err) {
      learn = isNetworkError(err) ? "unreachable" : "expired";
    }
    try {
      const resp = await helper.fetchWithSession(ID_PROBE_FORM, { redirect: "follow" });
      // 无法识别的页面按过期处理：宁可让用户多登一次，也不要报「有效」再让命令失败
      id = classifyIdFormHtml(await resp.text()) === "valid" ? "valid" : "expired";
    } catch (err) {
      id = isNetworkError(err) ? "unreachable" : "expired";
    }
  } catch (err) {
    learn = isNetworkError(err) ? "unreachable" : "expired";
    id = learn;
  }
  return {
    authenticated: learn === "valid" && id === "valid",
    username: mask(session.username),
    updated_at: session.updatedAt,
    learn,
    id,
  };
}
