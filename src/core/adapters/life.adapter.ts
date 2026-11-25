/**
 * 校园生活模块：洗衣机（washer）+ 宿舍电费（elec）+ 校园卡（card）。
 *
 * 数据源（2026-11-21 实测）：
 * - washer: 捷利 api.cleverschool.cn（63 栋楼，真实状态）+ 海尔 yshz-user.haier-ioc.com
 *   （`washer.sdevs.top` 已死，thu-info-app 现在用多 provider）
 * - elec: m.myhome.tsinghua.edu.cn（家园漫游链，weixin_student_electricity_search.aspx）
 * - card: card.tsinghua.edu.cn（独立 CAS hash eea30cbe…，AES-ECB 响应，密钥在密文前 16 字符）
 */

// ---------- 洗衣机 ----------

export type WasherStatus = "idle" | "working" | "error" | "offline" | "standby" | "unknown";

export interface WasherDevice {
  name: string;
  type: string;
  floor: string;
  status: WasherStatus;
  /** 剩余分钟数（工作状态时）；-1 = 未知。 */
  eta_minutes: number;
  update_time: string;
}

export interface WasherBuilding {
  id: string;
  name: string;
  provider: "jieli" | "haile";
}

const JIELI_TOWER_URL = "https://api.cleverschool.cn/washapi4/device/tower";
const JIELI_STATUS_URL = "https://api.cleverschool.cn/washapi4/device/status";

/** 解析捷利状态串：「状态:运转 剩余时间:27分钟 更新时间:2024-11-26 10:53:35」。 */
export function parseJieliStatus(statusText: string): {
  status: WasherStatus;
  eta_minutes: number;
  update_time: string;
} {
  let status: WasherStatus = "unknown";
  let eta = -1;
  let updateTime = "";
  const parts = statusText.split(/\s+/);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] ?? "";
    if (part.includes("待机")) status = "idle";
    else if (part.includes("工作") || part.includes("运转")) status = "working";
    else if (part.includes("剩余")) {
      const n = /\d+/.exec(part)?.[0];
      if (n) eta = Number.parseInt(n, 10);
    } else if (part.includes("更新时间:")) {
      updateTime = part.slice("更新时间:".length) + " " + (parts[i + 1] ?? "");
    }
  }
  return { status, eta_minutes: eta, update_time: updateTime.trim() };
}

export async function fetchJieliBuildings(): Promise<WasherBuilding[]> {
  const resp = await fetch(JIELI_TOWER_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  const json = (await resp.json()) as {
    errorCode?: unknown;
    errorMsg?: string;
    data?: { text: string; value: string }[];
  };
  if (json.errorCode != null) {
    throw new ThuError({
      code: "UPSTREAM_TIMEOUT",
      message: json.errorMsg ?? "捷利接口错误",
      action: "RETRY_LATER",
    });
  }
  return (json.data ?? [])
    .filter((b) => b.value !== "0")
    .map((b) => ({ id: b.value, name: b.text, provider: "jieli" as const }))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
}

export async function fetchJieliDevices(buildingId: string): Promise<WasherDevice[]> {
  const resp = await fetch(JIELI_STATUS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ towerKey: buildingId }),
  });
  const json = (await resp.json()) as {
    errorCode?: unknown;
    errorMsg?: string;
    data?: { macUnionCode: string; status: string; floorName: string }[];
  };
  if (json.errorCode != null)
    throw new ThuError({
      code: "UPSTREAM_TIMEOUT",
      message: json.errorMsg ?? "捷利状态错误",
      action: "RETRY_LATER",
    });

  return (json.data ?? []).map((item) => {
    const [type, name] = item.macUnionCode.split(" ");
    const parsed = parseJieliStatus(item.status);
    return {
      name: name ?? item.macUnionCode,
      type: type ?? "设备",
      floor: item.floorName,
      status: parsed.status,
      eta_minutes: parsed.eta_minutes,
      update_time: parsed.update_time,
    };
  });
}

// ---------- 宿舍电费 ----------

