import { ThuError } from "../errors.js";
import iconv from "iconv-lite";
import type { Fetch } from "thu-learn-lib";

/**
 * 教务课表（zhjw portal3rd）——通过真实 info 域漫游 + checkSingle 免密链获取。
 *
 * ⭐ 完整链路（2026-11-21 实测打通，全部免密，靠 TSINGHUAUSERID 持久 cookie）：
 *  1. 访问受保护页（info roamingToApp）→ 落到 id 的 checkSingle 表单
 *     （信任设备时才出现；i_user 表单 = 需要重新密码登录）
 *  2. POST id checkSingle（fingerPrint）→ 成功页含
 *     `info.tsinghua.edu.cn/f/j_spring_security_thauth_roaming_entry?...&ticket=…` 跳转
 *  3. follow ticket → info 门户登录 → 重试 roamingToApp → 落到 zhjw portal3rd（会话建立）
 *  4. 解析 portal3rd 页面 JS 里的排课数据（setInitValue 组装，教师/性质/周次/教室）
 *
 * 注意：jxmh_out.do JSON 接口对网页会话报超时（需要 App 会话入口），页面 HTML 是稳定数据源。
 */

export const ID_CHECK_SINGLE = "https://id.tsinghua.edu.cn/do/off/ui/auth/login/checkSingle";
export const INFO_ROAMING_APP =
  "https://info.tsinghua.edu.cn/f/info/portal_fg/teacher/roamingToApp?yyfwid=287C0C6D90ABB364CD5FDF1495199962&machine=p";
export const INFO_ROAMING_ENTRY_HOST = "https://info.tsinghua.edu.cn";

/** zhjw 成绩单页（本科，中文成绩）。 */
export const ZHJW_REPORT_URL =
  "https://zhjw.cic.tsinghua.edu.cn/cj.cjCjbAll.do?m=bks_cjdcx&cjdlx=zw&flag=di1";

export interface PortalCourseCell {
  /** 第几节（1-based）。 */
  period: number;
  /** 星期几（1=周一 … 7=周日）。 */
  weekday: number;
  /** 该格子的所有排课记录。 */
  entries: {
    course_name: string;
    teacher: string;
    nature: string;
    weeks: string;
    location: string;
  }[];
}

/**
 * 从 portal3rd 页面的内联 JS 提取排课数据。
 *
 * 页面结构（实测）：JS 按 (节, 星期) 动态填充：
 *   document.getElementById('a6_2').innerHTML += strHTML;
 * 每个「记录块」里：
 *   strHTML1 += "；教师" / "；性质" / "；周次" / "；教室"（固定 4 个，一条记录）
 *   strHTML += "<span ...>课程名</span>"
 * 一个格子可有多条记录（多门课同格）。
 */
