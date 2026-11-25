/**
 * 图书馆：在借书籍 / 借阅历史（discover.lib，Primo 后端）与座位预约记录（seat.lib）。
 *
 * thu-info-app 没有实现借阅，这里的链路是从 discover 前端 JS 逆向、2026-11-23 实测跑通的：
 *
 *   discover /samlsp/redirectLogin?service=…/transition
 *     → 自动提交 SAMLRequest 表单 → idp.tsinghua.edu.cn（Shibboleth）
 *     → 「Loading Session Information」表单（localStorage 探测，原样提交）
 *     → id.tsinghua.edu.cn 表单 → checkSingle（信任设备免密）→ idp /Authn/External/info?ticket=
 *     → 自动提交 SAMLResponse 表单 → discover /transition?ticket=…
 *   GET /tsinghuasearch/primo/samlTicket?ticket= → 用户信息，其中 jwt 字段是**用户级** JWT
 *     （POST /primo/jwt 拿到的是访客 JWT，查借阅会报「读者ID无效」）
 *   POST /tsinghuasearch/primo/loans（form：lang, offset, bulk, type=active|history）
 *     头 PrimoAuthorization: Bearer <jwt>，同时要带上面链路留下的 discover 会话 cookie
 */
import { TTL, withCache } from "../cache.js";
import { requireCampus } from "../network.js";
import { ThuError } from "../errors.js";
import { ID_CHECK_SINGLE, roamWithCheckSingle } from "../auth/zhjw-roam.js";

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface LibrarySessionParams {
  fetch: Fetch;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
}

const DISCOVER = "https://discover.lib.tsinghua.edu.cn";
const PRIMO = `${DISCOVER}/tsinghuasearch/primo`;

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function attr(tag: string, name: string): string | undefined {
  return new RegExp(`\\b${name}="([^"]*)"`, "i").exec(tag)?.[1];
}

/** 取页面里第一个 form 的 action 与全部 input（含无 value 的），用于自动提交 SAML/Shibboleth 表单。 */
export function extractAutoForm(
  html: string,
  baseUrl: string,
): { action: string; fields: [string, string][] } | null {
  const m = /(<form\b[^>]*>)([\s\S]*?)<\/form>/i.exec(html);
  if (!m) return null;
  const fields: [string, string][] = [];
  for (const im of (m[2] ?? "").matchAll(/<input\b[^>]*>/gi)) {
    const name = attr(im[0], "name");
    if (name) fields.push([name, decodeEntities(attr(im[0], "value") ?? "")]);
  }
  const action = new URL(decodeEntities(attr(m[1] ?? "", "action") ?? baseUrl), baseUrl).href;
  return { action, fields };
}

function authExpired(detail: string): ThuError {
  return new ThuError({
    code: "AUTH_EXPIRED",
    message: `图书馆登录失败：${detail}`,
    action: "ASK_USER_LOGIN",
    hint: "统一身份认证会话可能已过期，请运行 `thu auth login --passkey`（或 `thu auth login`）。",
  });
}

/** 走完 discover SAML 链，返回用户级 JWT（会话 cookie 留在 fetch 的 jar 里）。 */
export async function loginDiscover(params: LibrarySessionParams): Promise<string> {
  const { fetch } = params;
  const service = `${DISCOVER}/transition?targetUrl=${encodeURIComponent(`${DISCOVER}/`)}`;
  let url = `${DISCOVER}/samlsp/redirectLogin?service=${encodeURIComponent(service)}`;
  let init: RequestInit = {};
  let ticket: string | undefined;
  let usedCheckSingle = false;

  for (let step = 0; step < 12 && ticket === undefined; step++) {
    const resp = await fetch(url, init);
    const html = await resp.text();
    const finalUrl = resp.url || url;

    if (finalUrl.startsWith(DISCOVER)) {
      ticket = /[?&]ticket=([^&#]+)/.exec(finalUrl)?.[1];
      if (ticket) break;
    }

    if (finalUrl.includes("id.tsinghua.edu.cn")) {
      if (!html.includes("checkSingle") || usedCheckSingle) {
        throw authExpired("统一身份认证要求输入密码");
      }
      usedCheckSingle = true;
      const form = new FormData();
      form.append("i_rememberme", "on");
      form.append("fingerPrint", params.fingerPrint);
      form.append("fingerGenPrint", params.fingerGenPrint ?? "");
      form.append("fingerGenPrint3", params.fingerGenPrint3 ?? "");
      const check = await (await fetch(ID_CHECK_SINGLE, { method: "POST", body: form })).text();
      const jump =
        /href="([^"]+)"[^>]*>\s*直接跳转/.exec(check)?.[1] ??
        /location\.replace\(["']([^"']+)["']\)/.exec(check)?.[1];
      if (!jump) throw authExpired("免密通道没有返回跳转地址");
      url = decodeEntities(jump);
      init = {};
      continue;
    }

    const form = extractAutoForm(html, finalUrl);
    if (form && /idp\.tsinghua\.edu\.cn|discover\.lib\.tsinghua\.edu\.cn/.test(form.action)) {
      url = form.action;
      init = {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(form.fields).toString(),
      };
      continue;
    }

    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: `图书馆登录链在 ${new URL(finalUrl).host} 停住了（页面结构与预期不符）。`,
      action: "REPORT_BUG",
    });
  }
  if (!ticket) throw authExpired("登录链步数超限");

  const info = (await (
    await fetch(`${PRIMO}/samlTicket?ticket=${encodeURIComponent(ticket)}`)
  ).json()) as { code?: number; msg?: string; data?: { jwt?: unknown } | null };
  const jwt = typeof info.data?.jwt === "string" ? info.data.jwt.replace(/^"|"$/g, "") : "";
  if (info.code !== 200 || jwt.split(".").length !== 3) {
    throw authExpired(`换取读者身份失败（${info.msg ?? "无 jwt"}）`);
  }
  return jwt;
}