import type { Fetch } from "thu-learn-lib";
import { roamWithCheckSingle } from "../auth/zhjw-roam.js";
import { ThuError } from "../errors.js";
import { TTL, withCache } from "../cache.js";

/** home 漫游的 id 表单 hash（thu-info-app 的 payload 0a993de7…/1）。 */
const HOME_FORM_REAL =
  "https://id.tsinghua.edu.cn/do/off/ui/auth/login/form/0a993de7e533cd43a594459abdcab27d/0";
const ELE_SEARCH_URL =
  "https://m.myhome.tsinghua.edu.cn/weixin/weixin_student_electricity_search.aspx";
const ELE_RECORD_URL = "https://m.myhome.tsinghua.edu.cn/weixin/ele/recharge_ele.aspx";

export interface EleBalance {
  /** 剩余电量（度）。 */
  remainder: number;
  update_time: string;
  building: string;
  room: string;
}

/** 确保家园（m.myhome）会话可用；返回是否成功。 */
export async function ensureHomeSession(params: {
  fetch: Fetch;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
}): Promise<void> {
  await roamWithCheckSingle({
    fetch: params.fetch,
    fingerPrint: params.fingerPrint,
    fingerGenPrint: params.fingerGenPrint,
    fingerGenPrint3: params.fingerGenPrint3,
    targetUrl: HOME_FORM_REAL,
    // 家园登录成功的落点是 m.myhome.tsinghua.edu.cn
    isSolved: (url) => url.includes("myhome.tsinghua.edu.cn"),
  });
}

function decodeGb(buf: Buffer): string {
  try {
    return new TextDecoder("gbk").decode(buf);
  } catch {
    return buf.toString("utf8");
  }
}

/** 查询电费余量。 */
async function fetchEleBalanceUncached(params: {
  fetch: Fetch;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
}): Promise<EleBalance> {
  await ensureHomeSession(params);
  const resp = await params.fetch(ELE_SEARCH_URL);
  const html = decodeGb(Buffer.from(await resp.arrayBuffer()));

  const remainderText = /lblele[^>]*>(?:<font[^>]*>)?([^<]+)/.exec(html)?.[1]?.trim();
  const updateTime = /lbltime[^>]*>(?:<font[^>]*>)?([^<]+)/.exec(html)?.[1]?.trim();
  const building = /lbllouhao[^>]*>(?:<font[^>]*>)?([^<]+)/.exec(html)?.[1]?.trim() ?? "";
  const room = /lblroom[^>]*>(?:<font[^>]*>)?([^<]+)/.exec(html)?.[1]?.trim() ?? "";
  if (!remainderText) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "电费页未找到余量字段（可能未绑定房间或页面改版）。",
      action: "REPORT_BUG",
    });
  }
  return {
    remainder: Number(remainderText),
    update_time: updateTime ?? "",
    building,
    room,
  };
}

/** 充值页上的持卡人信息（学号/姓名/楼号/房间）。 */
export async function fetchEleProfile(params: {
  fetch: Fetch;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
}): Promise<{ student_id: string; name: string; building: string; room: string }> {
  await ensureHomeSession(params);
  const resp = await params.fetch(ELE_RECORD_URL);
  const html = decodeGb(Buffer.from(await resp.arrayBuffer()));
  const pick = (id: string) =>
    new RegExp(`${id}[^>]*>(?:<font[^>]*>)?([^<]+)`).exec(html)?.[1]?.trim() ?? "";
  return {
    student_id: pick("lblstudent_id"),
    name: pick("lblname"),
    building: pick("lbllouhao"),
    room: pick("lblroom"),
  };
}

// ---------- 校园卡 ----------

import * as crypto from "node:crypto";

const CARD_HOST = "https://card.tsinghua.edu.cn";
/** card 的 id CAS form hash（OneTHU roam payload）。 */
const CARD_FORM_HASH = "eea30cbedcaf97c69d28b2d92f22a259";

/** 未知类型安全字符串化。 */
const asStr = (v: unknown, fallback = ""): string =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : fallback;

