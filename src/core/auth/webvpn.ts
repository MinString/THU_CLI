import { sm2 } from "sm-crypto";
import * as cheerio from "cheerio";
import type { Fetch } from "thu-learn-lib";
import { ThuError } from "../errors.js";

/**
 * WebVPN（webvpn.tsinghua.edu.cn）会话 + 校内系统漫游。
 *
 * ⭐ 核心认知（2026-11-21 逆向定案）：
 * 1. WebVPN 本身走 OAuth（oauth.tsinghua.edu.cn, client_id=WEBVPN），
 *    但换票给校内系统（zhjw/info/card）时，**id 登录必须在 WebVPN 反代内完成**
 *    （WEB_VPN_ID_LOGIN_URL），这样 CAS cookie 存在代理会话里，
 *    info 的 roamingToApp 才能换出票。直接登录真实 id.tsinghua.edu.cn 没用。
 * 2. 每个"目标系统"都需要一次独立的换票：zhjw 课表走
 *    info 门户 onlineAppRedirect（ROAMING_URL, yyfwid=课表的 YYFWID）。
 * 3. hostKey 表来自 thu-info-app（77726476706e69737468656265737421 前缀 = "wrdvpnisthebest!" hex）。
 */

export const WEBVPN_HOST = "https://webvpn.tsinghua.edu.cn";

/** thu-info-app 的 HOST_MAP（关键几项）。 */
export const KNOWN_HOST_KEYS: Record<string, string> = {
  // 本科教务系统（课表/成绩的真正后端）
  "zhjw.cic.tsinghua.edu.cn":
    "77726476706e69737468656265737421eaff4b8b69336153301c9aa596522b20bc86e6e559a9b290",
  // 教务管理/选课
  "jxgl.cic.tsinghua.edu.cn":
    "77726476706e69737468656265737421faef469069336153301c9aa596522b20e33c1eb39606919f",
  "zhjwxk.cic.tsinghua.edu.cn":
    "77726476706e69737468656265737421faef469069336153301c9aa596522b20e33c1eb39606919f",
  // 信息门户（roamingToApp 在这里）
  "info.tsinghua.edu.cn":
    "77726476706e69737468656265737421f9f9479369247b59700f81b9991b2631506205de",
  // 校园卡
  "card.tsinghua.edu.cn":
    "77726476706e69737468656265737421f5f4408e237e7c4377068ea48d546d303341e9882a",
  // 网络学堂（可选，直连更快）
  "learn.tsinghua.edu.cn":
    "77726476706e69737468656265737421fcf2408e297e7c4377068ea48d546d30ca8cc97bcc",
};

/** WebVPN 反代内的统一身份认证端点（id 本身也走反代！）。 */
const WEB_VPN_ID_HOST_KEY = "77726476706e69737468656265737421f9f30f8834396657761d88e29d51367bcfe7";
export const WEB_VPN_ID_FORM_BASE = `${WEBVPN_HOST}/https/${WEB_VPN_ID_HOST_KEY}/do/off/ui/auth/login/form/`;
export const WEB_VPN_ID_LOGIN_CHECK = `${WEBVPN_HOST}/https/${WEB_VPN_ID_HOST_KEY}/do/off/ui/auth/login/check`;

/** info 门户的应用漫游接口（换票给校内系统）。 */
const INFO_HOST =
  KNOWN_HOST_KEYS["info.tsinghua.edu.cn"] ??
  "77726476706e69737468656265737421f9f9479369247b59700f81b9991b2631506205de";
export const WEBVPN_ROAMING_URL = `${WEBVPN_HOST}/https/${INFO_HOST}/b/yyfw/vyyfwxx/info/portal_fg/common/onlineAppRedirect`;

/** 教务课表 JSONP 接口（zhjw 反代）。 */
const ZHJW_HOST_KEY =
  KNOWN_HOST_KEYS["zhjw.cic.tsinghua.edu.cn"] ??
  "77726476706e69737468656265737421eaff4b8b69336153301c9aa596522b20bc86e6e559a9b290";
export const WEBVPN_JXRL_PREFIX = `${WEBVPN_HOST}/http/${ZHJW_HOST_KEY}/jxmh_out.do?m=bks_jxrl_all&p_start_date=`;
/** 课表应用的 YYFWID（info 工作台"课表"应用）。 */
export const YYFWID_KB = "287C0C6D90ABB364CD5FDF1495199962";

export interface WebVpnSession {
  ticket: string | null;
  established: boolean;
}

