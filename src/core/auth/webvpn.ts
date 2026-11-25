import { createCipheriv, createDecipheriv } from "node:crypto";
import { sm2 } from "sm-crypto";
import * as cheerio from "cheerio";
import type { Fetch } from "thu-learn-lib";
import { ThuError } from "../errors.js";
import { INFO_ROAMING_APP, roamWithCheckSingle } from "./zhjw-roam.js";

/**
 * WebVPN（webvpn.tsinghua.edu.cn）会话 + 校内系统漫游。
 *
 * ⭐ 核心认知（2026-11-21 逆向定案）：
 * 1. WebVPN 本身走 OAuth（oauth.tsinghua.edu.cn, client_id=WEBVPN）。
 *    换票给校内系统：2026-11-25 校外实测，反代内的 info 会把未登录用户跳到**真实**
 *    id.tsinghua.edu.cn——用本机 id 会话 checkSingle 换出 ticket，再经反代交给 info 即可
 *    （见 roamZhjwPortalViaWebVpn）。
 * 2. 每个"目标系统"都需要一次独立的换票：zhjw 课表走
 *    info 门户 onlineAppRedirect（ROAMING_URL, yyfwid=课表的 YYFWID）。
 * 3. hostKey 表来自 thu-info-app（77726476706e69737468656265737421 前缀 = "wrdvpnisthebest!" hex）。
 */

export const WEBVPN_HOST = "https://webvpn.tsinghua.edu.cn";

/**
 * WebVPN（wengine）hostKey = hex(IV) + hex(AES-128-CFB(host))，key = IV = "wrdvpnisthebest!"。
 * 这就是 thu-info-app HOST_MAP 里那些串的来历（逐个核对过 zhjw/info/learn/jxgl/id），
 * 所以任何校内域名都能现算，不用再维护白名单。
 */
const WENGINE_KEY = Buffer.from("wrdvpnisthebest!");
const WENGINE_PREFIX = WENGINE_KEY.toString("hex");

/** 算出某个校内域名的 WebVPN hostKey。 */
export function webVpnHostKey(hostname: string): string {
  const cipher = createCipheriv("aes-128-cfb", WENGINE_KEY, WENGINE_KEY);
  const enc = Buffer.concat([cipher.update(hostname, "utf8"), cipher.final()]);
  return WENGINE_PREFIX + enc.toString("hex");
}

/** hostKey → 域名（webVpnHostKey 的逆运算）；格式不对返回 null。 */
export function decodeWebVpnHostKey(hostKey: string): string | null {
  if (!/^[0-9a-f]+$/i.test(hostKey) || hostKey.length <= 32 || hostKey.length % 2 !== 0)
    return null;
  if (hostKey.slice(0, 32).toLowerCase() !== WENGINE_PREFIX) return null;
  const decipher = createDecipheriv("aes-128-cfb", WENGINE_KEY, WENGINE_KEY);
  const host = Buffer.concat([
    decipher.update(Buffer.from(hostKey.slice(32), "hex")),
    decipher.final(),
  ]).toString("utf8");
  return /^[a-z0-9.-]+$/i.test(host) ? host : null;
}

/** 只代理清华校内域名（WebVPN 也只放行这些）。 */
export function isCampusHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    (h === "tsinghua.edu.cn" || h.endsWith(".tsinghua.edu.cn")) && h !== "webvpn.tsinghua.edu.cn"
  );
}

const ID_HOST = "id.tsinghua.edu.cn";

/** WebVPN 反代内的统一身份认证端点（id 本身也走反代！）。 */
const WEB_VPN_ID_HOST_KEY = webVpnHostKey("id.tsinghua.edu.cn");
export const WEB_VPN_ID_FORM_BASE = `${WEBVPN_HOST}/https/${WEB_VPN_ID_HOST_KEY}/do/off/ui/auth/login/form/`;
export const WEB_VPN_ID_LOGIN_CHECK = `${WEBVPN_HOST}/https/${WEB_VPN_ID_HOST_KEY}/do/off/ui/auth/login/check`;

/** info 门户的应用漫游接口（换票给校内系统）。 */
const INFO_HOST = webVpnHostKey("info.tsinghua.edu.cn");
export const WEBVPN_ROAMING_URL = `${WEBVPN_HOST}/https/${INFO_HOST}/b/yyfw/vyyfwxx/info/portal_fg/common/onlineAppRedirect`;

/** 教务课表 JSONP 接口（zhjw 反代）。 */
const ZHJW_HOST_KEY = webVpnHostKey("zhjw.cic.tsinghua.edu.cn");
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

/** 信任设备指纹（checkSingle 免密通道用）。 */
export interface DeviceFingerprints {
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
}