/** AES-ECB-PKCS7 解密（密钥在密文前 16 字节，Base64 主体在后面）。 */
export function decryptCardResponse(data: string): unknown {
  if (data.length <= 16) return null;
  const key = data.slice(0, 16);
  const body = data.slice(16);
  try {
    const decipher = crypto.createDecipheriv("aes-128-ecb", Buffer.from(key, "utf8"), null);
    const plain = Buffer.concat([decipher.update(Buffer.from(body, "base64")), decipher.final()]);
    return JSON.parse(plain.toString("utf8")) as unknown;
  } catch {
    return null;
  }
}

/** 确保校园卡会话（独立 CAS：eea30cbe hash；checkSingle 免密通道）。 */
export async function ensureCardSession(params: {
  fetch: Fetch;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
}): Promise<void> {
  const formUrl = `https://id.tsinghua.edu.cn/do/off/ui/auth/login/form/${CARD_FORM_HASH}/0?/userindex`;
  await roamWithCheckSingle({
    fetch: params.fetch,
    fingerPrint: params.fingerPrint,
    fingerGenPrint: params.fingerGenPrint,
    fingerGenPrint3: params.fingerGenPrint3,
    targetUrl: formUrl,
    isSolved: (url) => url.includes("card.tsinghua.edu.cn") && url.includes("userindex"),
  });
}

export interface CardBalance {
  name: string;
  card_id: string;
  balance_yuan: number;
  status: string;
  /** 单笔限额（元）。 */
  max_per_txn_yuan: number;
  /** 日累计限额（元）。 */
  max_daily_yuan: number;
  valid_until: string;
}

/** 查询卡余额与状态。 */
async function fetchCardBalanceUncached(params: {
  fetch: Fetch;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
}): Promise<CardBalance> {
  await ensureCardSession(params);
  // 1. getUserInfoFromToken（明文 JSON）
  const r1 = await params.fetch(`${CARD_HOST}/login/getUserInfoFromToken`, {
    headers: { "X-Requested-With": "XMLHttpRequest", Accept: "application/json" },
  });
  const t1 = await r1.text();
  const u1 = (() => {
    try {
      return JSON.parse(t1) as { resultData?: { loginuser?: string } };
    } catch {
      return {};
    }
  })();
  const idserial = u1.resultData?.loginuser;
  if (!idserial) throw cardSessionExpired();

  // 2. getCardUserinfo（AES-ECB 加密响应）
  const r2 = await params.fetch(`${CARD_HOST}/business/getCardUserinfo`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
    body: JSON.stringify({ idserial }),
  });
  const raw = await r2.text();
  const rejected = cardRejection(raw);
  if (rejected) throw rejected;
  const envelope = (() => {
    try {
      return JSON.parse(raw) as { data?: string };
    } catch {
      return null;
    }
  })();
  const json = decryptCardResponse(envelope?.data ?? raw) as {
    resultData?: {
      username?: string;
      validate?: string;
      baseAccount?: { balance?: number; accstatus?: string };
      cardInfos?: {
        cardno?: string;
        maxconsamt?: number;
        maxconstolamt?: number;
        accstatus?: string;
      }[];
    };
  } | null;
  if (!json?.resultData) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "校园卡余额响应无法解密/解析。",
      action: "REPORT_BUG",
    });
  }
  const base = json.resultData.baseAccount ?? {};
  const card = json.resultData.cardInfos?.[0] ?? {};
  const fmtYuan = (fen: unknown): number =>
    typeof fen === "number" ? Number((fen / 100).toFixed(2)) : 0;
  return {
    name: asStr(json.resultData.username),
    card_id: asStr(card.cardno, idserial),
    balance_yuan: fmtYuan(base.balance),
    status: Number(base.accstatus ?? card.accstatus) === 1 ? "正常" : "异常",
    max_per_txn_yuan: fmtYuan(card.maxconsamt),
    max_daily_yuan: fmtYuan(card.maxconstolamt),
    valid_until: asStr(json.resultData.validate),
  };
}

export interface CardTxItem {
  time: string;
  merchant: string;
  /** expense=消费 / recharge=充值 / subsidy=补助。 */
  type: "expense" | "recharge" | "subsidy";
  amount_yuan: number;
  balance_after_yuan: number | null;
}