/** 读取 id 登录页上的 SM2 公钥与表单 action。 */
export function parseIdLoginPage(html: string): { publicKey: string; action: string } {
  const $ = cheerio.load(html);
  const publicKey = $("#sm2publicKey").text().trim();
  const action = $("form")
    .filter((_i, el) => $(el).find("input[name='i_user']").length > 0)
    .attr("action");
  return { publicKey, action: action ?? "/do/off/ui/auth/login/check" };
}

/** 构造 id 登录表单（SM2 加密密码）。 */
export function buildIdLoginForm(params: {
  username: string;
  password: string;
  publicKey: string;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
}): FormData {
  const form = new FormData();
  form.append("i_user", params.username);
  form.append("i_pass", `04${sm2.doEncrypt(params.password, params.publicKey)}`);
  form.append("singleLogin", "on");
  form.append("fingerPrint", params.fingerPrint);
  form.append("fingerGenPrint", params.fingerGenPrint ?? "");
  form.append("fingerGenPrint3", params.fingerGenPrint3 ?? "");
  form.append("i_captcha", "");
  return form;
}

/**
 * 用账号密码建立 WebVPN 会话。
 * 链路：webvpn/login → oauth → id 登录 → 回调 → wengine_vpn_ticket。
 */
export async function establishWebVpnSession(params: {
  fetch: Fetch;
  username: string;
  password: string;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
  getCookie?: (host: string, name: string) => string | null | undefined;
}): Promise<WebVpnSession> {
  const { fetch } = params;

  const entry = await fetch(`${WEBVPN_HOST}/login`);
  const html = await entry.text();
  if (!html.includes("i_user")) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "WebVPN 登录链路异常（未落到统一身份认证页面）。",
      action: "REPORT_BUG",
      hint: "学校可能调整了 WebVPN 的 OAuth 流程。",
    });
  }

  const { publicKey, action } = parseIdLoginPage(html);
  if (!publicKey) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "WebVPN 登录页缺少 SM2 公钥。",
      action: "REPORT_BUG",
      hint: "认证页可能改版。",
    });
  }

  const postUrl = action.startsWith("http")
    ? action
    : `https://id.tsinghua.edu.cn${action.startsWith("/") ? "" : "/"}${action}`;
  const resp = await fetch(postUrl, {
    method: "POST",
    body: buildIdLoginForm({
      username: params.username,
      password: params.password,
      publicKey,
      fingerPrint: params.fingerPrint,
      fingerGenPrint: params.fingerGenPrint,
      fingerGenPrint3: params.fingerGenPrint3,
    }),
    redirect: "follow",
  });
  const finalHtml = await resp.text();
  if (finalHtml.includes("二次认证")) {
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "WebVPN 登录需要二次认证。",
      action: "ASK_USER_LOGIN",
      hint: "请在浏览器完成一次 WebVPN 登录（信任设备后），或稍后重试。",
    });
  }
  if (finalHtml.split('$("#c_note").show();').length - 1 > 3) {
    throw new ThuError({
      code: "INVALID_ARGS",
      message: "WebVPN 登录失败：账号或密码错误。",
      action: "FIX_ARGS",
      hint: "请核对密码后重试。",
    });
  }

  const ticket = params.getCookie?.("webvpn.tsinghua.edu.cn", "wengine_vpn_ticket") ?? null;
  return { ticket, established: Boolean(ticket) };
}

/**
 * 把校内 URL 转成 WebVPN 反代 URL。
 * hostKey 白名单来自 thu-info-app 的 HOST_MAP。
 */
export function toWebVpnUrl(originUrl: string): string {
  let url: URL;
  try {
    url = new URL(originUrl);
  } catch (err) {
    throw new ThuError({
      code: "INVALID_ARGS",
      message: `无效 URL: ${originUrl}`,
      action: "FIX_ARGS",
      hint: "请传入完整的 https:// 地址。",
      cause: err,
    });
  }
  const key = KNOWN_HOST_KEYS[url.hostname];
  if (!key) {
    throw new ThuError({
      code: "INVALID_ARGS",
      message: `尚未收录 ${url.hostname} 的 WebVPN hostKey。`,
      action: "REPORT_BUG",
      hint: "可在 src/core/auth/webvpn.ts 的 KNOWN_HOST_KEYS 中补充。",
    });
  }
  const scheme = url.protocol === "https:" ? "https" : "http";
  return `${WEBVPN_HOST}/${scheme}/${key}${url.pathname}${url.search}`;
}

/**
 * 漫游到教务系统并抓取课表 JSONP。
 *
 * 前提：已完成 establishWebVpnSession（WebVPN ticket + 反代内 id 会话）。
 * 链路：ROAMING_URL（yyfwid=课表）→ 返回 roamingurl → 跟随 → zhjw 会话 → jxmh_out.do。
 */