// ---------- 借阅 ----------

export interface LibraryLoan {
  title: string;
  author: string;
  call_number: string;
  library: string;
  location: string;
  barcode: string;
  /** YYYY-MM-DD */
  loan_date: string | null;
  /** YYYY-MM-DD（在借）；历史记录里是应还日期 */
  due_date: string | null;
  /** HH:MM */
  due_time: string | null;
  /** 只有历史记录有：实际归还日期 */
  return_date: string | null;
  /** 距离应还日期的天数（按本地日历日；负数 = 已逾期）；历史记录为 null */
  days_left: number | null;
  overdue: boolean;
  renewable: boolean;
  /** 最晚可续借到的日期 */
  max_renew_date: string | null;
  status: string;
}

function ymd(s: unknown): string | null {
  const v = typeof s === "string" ? s.trim() : "";
  return /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : null;
}

function hm(s: unknown): string | null {
  const v = typeof s === "string" ? s.trim() : "";
  return /^\d{4}$/.test(v) ? `${v.slice(0, 2)}:${v.slice(2)}` : null;
}

function str(v: unknown): string {
  return typeof v === "string"
    ? v.replace(/\s+/g, " ").trim()
    : typeof v === "number"
      ? String(v)
      : "";
}

/** 本地日历日差：due - today。 */
export function calendarDaysBetween(today: Date, dueYmd: string): number {
  const [y, m, d] = dueYmd.split("-").map(Number) as [number, number, number];
  const a = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((Date.UTC(y, m - 1, d) - a) / 86_400_000);
}

/** 归一化 /primo/loans 的响应。`now` 仅供测试注入。 */
export function parseLoansResponse(
  raw: unknown,
  now: Date = new Date(),
): {
  items: LibraryLoan[];
  more: boolean;
} {
  const env = raw as {
    code?: number;
    msg?: string;
    data?: {
      status?: string;
      "reply-text"?: string;
      data?: { loans?: { loan?: unknown; showmore?: unknown } };
    } | null;
  } | null;
  if (env?.code === -1) throw authExpired(env.msg ?? "未登录");
  if (env?.code !== 200 || !env.data) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: `图书馆借阅接口返回异常：${env?.msg ?? "无法解析"}`,
      action: "REPORT_BUG",
    });
  }
  if (env.data.status !== "ok") {
    // 实测：访客 JWT → status=failed, reply-text=读者ID无效
    throw authExpired(env.data["reply-text"] ?? "读者身份无效");
  }
  const loans = env.data.data?.loans;
  const list = Array.isArray(loans?.loan) ? (loans.loan as Record<string, unknown>[]) : [];
  const more = Array.isArray(loans?.showmore) && loans.showmore[0] === "Y";
  const items = list.map((l): LibraryLoan => {
    const due = ymd(l.duedate);
    const returned = ymd(l.returndate);
    const daysLeft = due && !returned ? calendarDaysBetween(now, due) : null;
    return {
      title: str(l.title),
      author: str(l.author),
      call_number: str(l.callnumber),
      library: str(l.mainlocationname),
      location: str(l.secondarylocationname),
      barcode: str(l.itembarcode),
      loan_date: ymd(l.loandate),
      due_date: due,
      due_time: hm(l.duehour),
      return_date: returned,
      days_left: daysLeft,
      overdue: daysLeft !== null && daysLeft < 0,
      renewable: l.renew === "Y",
      max_renew_date: ymd(l.maxrenewdate),
      status: str(l.loanstatus) || str(l.itemstatusname),
    };
  });
  return { items, more };
}