export interface CardTxSummary {
  total_spent_yuan: number;
  total_recharge_yuan: number;
  count: number;
}

function cardSessionExpired(): ThuError {
  return new ThuError({
    code: "AUTH_EXPIRED",
    message: "校园卡会话无效（未取得登录用户）。",
    action: "ASK_USER_LOGIN",
    hint: "请运行 `thu auth login --passkey`（或 `thu auth login`）后重试。",
  });
}

/** 本地时区 YYYY-MM-DD（不能用 toISOString：那是 UTC，北京凌晨会变成前一天）。 */
export function localYmd(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 响应可能是 {data:"<密文>"} 信封，也可能直接是密文。 */
/**
 * 校园卡接口的明文失败信封：`{"success":false,"message":"CORE70235","resultData":null}`。
 * 这不是「改版」，是上游拒绝了这次请求（实测：会话刚建立时能查，随后连续返回 CORE70235，
 * 疑似频率限制或会话绑定出口 IP），报成可重试错误，别误导成 REPORT_BUG。
 */
export function cardRejection(raw: string): ThuError | null {
  let env: { success?: unknown; message?: unknown; data?: unknown };
  try {
    env = JSON.parse(raw) as typeof env;
  } catch {
    return null;
  }
  if (env.success !== false || typeof env.data === "string") return null;
  const code = typeof env.message === "string" && env.message ? env.message : "未知";
  return new ThuError({
    code: "UPSTREAM_TIMEOUT",
    message: `校园卡接口拒绝了请求（${code}）。`,
    action: "RETRY_LATER",
    retryable: true,
    hint: "稍等几分钟再试；若持续出现，运行 `thu auth login` 刷新会话。",
  });
}

export function decryptCardEnvelope(raw: string): unknown {
  let inner = raw;
  try {
    const env = JSON.parse(raw) as { data?: unknown };
    if (typeof env.data === "string") inner = env.data;
    else return env; // 明文 JSON
  } catch {
    /* 非 JSON → 当作密文 */
  }
  return decryptCardResponse(inner);
}

/**
 * 翻页拉全量流水。
 * ⚠️ 实测 pageNumber 从 0 起算（pageNumber=1 返回的是第二页：total=168、pageSize=100
 * 时只回 68 条；pageSize=5 时首行 rownum_=6）。为不依赖页码基数，从 0 开始翻，
 * 按流水号去重，凑满 total 或遇到空页即停。
 */
export async function fetchAllTradePages(
  getPage: (pageNumber: number) => Promise<{ rows: Record<string, unknown>[]; total: number }>,
  maxPages = 50,
): Promise<Record<string, unknown>[]> {
  const seen = new Map<string, Record<string, unknown>>();
  let total = Number.POSITIVE_INFINITY;
  for (let page = 0; page < maxPages && seen.size < total; page++) {
    const { rows, total: t } = await getPage(page);
    if (Number.isFinite(t) && t >= 0) total = t;
    if (rows.length === 0) {
      if (page === 0) continue; // 页码可能从 1 起算：第 0 页空，再试第 1 页
      break;
    }
    for (const r of rows) {
      const key = asStr(r.id) || asStr(r.posjourno) || asStr(r.journo) || JSON.stringify(r);
      seen.set(key, r);
    }
  }
  return [...seen.values()].sort((a, b) => asStr(b.txdate).localeCompare(asStr(a.txdate)));
}

/** 查询消费流水（CLI 端预聚合 summary，按文档规格）。 */
async function fetchCardTransactionsUncached(params: {
  fetch: Fetch;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
  days?: number | undefined;
  pageSize?: number | undefined;
}): Promise<{ items: CardTxItem[]; summary: CardTxSummary }> {
  await ensureCardSession(params);
  const r1 = await params.fetch(`${CARD_HOST}/login/getUserInfoFromToken`, {
    headers: { "X-Requested-With": "XMLHttpRequest", Accept: "application/json" },
  });
  const u1 = JSON.parse(await r1.text()) as { resultData?: { loginuser?: string } };
  const idserial: string = u1.resultData?.loginuser ?? "";
  if (!idserial) throw cardSessionExpired();

  const days = params.days ?? 7;
  const end = new Date();
  const start = new Date(end.getTime() - days * 86_400_000);

  const pageSize = params.pageSize ?? 100;
  const rows = await fetchAllTradePages(async (pageNumber) => {
    const r2 = await params.fetch(`${CARD_HOST}/business/querySelfTradeList`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: JSON.stringify({
        idserial,
        starttime: localYmd(start),
        endtime: localYmd(end),
        tradetype: "-1",
        pageSize,
        pageNumber,
      }),
    });
    const raw = await r2.text();
    const rejected = cardRejection(raw);
    if (rejected) throw rejected;
    const page = decryptCardEnvelope(raw) as {
      resultData?: { rows?: Record<string, unknown>[]; total?: unknown }; // total 上游可能是字符串
    } | null;
    if (!page?.resultData) {
      throw new ThuError({
        code: "UPSTREAM_CHANGED",
        message: "校园卡流水响应无法解密/解析。",
        action: "REPORT_BUG",
        hint: "可能会话失效或接口改版；先 thu auth login 后重试。",
      });
    }
    return { rows: page.resultData.rows ?? [], total: Number(page.resultData.total ?? 0) };
  });

  const items: CardTxItem[] = rows.map((tx) => {
    const amountFen = Math.abs(Number(tx.txamt ?? 0));
    const txname = asStr(tx.txname);
    const isRecharge =
      txname.includes("充值") || txname.includes("圈存") || txname.includes("领款");
    const isSubsidy = txname.includes("补助") || txname.includes("津贴");
    const balFen = Number(tx.balance ?? 0);
    return {
      time: asStr(tx.txdate),
      merchant: asStr(tx.mername, asStr(tx.summary)),
      type: isRecharge
        ? ("recharge" as const)
        : isSubsidy
          ? ("subsidy" as const)
          : ("expense" as const),
      amount_yuan: Number((amountFen / 100).toFixed(2)),
      balance_after_yuan: Number.isFinite(balFen) ? Number((balFen / 100).toFixed(2)) : null,
    };
  });
  return {
    items,
    summary: {
      total_spent_yuan: Number(
        items
          .filter((x) => x.type === "expense")
          .reduce((a, b) => a + b.amount_yuan, 0)
          .toFixed(2),
      ),
      total_recharge_yuan: Number(
        items
          .filter((x) => x.type !== "expense")
          .reduce((a, b) => a + b.amount_yuan, 0)
          .toFixed(2),
      ),
      count: items.length,
    },
  };
}