export function extractPortalCells(html: string): PortalCourseCell[] {
  const cells: PortalCourseCell[] = [];
  // 以 getElementById('aX_Y') 为锚点切分：每条记录块从上一个锚点结束到本锚点
  const anchors = [...html.matchAll(/document\.getElementById\('a(\d+)_(\d+)'\)/g)];
  for (const anchor of anchors) {
    const period = Number.parseInt(anchor[1] ?? "", 10);
    const weekday = Number.parseInt(anchor[2] ?? "", 10);
    if (!Number.isFinite(period) || !Number.isFinite(weekday)) continue;
    const idx = anchor.index;
    // 记录块 = 从上一个锚点之后到本锚点（首个锚点则从头）
    const prevEnd = findPrevBlockEnd(html, idx);
    const chunk = html.slice(prevEnd, idx);

    // 同一格子内可能有多条记录：按 strHTML1 = ""; 重置分隔
    const entries: PortalCourseCell["entries"] = [];
    const blocks = chunk.split(/strHTML1\s*=\s*""/);
    for (const block of blocks) {
      const fields = [...block.matchAll(/\+=\s*"；([^"]*)"/g)].map((m) => (m[1] ?? "").trim());
      if (fields.length !== 4) continue;
      const [teacher, nature, weeks, location] = fields as [string, string, string, string];
      if (!teacher) continue;
      // 课程名在 span 文本里：strHTML += "<span ...>课程名";
      // 页面是 JS 源码，名字结尾是 `";`（引号+分号），可能含转义
      const raw = /<span[^>]*>([\s\S]*?)";/.exec(block)?.[1] ?? "";
      const name = raw
        .replace(/</g, "")
        .replace(/\s*strHTML\s*\+=\s*$/, "")
        .replace(/"/g, "")
        .trim();
      entries.push({ course_name: name, teacher, nature, weeks, location });
    }
    if (entries.length === 0) continue;
    const existing = cells.find((c) => c.period === period && c.weekday === weekday);
    if (existing) existing.entries.push(...entries);
    else cells.push({ period, weekday, entries });
  }
  return cells;
}

/** 找 idx 之前最近的锚点结束位置（避免把相邻格子的字段串进来）。 */
function findPrevBlockEnd(html: string, idx: number): number {
  const re = /document\.getElementById\('a\d+_\d+'\)\.innerHTML \+= strHTML\+"<br>";/g;
  let last = 0;
  for (const m of html.matchAll(re)) {
    const end = m.index + m[0].length;
    if (end < idx) last = end;
    else break;
  }
  return last;
}

/** 从完整页面提取（剥掉 JS 拼接语法后的友好文本）。 */
export function extractCourseNames(html: string): string[] {
  const names = new Set<string>();
  // 页面里 strHTML += "课程名" 形式
  for (const m of html.matchAll(/\+=\s*"([^"；"]{2,40})";/g)) {
    const name = (m[1] ?? "").trim();
    if (name && !name.includes("strHTML") && !name.startsWith("(") && !name.includes(";")) {
      names.add(name);
    }
  }
  return [...names];
}

/**
 * 免密漫游重试器：请求受保护页，若返回 checkSingle 表单则自动 POST + follow ticket。
 * 返回最终 URL（不再需要认证的落点）。
 */
export async function roamWithCheckSingle(params: {
  fetch: Fetch;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
  targetUrl: string;
  isSolved: (url: string, html: string) => boolean;
  maxRounds?: number | undefined;
}): Promise<{ url: string; html: string }> {
  const { fetch } = params;
  const maxRounds = params.maxRounds ?? 4;

  const url = params.targetUrl;
  for (let round = 0; round < maxRounds; round++) {
    const resp = await fetch(url, { redirect: "follow" });
    const html = await resp.text();

    if (params.isSolved(resp.url, html)) {
      return { url: resp.url, html };
    }

    if (html.includes("checkSingle")) {
      // 信任设备免密：POST checkSingle → follow ticket
      const form = new FormData();
      form.append("i_rememberme", "on");
      form.append("fingerPrint", params.fingerPrint);
      form.append("fingerGenPrint", params.fingerGenPrint ?? "");
      form.append("fingerGenPrint3", params.fingerGenPrint3 ?? "");
      const checkResp = await fetch(ID_CHECK_SINGLE, {
        method: "POST",
        body: form,
        redirect: "follow",
      });
      const checkHtml = await checkResp.text();
      // jump 形态（实测）：
      //   info:  https://info.tsinghua.edu.cn/f/j_spring_security_thauth_roaming_entry?...&ticket=…
      //   card:  https://card.tsinghua.edu.cn/userindex?ticket=…
      //   home:  https://m.myhome.tsinghua.edu.cn/weixin//?ticket=…
      //   oauth: https://oauth.tsinghua.edu.cn/thu-oauth/callback?sig=…&ticket=…
      const jump =
        /https:\/\/info\.tsinghua\.edu\.cn\/f\/j_spring_security_thauth_roaming_entry\?[^'"\s]+/.exec(
          checkHtml,
        )?.[0] ??
        /https:\/\/(?:card|m\.myhome)\.tsinghua\.edu\.cn\/[^'"\s]*ticket=[^'"\s]+/.exec(
          checkHtml,
        )?.[0] ??
        /['"]https:\/\/oauth[^'"]+ticket=[^'"]+['"]/.exec(checkHtml)?.[0]?.slice(1, -1);
      if (!jump) {
        throw new ThuError({
          code: "AUTH_REQUIRED",
          message: "统一身份认证免密通道未返回跳转（可能需重新登录）。",
          action: "ASK_USER_LOGIN",
          hint: "请运行 `thu auth login` 重新登录（信任设备后可全程免密）。",
        });
      }
      const followResp = await fetch(jump, { redirect: "follow" });
      // ⭐ ticket follow 本身可能就是目标页（如 card /userindex?ticket=…），
      // 此时已完成认证——检查 follow 后的 URL 而不是只等下一轮循环。
      if (
        params.isSolved(
          followResp.url,
          await followResp
            .clone()
            .text()
            .catch(() => ""),
        )
      ) {
        return { url: followResp.url, html: await followResp.text() };
      }
      continue; // 重试目标
    }

    if (html.includes("i_user")) {
      throw new ThuError({
        code: "AUTH_REQUIRED",
        message: "统一身份认证会话已过期（约 2 小时寿命），需要重新登录。",
        action: "ASK_USER_LOGIN",
        hint: "请运行 `thu auth login`（输一次密码后所有链路免密约 2 小时）。",
      });
    }
  }

  throw new ThuError({
    code: "UPSTREAM_TIMEOUT",
    message: `漫游重试 ${String(maxRounds)} 轮仍未到达目标。`,
    action: "RETRY_LATER",
    hint: "稍后重试；若持续失败请报告。",
  });
}

/**
 * 抓课表：info 漫游 → zhjw portal3rd 页面 → 解析格子。
 *
 * ⚠️ zhjw 页面是 GBK 编码，UTF-8 解码会把中文变乱码（结构仍可解析但字段全坏）。
 * 所以漫游成功后要**再请求一次页面并按 GBK 解码**。
 */
export async function fetchPortalSchedule(params: {
  fetch: Fetch;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
}): Promise<PortalCourseCell[]> {
  const roam = await roamWithCheckSingle({
    fetch: params.fetch,
    fingerPrint: params.fingerPrint,
    fingerGenPrint: params.fingerGenPrint,
    fingerGenPrint3: params.fingerGenPrint3,
    targetUrl: INFO_ROAMING_APP,
    isSolved: (url) => url.includes("zhjw.cic.tsinghua.edu.cn") && url.includes("portal3rd"),
  });
  // 清掉 jsessionid 后缀，重新拉页面（GBK 解码）
  const cleanUrl = roam.url.replace(/;jsessionid=[^?]+/, "");
  const pageResp = await params.fetch(cleanUrl);
  const buf = Buffer.from(await pageResp.arrayBuffer());
  const html = decodeGb(buf);
  return extractPortalCells(html);
}

/**
 * 抓成绩单：与课表同一漫游链，落到 cj.cjCjbAll.do。
 * 解析 [cellspacing=1] 表格行（thu-info-app 的口径）：
 *   td[3]=课程名 td[5]=学分 td[7]=成绩 td[9]=绩点 td[11]=学期
 */
export async function fetchPortalGrades(params: {
  fetch: Fetch;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
}): Promise<PortalGradeItem[]> {
  // ⭐ 先走课表漫游（建立/刷新 zhjw 会话）。
  // 直接访问成绩页会 302 到教务旧 timeout.jsp 残留，不触发 checkSingle。
  await roamWithCheckSingle({
    fetch: params.fetch,
    fingerPrint: params.fingerPrint,
    fingerGenPrint: params.fingerGenPrint,
    fingerGenPrint3: params.fingerGenPrint3,
    targetUrl: INFO_ROAMING_APP,
    isSolved: (url) => url.includes("zhjw.cic.tsinghua.edu.cn") && url.includes("portal3rd"),
  });

  // 成绩页（带重试：偶发 timeout 重定向时重跑漫游）
  for (let attempt = 0; attempt < 3; attempt++) {
    const resp = await params.fetch(ZHJW_REPORT_URL, { redirect: "follow" });
    const html = decodeGb(Buffer.from(await resp.arrayBuffer()));
    if (html.includes("cellspacing") && !html.includes("登陆超时")) {
      return parseReportHtml(html);
    }
    // 会话又超时：重跑漫游链
    await roamWithCheckSingle({
      fetch: params.fetch,
      fingerPrint: params.fingerPrint,
      fingerGenPrint: params.fingerGenPrint,
      fingerGenPrint3: params.fingerGenPrint3,
      targetUrl: INFO_ROAMING_APP,
      isSolved: (url) => url.includes("zhjw.cic.tsinghua.edu.cn") && url.includes("portal3rd"),
    });
  }
  throw new ThuError({
    code: "UPSTREAM_TIMEOUT",
    message: "成绩页多次尝试后仍超时。",
    action: "RETRY_LATER",
    hint: "稍后重试；若持续失败请报告。",
  });
}

export interface PortalGradeItem {
  course_name: string;
  credit: number;
  grade: string;
  point: number;
  semester: string;
}

/** 解析成绩单 HTML 表格。 */
export function parseReportHtml(html: string): PortalGradeItem[] {
  const rows: PortalGradeItem[] = [];
  // [cellspacing=1] 表格（thu-info-app 同款选择器）；无 cheerio 时手写行解析
  const table = /<table[^>]*cellspacing\s*=\s*"?1"?[\s\S]*?<\/table>/i.exec(html)?.[0];
  if (!table) return rows;
  const trs = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];

  // 用表头定位列索引（真实表格列序可能变化，靠表头名比硬编码索引稳）
  const headerCells = [...(trs[0]?.[1] ?? "").matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(
    (m) => (m[1] ?? "").replace(/<[^>]+>/g, "").trim(),
  );
  const col = (name: string): number => headerCells.findIndex((h) => h.includes(name));
  const idx = {
    name: col("课程名"),
    credit: col("学分"),
    grade: col("等级") >= 0 ? col("等级") : col("成绩"),
    point: col("绩点"),
    semester: col("学期"),
  };
  if (idx.name === -1 || idx.grade === -1) return rows;

  for (const tr of trs.slice(1)) {
    if (/th[\s>]/i.test(tr[1] ?? "")) continue;
    const tds = [...(tr[1] ?? "").matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
      (m[1] ?? "")
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ")
        .trim(),
    );
    const name = tds[idx.name] ?? "";
    const grade = tds[idx.grade] ?? "";
    if (!name || !grade) continue;
    const point = Number(tds[idx.point]);
    rows.push({
      course_name: name,
      credit: Number(tds[idx.credit]) || 0,
      grade,
      point: Number.isFinite(point) ? point : 0,
      semester: tds[idx.semester] ?? "",
    });
  }
  return rows;
}

/** GPA 统计（新绩点口径，按学期分组）。 */
export function summarizeGrades(items: PortalGradeItem[]): {
  total: number;
  by_semester: {
    semester: string;
    courses: number;
    credits: number;
    gpa: number;
    average: number;
  }[];
  overall_gpa: number;
  overall_credits: number;
} {
  const map = new Map<string, PortalGradeItem[]>();
  for (const it of items) {
    map.set(it.semester, [...(map.get(it.semester) ?? []), it]);
  }
  const calc = (list: PortalGradeItem[]) => {
    const credits = list.reduce((a, b) => a + b.credit, 0);
    const weighted = list.reduce((a, b) => a + b.point * b.credit, 0);
    const sum = list.reduce((a, b) => a + b.point, 0);
    return {
      courses: list.length,
      credits,
      gpa: credits > 0 ? Number((weighted / credits).toFixed(2)) : 0,
      average: list.length > 0 ? Number((sum / list.length).toFixed(2)) : 0,
    };
  };
  const by_semester = [...map.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([semester, list]) => ({ semester, ...calc(list) }));
  const overall = calc(items);
  return {
    total: items.length,
    by_semester,
    overall_gpa: overall.gpa,
    overall_credits: overall.credits,
  };
}

// ---------- 空教室 ----------

export interface ClassroomState {
  classroom: string;
  /** 周一=1 … 周日=7。 */
  weekday: number;
  /** 第几节（按学校 5 节制序号）。 */
  period: number;
  /** true=空闲（无课），false=有课。 */
  free: boolean;
}

/** GBK percent 编码（thu-info-app 的 arbitraryEncode 等价）。 */
export function encodeGb2312(text: string): string {
  return [...iconv.encode(text, "gb2312")].map((b) => "%" + b.toString(16).toUpperCase()).join("");
}

/**
 * 查空教室：pk.classroomctrl.do（与课表同漫游链）。
 * 返回该楼本周每天每节的占用状态。
 */
export async function fetchClassroomState(params: {
  fetch: Fetch;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
  building: string;
  week: number;
}): Promise<ClassroomState[]> {
  const roam = await roamWithCheckSingle({
    fetch: params.fetch,
    fingerPrint: params.fingerPrint,
    fingerGenPrint: params.fingerGenPrint,
    fingerGenPrint3: params.fingerGenPrint3,
    targetUrl:
      "https://info.tsinghua.edu.cn/f/info/portal_fg/teacher/roamingToApp?yyfwid=287C0C6D90ABB364CD5FDF1495199962&machine=p",
    isSolved: (url) => url.includes("zhjw.cic.tsinghua.edu.cn") && url.includes("portal3rd"),
  });
  if (roam.url.length === 0) throw new Error("unreachable");
  const url =
    `https://zhjw.cic.tsinghua.edu.cn/pk.classroomctrl.do?m=qyClassroomState` +
    `&classroom=${encodeGb2312(params.building)}&weeknumber=${params.week}`;
  const resp = await params.fetch(url);
  const html = decodeGb(Buffer.from(await resp.arrayBuffer()));
  return parseClassroomHtml(html);
}

/**
 * 解析空教室页：每个 <td title="教室名 周X第N节,有课"> 有课；<td title="空闲"> 空闲。
 * 教室名从行内第一个含「楼名+房间号」的 td 文本取。
 */
export function parseClassroomHtml(html: string): ClassroomState[] {
  const out: ClassroomState[] = [];
  const trs = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  const WD = ["一", "二", "三", "四", "五", "六", "日"];
  for (const tr of trs) {
    const tds = [...(tr[1] ?? "").matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/gi)];
    if (tds.length < 10) continue;
    // 第一个 td 是教室名（含房间号），形如 "6A001 : 40(人)"
    const first = tds[0];
    const nameText = (first?.[2] ?? "").replace(/<[^>]+>/g, "").trim();
    const nameMatch = /([A-Za-z0-9一-龥]+\d{3,4})\s*:/.exec(nameText);
    if (!nameMatch) continue;
    const classroom = nameMatch[1] ?? "";
    for (const td of tds.slice(1)) {
      const attrs = td[1] ?? "";
      const title = /title="([^"]*)"/.exec(attrs)?.[1] ?? "";
      if (title === "空闲") continue; // title 无节次信息，跳过空闲格
      const m = /周([一二三四五六日])第(\d+)节/.exec(title);
      if (!m) continue;
      const weekday = WD.indexOf(m[1] ?? "") + 1;
      out.push({ classroom, weekday, period: Number(m[2]), free: false });
    }
  }
  return out;
}

/** GBK 解码（zhjw 页面是 gb2312/gbk）。 */
function decodeGb(buf: Buffer): string {
  // TextDecoder 在 Node 24 支持 gbk（full-ICU）
  try {
    return new TextDecoder("gbk").decode(buf);
  } catch {
    return buf.toString("utf8");
  }
}