/** WebVPN 因出口 IP 变化踢掉了会话（`/login?logoutByIpChange=true`）。 */
function ipChangedError(cause?: unknown): ThuError {
  return new ThuError({
    code: "NETWORK_OFF_CAMPUS",
    cause,
    message: cause
      ? "WebVPN 会话建立后立即失效（多半是出口 IP 在请求之间变化）。"
      : "WebVPN 检测到出口 IP 变化，会话被注销（logoutByIpChange）。",
    action: "CHECK_NETWORK",
    hint: "WebVPN 会话绑定 IP：请在网络稳定的环境下重试（关闭会切换出口的代理 / 多线路负载均衡）。",
  });
}

/**
 * 免密建立 WebVPN 会话：webvpn/login → oauth（client_id=WEBVPN）→ id checkSingle（信任设备）
 * → oauth callback → webvpn/login?oauth_login=true&code=… → wengine_vpn_ticket 生效。
 *
 * 2026-11-25 校外实测：信任设备后这条链**不需要密码**，所以 Passkey / 扫码登录的用户
 * 也能自动用上 WebVPN；只有设备未被信任（落到 i_user 表单）时才需要 `thu webvpn login` 输密码。
 */
export async function ensureWebVpnSession(params: {
  fetch: Fetch;
  device: DeviceFingerprints;
}): Promise<void> {
  let landed: { url: string };
  try {
    landed = await roamWithCheckSingle({
      fetch: params.fetch,
      fingerPrint: params.device.fingerPrint,
      fingerGenPrint: params.device.fingerGenPrint,
      fingerGenPrint3: params.device.fingerGenPrint3,
      targetUrl: `${WEBVPN_HOST}/`,
      isSolved: (url) =>
        url.startsWith(`${WEBVPN_HOST}/`) &&
        (url.includes("logoutByIpChange") || !/^\/login\b/.test(new URL(url).pathname)),
    });
  } catch (err) {
    // 每轮 checkSingle 都成功、换到了 code，却又被打回登录页：会话一建立就失效。
    // 实测这是出口 IP 在请求之间变化（WebVPN 会话绑定 IP）；AUTH_* 之类原样抛出
    if (err instanceof ThuError && err.code === "UPSTREAM_TIMEOUT") throw ipChangedError(err);
    throw err;
  }
  if (landed.url.includes("logoutByIpChange")) throw ipChangedError();
}

/**
 * 把校内 URL 转成 WebVPN 反代 URL：`/{scheme}[-{port}]/{hostKey}{path}{query}`。
 * 已经是 WebVPN 地址的原样返回。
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
  if (url.hostname === "webvpn.tsinghua.edu.cn") return url.href;
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ThuError({
      code: "INVALID_ARGS",
      message: `WebVPN 只能代理 http/https 地址: ${originUrl}`,
      action: "FIX_ARGS",
    });
  }
  if (!isCampusHost(url.hostname)) {
    throw new ThuError({
      code: "INVALID_ARGS",
      message: `${url.hostname} 不是清华校内域名，WebVPN 不代理。`,
      action: "FIX_ARGS",
      hint: "只支持 *.tsinghua.edu.cn。",
    });
  }
  const scheme = url.protocol.slice(0, -1) + (url.port ? `-${url.port}` : "");
  return `${WEBVPN_HOST}/${scheme}/${webVpnHostKey(url.hostname)}${url.pathname}${url.search}${url.hash}`;
}

/** WebVPN 反代 URL → 原始校内 URL；不是反代地址（或解不出来）返回 null。支持相对路径 `/https/<key>/…`。 */
export function fromWebVpnUrl(proxied: string): string | null {
  let url: URL;
  try {
    url = new URL(proxied, WEBVPN_HOST);
  } catch {
    return null;
  }
  if (url.hostname !== "webvpn.tsinghua.edu.cn") return null;
  const m = /^\/(https?)(?:-(\d+))?\/([0-9a-f]+)(\/.*)?$/i.exec(url.pathname);
  if (!m) return null;
  const host = decodeWebVpnHostKey(m[3] ?? "");
  if (!host) return null;
  const port = m[2] ? `:${m[2]}` : "";
  return `${(m[1] ?? "https").toLowerCase()}://${host}${port}${m[4] ?? "/"}${url.search}${url.hash}`;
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
  device?: DeviceFingerprints | undefined;
}): Promise<string> {
  const { fetch } = params;
  const yyfwid = params.yyfwid ?? YYFWID_KB;

  await roamZhjwViaWebVpn(fetch, yyfwid, params.device);
  return fetchJxrl(fetch, params.semesterStart, params.semesterEnd);
}