/** fetchEleBalance（带 life.elec 缓存）。 */
export async function fetchEleBalance(params: SessionParams): Promise<EleBalance> {
  // 家园（m.myhome）校外可直连（2026-11-25 校外实测），不再要求校园网
  return withCache("life.elec", {}, TTL.FAST, () => fetchEleBalanceUncached(params));
}

/** fetchCardBalance（带 life.card 缓存）。 */
export async function fetchCardBalance(params: SessionParams): Promise<CardBalance> {
  // card.tsinghua.edu.cn 校外可直连查余额（2026-11-25 校外实测）
  return withCache("life.card", {}, TTL.FAST, () => fetchCardBalanceUncached(params));
}

/** fetchCardTransactions（带 life.card_tx 缓存）。 */
export async function fetchCardTransactions(
  params: SessionParams & { days?: number | undefined; pageSize?: number | undefined },
): Promise<{ items: CardTxItem[]; summary: CardTxSummary }> {
  // card.tsinghua.edu.cn 校外可直连（2026-11-25 校外实测）
  return withCache("life.card_tx", { days: params.days, pageSize: params.pageSize }, TTL.FAST, () =>
    fetchCardTransactionsUncached(params),
  );
}

interface SessionParams {
  fetch: Fetch;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
}

// ---------- 电费充值明细 ----------

const ELE_PAY_RECORD_URL = "https://m.myhome.tsinghua.edu.cn/weixin/ele/netweb_ele_pay_record.aspx";
const ELE_PAY_PAGER = "netweb_ele_pay_recordCtrl1$pager1";