async function fetchLoansUncached(
  params: LibrarySessionParams & { type: "active" | "history"; max: number },
): Promise<LibraryLoan[]> {
  const jwt = await loginDiscover(params);
  const out: LibraryLoan[] = [];
  const bulk = Math.min(50, params.max);
  for (let offset = 1; out.length < params.max; offset += bulk) {
    const resp = await params.fetch(`${PRIMO}/loans`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        PrimoAuthorization: `Bearer ${jwt}`,
      },
      body: new URLSearchParams({
        lang: "zh_CN",
        offset: String(offset),
        bulk: String(bulk),
        type: params.type,
      }).toString(),
    });
    const { items, more } = parseLoansResponse(await resp.json());
    out.push(...items);
    if (!more || items.length === 0) break;
  }
  return out.slice(0, params.max);
}

/** 在借书籍（type=active，按应还日期升序）或借阅历史（type=history）。 */
export async function fetchLibraryLoans(
  params: LibrarySessionParams & { type?: "active" | "history"; max?: number },
): Promise<LibraryLoan[]> {
  await requireCampus("图书馆借阅");
  const type = params.type ?? "active";
  const max = params.max ?? (type === "active" ? 200 : 100);
  const items = await withCache("life.library_loans", { type, max }, TTL.MEDIUM, () =>
    fetchLoansUncached({ ...params, type, max }),
  );
  if (type === "active") {
    // 缓存里存的是取数时算的 days_left，这里按当前日期重算
    const now = new Date();
    for (const it of items) {
      it.days_left = it.due_date ? calendarDaysBetween(now, it.due_date) : null;
      it.overdue = it.days_left !== null && it.days_left < 0;
    }
    items.sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
  }
  return items;
}

// ---------- 座位预约记录 ----------

/** 座位系统的「用户级」登录 payload（thu-info-app getAccessToken 同款）。 */
const SEAT_USER_FORM_URL =
  "https://id.tsinghua.edu.cn/do/off/ui/auth/login/form/ef84f6d6784f6b834e5214f432d6173f/0?/api/id_tsinghua_callback";
const SEAT_BOOK_RECORD_URL = "https://seat.lib.tsinghua.edu.cn/user/index/book";

export interface SeatBooking {
  id: string;
  /** 「文科图书馆-三层-C区:F3C013」 */
  space: string;
  start: string;
  end: string;
  status: string;
}

const cellText = (s: string): string =>
  decodeEntities(s.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

/** 解析 /user/index/book 表格；按表头名定位列（注释掉的复选框列先剥掉）。 */
export function parseSeatBookingsHtml(html: string): SeatBooking[] | null {
  const clean = html.replace(/<!--[\s\S]*?-->/g, "");
  if (!clean.includes("<tbody")) return null;
  const head = [...clean.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((m) =>
    cellText(m[1] ?? ""),
  );
  const col = (name: string): number => head.findIndex((h) => h.includes(name));
  const idx = {
    id: col("预约号"),
    space: col("预约空间"),
    start: col("开始时间"),
    end: col("结束时间"),
    status: col("状态"),
  };
  if (Object.values(idx).some((i) => i < 0)) return null;
  const body = clean.slice(clean.indexOf("<tbody"), clean.indexOf("</tbody>") + 8);
  const out: SeatBooking[] = [];
  for (const row of body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...(row[1] ?? "").matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
      cellText(m[1] ?? ""),
    );
    const get = (i: number): string => cells[i] ?? "";
    if (!get(idx.id)) continue;
    out.push({
      id: get(idx.id),
      space: get(idx.space),
      start: get(idx.start),
      end: get(idx.end),
      status: get(idx.status),
    });
  }
  return out;
}

/** 座位预约记录（最近一页，最新在前）。 */
export async function fetchSeatBookings(params: LibrarySessionParams): Promise<SeatBooking[]> {
  await requireCampus("图书馆座位预约");
  return withCache("life.seat_bookings", {}, TTL.FAST, async () => {
    await roamWithCheckSingle({
      fetch: params.fetch,
      fingerPrint: params.fingerPrint,
      fingerGenPrint: params.fingerGenPrint,
      fingerGenPrint3: params.fingerGenPrint3,
      targetUrl: SEAT_USER_FORM_URL,
      isSolved: (u) => u.includes("seat.lib.tsinghua.edu.cn"),
    });
    const resp = await params.fetch(SEAT_BOOK_RECORD_URL);
    const parsed = parseSeatBookingsHtml(await resp.text());
    if (parsed === null) {
      throw resp.url.includes("/user/")
        ? new ThuError({
            code: "UPSTREAM_CHANGED",
            message: "座位预约记录页结构与预期不符。",
            action: "REPORT_BUG",
          })
        : authExpired("座位系统未进入用户态");
    }
    return parsed;
  });
}