/** 请求 info 漫游接口拿 roamingurl；会话无效（落到登录页等）返回 null。 */
async function fetchRoamingUrl(fetch: Fetch, yyfwid: string): Promise<string | null> {
  const roamResp = await fetch(`${WEBVPN_ROAMING_URL}?yyfwid=${yyfwid}&machine=p`);
  if (roamResp.url.includes("logoutByIpChange")) throw ipChangedError();
  try {
    const json = JSON.parse(await roamResp.text()) as { object?: { roamingurl?: string } };
    const url = json.object?.roamingurl?.replace(/&amp;/g, "&");
    return url !== undefined && url !== "" ? url : null;
  } catch {
    return null; // 非 JSON（落在登录页）
  }
}

/**
 * 在 WebVPN 反代内经 info 漫游建立 zhjw 会话。
 * 给了 device 时，WebVPN 会话失效会先免密重建一次再重试。
 */
export async function roamZhjwViaWebVpn(
  fetch: Fetch,
  yyfwid: string = YYFWID_KB,
  device?: DeviceFingerprints,
): Promise<void> {
  let roamingUrl = await fetchRoamingUrl(fetch, yyfwid);
  if (!roamingUrl && device) {
    await ensureWebVpnSession({ fetch, device });
    roamingUrl = await fetchRoamingUrl(fetch, yyfwid);
    // 2026-11-25 校外实测：免密建立的 WebVPN 会话里 info 门户未登录，onlineAppRedirect 一律 403。
    // 改走网页漫游：反代内 roamingToApp → 真实 id checkSingle → ticket 经反代交给 info → zhjw portal3rd
    if (!roamingUrl) {
      await roamZhjwPortalViaWebVpn(fetch, device);
      return;
    }
  }
  if (!roamingUrl) {
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "WebVPN 会话无效或 info 漫游失败（未返回 roamingurl）。",
      action: "ASK_USER_LOGIN",
      hint: "请运行 `thu webvpn login` 重新建立 WebVPN 会话。",
    });
  }
  // roamingurl 可能是原始 info 地址，也可能已是（相对的）反代地址
  await fetch(toWebVpnUrl(new URL(roamingUrl, WEBVPN_HOST).href), { redirect: "follow" });
}

/**
 * 经 WebVPN 的网页漫游建立 zhjw 会话（不依赖 onlineAppRedirect）。
 *
 * 反代内的 info 会把未登录用户跳到**真实**的 id.tsinghua.edu.cn（不走反代），
 * 所以 id 请求直连、其余校内域名走反代：checkSingle 用本机信任设备的 id 会话换出 info ticket，
 * ticket 经反代交给 info，info 再漫游到反代内的 zhjw portal3rd。
 */
export async function roamZhjwPortalViaWebVpn(
  fetch: Fetch,
  device: DeviceFingerprints,
): Promise<string> {
  const landed = await roamWithCheckSingle({
    fetch: createWebVpnFetch(fetch, { directHosts: [ID_HOST] }),
    // 只取指纹字段：调用方传来的 device 可能是带 fetch 的整个 params（如空教室），展开会覆盖 fetch
    fingerPrint: device.fingerPrint,
    fingerGenPrint: device.fingerGenPrint,
    fingerGenPrint3: device.fingerGenPrint3,
    targetUrl: INFO_ROAMING_APP,
    isSolved: (url) => url.includes("zhjw.cic.tsinghua.edu.cn") && url.includes("portal3rd"),
  });
  if (landed.url.includes("logoutByIpChange")) throw ipChangedError();
  return landed.url;
}

/** zhjw portal3rd 课表页（周模板 HTML，GBK）。 */
export const ZHJW_PORTAL_SCHEDULE_URL =
  "http://zhjw.cic.tsinghua.edu.cn/portal3rd.do?url=/portal3rd.do&m=bks_yjkbSearch";

/**
 * 校外经 WebVPN 取 portal3rd 课表页（解码后的 HTML，交给 extractPortalCells）。
 * jxmh_out.do JSON 只认 App 会话入口（onlineAppRedirect），网页漫游建立的会话拿不到，用它兜底。
 */