export interface ElePayRecord {
  /** 充值时间（页面原文）。 */
  time: string;
  /** 充值金额（元）；解析不到为 null。 */
  amount_yuan: number | null;
  /** 同步状态（页面原文，如「已同步」）。 */
  status: string;
  building: string;
}

/**
 * 解析家园移动端「电费充值明细」页（GBK，ASP.NET Repeater）。
 * 每条记录是 `Repeater1_ctlNN_{lblDateTime,lblmoney,lbltongbu,lbllouhao}` 四个 span；
 * 没有记录时页面仍会渲染一行全空的模板，需要过滤掉。
 */
export function parseElePayRecordHtml(html: string): { items: ElePayRecord[]; hasNext: boolean } {
  const field = (row: string, name: string): string => {
    const m = new RegExp(`Repeater1_ctl${row}_${name}"[^>]*>([\\s\\S]*?)</span>`).exec(html);
    return (m?.[1] ?? "")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .trim();
  };
  const rows = [
    ...new Set([...html.matchAll(/Repeater1_ctl(\d+)_lblDateTime/g)].map((m) => m[1] ?? "")),
  ];
  const items: ElePayRecord[] = [];
  for (const row of rows) {
    const time = field(row, "lblDateTime");
    const money = field(row, "lblmoney");
    const status = field(row, "lbltongbu");
    const building = field(row, "lbllouhao");
    if (!time && !money && !status && !building) continue; // 空模板行
    const n = Number.parseFloat(money.replace(/[^\d.-]/g, ""));
    items.push({ time, amount_yuan: Number.isFinite(n) ? n : null, status, building });
  }
  // AspNetPager：可点的「下一页」是 <a href="javascript:__doPostBack(...)">，不可点时带 disabled
  const next = /<a([^>]*)>\s*下一页\s*<\/a>/.exec(html);
  const hasNext =
    next !== null && !/disabled/i.test(next[1] ?? "") && (next[1] ?? "").includes("__doPostBack");
  return { items, hasNext };
}

/** 读取 ASP.NET 回发需要的隐藏字段。 */
export function aspNetHiddenFields(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of html.matchAll(/<input[^>]*type="hidden"[^>]*>/gi)) {
    const tag = m[0];
    const name = /name="([^"]+)"/.exec(tag)?.[1];
    const value = /value="([^"]*)"/.exec(tag)?.[1] ?? "";
    if (name)
      out[name] = value
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
  }
  return out;
}

/** 电费充值明细（翻页，最多 maxPages 页）。 */
async function fetchElePayRecordsUncached(
  params: SessionParams & { maxPages?: number | undefined },
): Promise<ElePayRecord[]> {
  await ensureHomeSession(params);
  let resp = await params.fetch(ELE_PAY_RECORD_URL);
  let html = decodeGb(Buffer.from(await resp.arrayBuffer()));
  if (!html.includes("netweb_ele_pay_recordCtrl1")) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "电费充值明细页结构与预期不符（可能未绑定房间或页面改版）。",
      action: "REPORT_BUG",
    });
  }
  const all: ElePayRecord[] = [];
  const maxPages = params.maxPages ?? 5;
  for (let page = 1; ; page++) {
    const { items, hasNext } = parseElePayRecordHtml(html);
    all.push(...items);
    if (!hasNext || page >= maxPages) break;
    const form = new URLSearchParams({
      ...aspNetHiddenFields(html),
      __EVENTTARGET: ELE_PAY_PAGER,
      __EVENTARGUMENT: String(page + 1),
    });
    resp = await params.fetch(ELE_PAY_RECORD_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    html = decodeGb(Buffer.from(await resp.arrayBuffer()));
  }
  return all;
}

/** fetchElePayRecords（带 life.elec_history 缓存）。 */
export async function fetchElePayRecords(
  params: SessionParams & { maxPages?: number | undefined },
): Promise<ElePayRecord[]> {
  return withCache("life.elec_history", { maxPages: params.maxPages }, TTL.FAST, () =>
    fetchElePayRecordsUncached(params),
  );
}

// ---------- 图书馆座位 ----------