export async function fetchScheduleViaWebVpn(params: {
  fetch: Fetch;
  semesterStart: string; // YYYYMMDD
  semesterEnd: string;
  yyfwid?: string | undefined;
}): Promise<string> {
  const { fetch } = params;
  const yyfwid = params.yyfwid ?? YYFWID_KB;

  await roamZhjwViaWebVpn(fetch, yyfwid);
  return fetchJxrl(fetch, params.semesterStart, params.semesterEnd);
}

/** 在 WebVPN 反代内经 info 漫游建立 zhjw 会话。 */
async function roamZhjwViaWebVpn(fetch: Fetch, yyfwid: string): Promise<void> {
  // 1. info 漫游接口拿 roamingurl（JSON）
  const roamResp = await fetch(`${WEBVPN_ROAMING_URL}?yyfwid=${yyfwid}&machine=p`);
  const roamText = await roamResp.text();
  let roamingUrl: string | undefined;
  try {
    const json = JSON.parse(roamText) as { object?: { roamingurl?: string } };
    roamingUrl = json.object?.roamingurl?.replace(/&amp;/g, "&");
  } catch {
    // 非 JSON（可能落在登录页）
  }
  if (!roamingUrl) {
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "WebVPN 会话无效或 info 漫游失败（未返回 roamingurl）。",
      action: "ASK_USER_LOGIN",
      hint: "请重新运行 `thu webvpn login`。",
    });
  }

  // roamingurl 可能是相对 info 域的完整 URL，转成反代 URL
  const roamTarget = toWebVpnUrl(roamingUrl);
  await fetch(roamTarget, { redirect: "follow" });
}

async function fetchJxrl(
  fetch: Fetch,
  semesterStart: string,
  semesterEnd: string,
): Promise<string> {
  // 2. 抓课表 JSONP（zhjw 反代）
  const jxrlUrl = `${WEBVPN_JXRL_PREFIX}${semesterStart}&p_end_date=${semesterEnd}&jsoncallback=m`;
  const resp = await fetch(jxrlUrl);
  const text = await resp.text();
  if (text.includes("登陆超时") || text.includes("用户登陆超时")) {
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "教务会话未建立（WebVPN 漫游后仍超时）。",
      action: "ASK_USER_LOGIN",
      hint: "请重新 `thu webvpn login`；若反复失败请报告。",
    });
  }
  return text;
}

/** zhjw 成绩页的 WebVPN 反代地址（thu-info-app GET_BKS_REPORT_URL 同款，zhjw 用 /http/）。 */
export const WEBVPN_REPORT_URL = `${WEBVPN_HOST}/http/${ZHJW_HOST_KEY}/cj.cjCjbAll.do?m=bks_cjdcx&cjdlx=zw&flag=di1`;

/**
 * 校外经 WebVPN 取成绩页（GBK HTML，返回解码后的文本，交给 parseReportHtml）。
 * 前提：`thu webvpn login` 建立过 WebVPN 会话（密码登录时会自动建立）。
 */
export async function fetchGradesHtmlViaWebVpn(params: { fetch: Fetch }): Promise<string> {
  const { fetch } = params;
  for (let attempt = 0; attempt < 2; attempt++) {
    await roamZhjwViaWebVpn(fetch, YYFWID_KB);
    const resp = await fetch(WEBVPN_REPORT_URL, { redirect: "follow" });
    const html = new TextDecoder("gbk").decode(Buffer.from(await resp.arrayBuffer()));
    if (html.includes("cellspacing") && !html.includes("登陆超时")) return html;
  }
  throw new ThuError({
    code: "AUTH_REQUIRED",
    message: "经 WebVPN 打开成绩页失败（教务会话未建立）。",
    action: "ASK_USER_LOGIN",
    hint: "请运行 `thu webvpn login` 重新建立 WebVPN 会话后重试。",
  });
}

/**
 * WebVPN 会话探活（只读）：请求 info 漫游接口，能拿到 roamingurl 才算真的可用。
 * 只看 wengine_vpn_ticket cookie 在不在是不够的——过期的 ticket 还留在 jar 里。
 */
export async function probeWebVpnSession(fetch: Fetch): Promise<boolean> {
  try {
    const resp = await fetch(`${WEBVPN_ROAMING_URL}?yyfwid=${YYFWID_KB}&machine=p`);
    const json = JSON.parse(await resp.text()) as { object?: { roamingurl?: unknown } };
    return typeof json.object?.roamingurl === "string" && json.object.roamingurl !== "";
  } catch {
    return false;
  }
}