export async function fetchPortalScheduleHtmlViaWebVpn(params: {
  fetch: Fetch;
  device?: DeviceFingerprints | undefined;
}): Promise<string> {
  await roamZhjwViaWebVpn(params.fetch, YYFWID_KB, params.device);
  const resp = await params.fetch(toWebVpnUrl(ZHJW_PORTAL_SCHEDULE_URL), { redirect: "follow" });
  return new TextDecoder("gbk").decode(Buffer.from(await resp.arrayBuffer()));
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
export async function fetchGradesHtmlViaWebVpn(params: {
  fetch: Fetch;
  device?: DeviceFingerprints | undefined;
}): Promise<string> {
  const { fetch } = params;
  for (let attempt = 0; attempt < 2; attempt++) {
    await roamZhjwViaWebVpn(fetch, YYFWID_KB, params.device);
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
 * WebVPN 会话探活（只读）：打开 WebVPN 首页，停在首页（没被打回 /login 或 id 登录页）才算可用。
 * 只看 wengine_vpn_ticket cookie 在不在是不够的——过期的 ticket 还留在 jar 里。
 * （不用 info onlineAppRedirect：免密建立的会话里 info 未登录，那个接口一律 403。）
 */
export async function probeWebVpnSession(fetch: Fetch): Promise<boolean> {
  try {
    const resp = await fetch(`${WEBVPN_HOST}/`, { redirect: "follow" });
    const html = await resp.text();
    return (
      resp.url.startsWith(`${WEBVPN_HOST}/`) &&
      !/^\/login\b/.test(new URL(resp.url).pathname) &&
      !html.includes("checkSingle") &&
      !html.includes("i_user")
    );
  } catch {
    return false;
  }
}

/** 把文本里出现的 WebVPN 反代地址（绝对或 `/https/<key>/…` 相对形式）还原成原始校内地址。 */
export function unproxyText(text: string): string {
  return text.replace(
    /(?:https:\/\/webvpn\.tsinghua\.edu\.cn)?\/(https?)(-\d+)?\/(77726476706e69737468656265737421[0-9a-f]+)(?=[/?#'"\s<>]|$)/gi,
    (whole, scheme: string, port: string | undefined, key: string) => {
      const host = decodeWebVpnHostKey(key);
      return host ? `${scheme.toLowerCase()}://${host}${port ? `:${port.slice(1)}` : ""}` : whole;
    },
  );
}

function requestUrl(input: string | URL | Request): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

/** 让 Response 看起来像直连拿到的：url 与文本正文里的反代地址都还原成原始地址。 */
function unproxyResponse(resp: Response): Response {
  const original = fromWebVpnUrl(resp.url);
  // 新建一个 Response 承载同一 body：原对象的 url 等属性可能不可改
  const wrapped = new Response(resp.body, {
    status: resp.status,
    statusText: resp.statusText,
    headers: resp.headers,
  });
  Object.defineProperty(wrapped, "url", { value: original ?? resp.url, configurable: true });
  const rawText = wrapped.text.bind(wrapped);
  const rawClone = wrapped.clone.bind(wrapped);
  Object.defineProperty(wrapped, "text", {
    value: async () => unproxyText(await rawText()),
    configurable: true,
  });
  Object.defineProperty(wrapped, "clone", {
    value: () => {
      const c = rawClone();
      Object.defineProperty(c, "url", { value: wrapped.url, configurable: true });
      return unproxyResponse(c);
    },
    configurable: true,
  });
  return wrapped;
}

/**
 * 把一个 fetch 包成「经 WebVPN 访问」的 fetch：
 * - 请求的 *.tsinghua.edu.cn 地址自动改写成反代地址（其它地址原样）
 * - 响应的 url、text() 里的反代地址还原成原始地址，
 *   这样 roamWithCheckSingle 的 isSolved / ticket 正则、各 adapter 的 URL 判断都不用改。
 * arrayBuffer()/json() 不做改写（GBK 页面、JSON 接口里一般不含需要跟随的地址）。
 */
export function createWebVpnFetch(
  base: Fetch,
  opts: {
    /** 不走反代、直连的校内域名（如 id：反代内的 info 会跳到真实 id）。 */
    directHosts?: readonly string[];
  } = {},
): Fetch {
  const direct = new Set((opts.directHosts ?? []).map((h) => h.toLowerCase()));
  return async (input, init) => {
    const url = requestUrl(input);
    let target = url;
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (isCampusHost(host) && !direct.has(host)) target = toWebVpnUrl(url);
    } catch {
      /* 相对地址等：原样交给底层 */
    }
    const resp = await base(input instanceof Request ? new Request(target, input) : target, init);
    return unproxyResponse(resp);
  };
}

/**
 * 校外经 WebVPN 取空教室页（GBK HTML，解码后交给 parseClassroomHtml）。
 * 链路与课表相同：info 漫游建立 zhjw 会话 → 反代内请求 pk.classroomctrl.do。
 */
export async function fetchClassroomHtmlViaWebVpn(params: {
  fetch: Fetch;
  device?: DeviceFingerprints | undefined;
  /** 原始 zhjw 地址（含 GBK 编码的楼名）。 */
  zhjwUrl: string;
}): Promise<string> {
  await roamZhjwViaWebVpn(params.fetch, YYFWID_KB, params.device);
  const resp = await params.fetch(toWebVpnUrl(params.zhjwUrl), { redirect: "follow" });
  return new TextDecoder("gbk").decode(Buffer.from(await resp.arrayBuffer()));
}