/** 座位预约系统的 id 表单 hash（thu-info-app 同款）；checkSingle 后跳 http://seat.lib.tsinghua.edu.cn/?ticket=… */
const SEAT_FORM_URL =
  "https://id.tsinghua.edu.cn/do/off/ui/auth/login/form/ef84f6d6784f6b834e5214f432d6173f/0";
const SEAT_API = "https://seat.lib.tsinghua.edu.cn/api.php";

export interface LibrarySeatArea {
  library: string;
  floor: string;
  area: string;
  total: number;
  available: number;
  /** 该区域当天是否开放。 */
  open: boolean;
}

interface SeatNode {
  id: number;
  name: string;
  isValid?: number;
  /** 上游有时给字符串，按 unknown 处理再 Number()。 */
  TotalCount?: unknown;
  UnavailableSpace?: unknown;
  childArea?: SeatNode[];
}

/** 解析 api.php 的统一信封 {status, msg, data:{list}}。 */
export function parseSeatEnvelope(raw: unknown): unknown {
  const env = raw as { status?: unknown; msg?: unknown; data?: { list?: unknown } } | null;
  if (env?.status !== 1 || env.data === undefined) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: `图书馆座位接口返回异常：${typeof env?.msg === "string" ? env.msg : "无法解析"}`,
      action: "REPORT_BUG",
    });
  }
  return env.data.list;
}

/** 把「某楼层当天的区域列表」归一化。 */
export function normalizeSeatAreas(
  library: string,
  floor: string,
  areas: SeatNode[],
): LibrarySeatArea[] {
  return areas.map((a) => {
    const total = Number(a.TotalCount ?? 0);
    const unavailable = Number(a.UnavailableSpace ?? 0);
    const tidy = (x: string): string => x.replace(/\s+/g, " ").trim();
    return {
      library: tidy(library),
      floor: tidy(floor),
      area: tidy(a.name),
      total,
      available: Math.max(0, total - unavailable),
      open: a.isValid === 1,
    };
  });
}

/** 各馆各楼层各区域的剩余座位（实时，不缓存）。find 按馆名关键词过滤。 */
export async function fetchLibrarySeats(
  params: SessionParams & { find?: string | undefined; date?: Date | undefined },
): Promise<LibrarySeatArea[]> {
  // seat.lib 校外可直连（2026-11-25 校外实测）
  await roamWithCheckSingle({
    fetch: params.fetch,
    fingerPrint: params.fingerPrint,
    fingerGenPrint: params.fingerGenPrint,
    fingerGenPrint3: params.fingerGenPrint3,
    targetUrl: SEAT_FORM_URL,
    isSolved: (url) => url.includes("seat.lib.tsinghua.edu.cn"),
  });
  const get = async (p: string): Promise<unknown> =>
    parseSeatEnvelope(await (await params.fetch(SEAT_API + p)).json());
  const day = localYmd(params.date ?? new Date());

  const find = params.find;
  const libs = ((await get("/areas/1/tree/1")) as SeatNode[]).filter(
    (l) => l.isValid === 1 && (find === undefined || l.name.includes(find)),
  );
  if (find !== undefined && libs.length === 0) {
    throw new ThuError({
      code: "INVALID_ARGS",
      message: `找不到馆名含「${find}」的开放图书馆。`,
      action: "FIX_ARGS",
      hint: "不带 --find 可列出全部馆。",
    });
  }

  // 馆内各楼层并发取（串行时全量约 8 秒）；结果按馆→楼层原顺序拼回
  const perLib = await Promise.all(
    libs.map(async (lib) => {
      const floors = ((await get(`/areas/${String(lib.id)}`)) as SeatNode).childArea ?? [];
      const perFloor = await Promise.all(
        floors
          .filter((f) => f.isValid === 1)
          .map(async (fl) => {
            const areas =
              ((await get(`/areas/${String(fl.id)}/date/${day}`)) as SeatNode).childArea ?? [];
            return normalizeSeatAreas(lib.name, fl.name, areas);
          }),
      );
      return perFloor.flat();
    }),
  );
  return perLib.flat();
}
