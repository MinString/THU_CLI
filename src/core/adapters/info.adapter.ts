import { ThuError } from "../errors.js";
import { TTL, withCache } from "../cache.js";
import { isNetworkError, isOffCampus } from "../network.js";
import type { Learn2018Helper } from "thu-learn-lib";
import { loadSession } from "../auth/session-store.js";
import {
  fetchGradesHtmlViaWebVpn,
  fetchPortalScheduleHtmlViaWebVpn,
  fetchScheduleViaWebVpn,
} from "../auth/webvpn.js";
import {
  extractPortalCells,
  fetchPortalSchedule,
  fetchPortalGrades,
  parseReportHtml,
  type PortalCourseCell,
} from "../auth/zhjw-roam.js";
import { weeksInclude } from "./schedule-parse.js";

/**
 * 教务（zhjw / info 门户）adapter。
 *
 * ⚠️ 现状：learn 会话无法直接漫游到 zhjw —— 实测
 *   - `zhjw.cic.tsinghua.edu.cn/portal3rd.do?...` → 302 timeout.jsp（无教务会话）
 *   - `info.tsinghua.edu.cn/f/info/...` → 302 到 id 登录表单（需 service 换票）
 *   - `learn/.../b/wlxt/common/auth/gnt`（教务 ticket）→ 500
 * 正式的教务接入需要 CAS service 换票链或 WebVPN 路由（Phase 3），
 * 因此这里先给出契约完整的错误，而不是返回脏数据。
 *
 * 课表的可靠数据源（已验证，未来接入点）：
 *   GET https://zhjw.cic.tsinghua.edu.cn/jxmh_out.do?m=bks_jxrl_all
 *       &p_start_date=YYYYMMDD&p_end_date=YYYYMMDD&jsoncallback=m
 *   → m([{nq,kssj,jssj,nr,dd,fl,...}])
 */

export interface NormalizedScheduleItem {
  /** 具体日期 YYYY-MM-DD；portal 周模板数据为 ""（用 --date 展开后填充）。 */
  date: string;
  start: string;
  end: string;
  title: string;
  location: string;
  category: string;
  /** 星期（1=周一…7=周日），portal 数据提供。 */
  weekday?: number;
  /** 节次（1-6），portal 数据提供。 */
  period?: number;
  /** 周次描述（如「1-7周」「全周」），portal 数据提供。 */
  weeks?: string;
  teacher?: string;
  nature?: string;
}

/**
 * 清华 6 节制作息（与 zhjw portal 课表格子一致；用 bks_jxrl_all 真实时间核对过
 * 第 2/3/4/6 节：09:50 / 13:30 / 15:20 / 19:20）。
 */
export const PERIOD_TIMES: Record<number, { start: string; end: string }> = {
  1: { start: "08:00", end: "09:35" },
  2: { start: "09:50", end: "12:15" },
  3: { start: "13:30", end: "15:05" },
  4: { start: "15:20", end: "16:55" },
  5: { start: "17:05", end: "18:40" },
  6: { start: "19:20", end: "21:45" },
};

function ymd(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * 按 --date / --week 过滤课表（纯函数）。
 * - 有具体日期的条目（jxrl）：按日期 / 日期所在教学周过滤
 * - 周模板条目（portal）：按星期 + 周次描述展开到目标日期
 */
export function filterSchedule(
  items: NormalizedScheduleItem[],
  filter: { date?: Date | undefined; week?: number | undefined },
  semester: { start: string; end: string },
  weekOf: (start: string, end: string, d: Date) => number | null,
): NormalizedScheduleItem[] {
  const { date, week } = filter;
  if (!date && week === undefined) return items;
  return items.flatMap((it) => {
    if (it.date) {
      const d = new Date(`${it.date}T12:00:00`);
      if (date && it.date !== ymd(date)) return [];
      if (week !== undefined && weekOf(semester.start, semester.end, d) !== week) return [];
      return [it];
    }
    if (it.weekday === undefined) return [it];
    if (date) {
      const wd = ((date.getDay() + 6) % 7) + 1;
      const w = weekOf(semester.start, semester.end, date);
      if (w === null || it.weekday !== wd || !weeksInclude(it.weeks ?? "", w)) return [];
      return [{ ...it, date: ymd(date) }];
    }
    return week !== undefined && weeksInclude(it.weeks ?? "", week) ? [it] : [];
  });
}

/** 解析 jxmh_out.do 的 JSONP：m([{nq,kssj,jssj,nr,dd,fl},…]) */
export function parseJxrlJsonp(text: string): NormalizedScheduleItem[] {
  const trimmed = text.trim();
  const start = trimmed.indexOf("[");
  const end = trimmed.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) return [];
  let rows: Record<string, unknown>[];
  try {
    rows = JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>[];
  } catch {
    return [];
  }
  const asText = (v: unknown): string => (typeof v === "string" ? v : "");
  return rows
    .filter((r) => typeof r.nq === "string")
    .map((r) => ({
      date: asText(r.nq),
      start: asText(r.kssj),
      end: asText(r.jssj),
      title: asText(r.nr),
      location: asText(r.dd),
      category: asText(r.fl),
    }));
}

/** portal3rd 格子 → 课表条目（周模板，无具体日期；--date 时展开）。 */
function portalCellsToItems(cells: PortalCourseCell[]): NormalizedScheduleItem[] {
  return cells.flatMap((c) =>
    c.entries.map((e) => ({
      date: "",
      start: PERIOD_TIMES[c.period]?.start ?? "",
      end: PERIOD_TIMES[c.period]?.end ?? "",
      title: e.course_name,
      location: e.location,
      category: "上课",
      weekday: c.weekday,
      period: c.period,
      weeks: e.weeks,
      teacher: e.teacher,
      nature: e.nature,
    })),
  );
}

export class InfoAdapter {
  constructor(private readonly helper: Learn2018Helper) {}

  /** 当前学期（来自网络学堂，可用）。 */
  async currentSemester(): Promise<{ id: string; name: string; start: string; end: string }> {
    return withCache("info.semester", null, TTL.SLOW, () => this.currentSemesterUncached());
  }

  private async currentSemesterUncached(): Promise<{
    id: string;
    name: string;
    start: string;
    end: string;
  }> {
    const resp = await this.helper.fetchWithSession(
      "https://learn.tsinghua.edu.cn/b/kc/zhjw_v_code_xnxq/getCurrentAndNextSemester?_csrf=",
      { headers: this.xsrfHeaders() },
    );
    const text = await resp.text();
    try {
      const data = JSON.parse(text) as {
        result: { xnxq: string; xnxqmc: string; kssj: string; jssj: string };
      };
      return {
        id: data.result.xnxq,
        name: data.result.xnxqmc,
        start: data.result.kssj,
        end: data.result.jssj,
      };
    } catch (err) {
      throw new ThuError({
        code: "UPSTREAM_CHANGED",
        message: "学期信息接口返回异常。",
        action: "REPORT_BUG",
        hint: "网络学堂学期接口可能改版。",
        cause: err,
      });
    }
  }

  /**
   * 课表：先试直连教务（校内网），失败走 WebVPN 漫游（info 换票 → zhjw 会话 → jxmh_out.do）。
   * 数据源：bks_jxrl_all 返回服务端已剔除放假周的实际上课日，无需自己推周次。
   */
  async schedule(): Promise<NormalizedScheduleItem[]> {
    return withCache("info.schedule", null, TTL.SLOW, () => this.scheduleUncached());
  }

  private async fetchViaWebVpn(): Promise<string> {
    const range = await this.scheduleRange();
    const session = await loadSession();
    return fetchScheduleViaWebVpn({
      fetch: (u, i) => this.helper.fetchWithSession(u, i),
      semesterStart: range.start,
      semesterEnd: range.end,
      device: session ?? undefined,
    });
  }

  private async scheduleUncached(): Promise<NormalizedScheduleItem[]> {
    const failures: string[] = [];
    const errors: unknown[] = [];

    // 校外（network_mode=webvpn，或 auto 探测到连不上校内服务）：只走 WebVPN，
    // 不去直连 zhjw——校外直连要么被挡要么卡到 TCP 超时
    if (await isOffCampus()) {
      try {
        const items = parseJxrlJsonp(await this.fetchViaWebVpn());
        if (items.length > 0) return items;
        failures.push("WebVPN: 空数据");
      } catch (err) {
        errors.push(err);
        failures.push(`WebVPN: ${err instanceof Error ? err.message : String(err)}`);
      }
      // jxmh JSON 只认 App 会话；网页漫游建立的会话改抓 portal3rd 周模板页
      try {
        const session = await loadSession();
        const html = await fetchPortalScheduleHtmlViaWebVpn({
          fetch: (u, i) => this.helper.fetchWithSession(u, i),
          device: session ?? undefined,
        });
        const items = portalCellsToItems(extractPortalCells(html));
        if (items.length > 0) return items;
        failures.push("WebVPN portal: 空数据");
      } catch (err) {
        errors.push(err);
        failures.push(`WebVPN portal: ${err instanceof Error ? err.message : String(err)}`);
      }
      const authErr = errors.find(
        (e): e is ThuError => e instanceof ThuError && e.code.startsWith("AUTH"),
      );
      if (authErr) throw authErr;
      const netErr = errors.find(
        (e): e is ThuError => e instanceof ThuError && e.code === "NETWORK_OFF_CAMPUS",
      );
      if (netErr) throw netErr;
      throw new ThuError({
        code: "NETWORK_OFF_CAMPUS",
        message: `当前不在校园网内，WebVPN 也没取到课表（${failures.join("；")}）。`,
        action: "CHECK_NETWORK",
        hint: "连接校园网后重试；或先 `thu webvpn login` 建立 WebVPN 会话。",
      });
    }

    // 路径 1：直连（校内网或已有 zhjw 会话）
    const range = await this.scheduleRange();
    const directUrl =
      `https://zhjw.cic.tsinghua.edu.cn/jxmh_out.do?m=bks_jxrl_all` +
      `&p_start_date=${range.start}&p_end_date=${range.end}&jsoncallback=m`;
    try {
      const resp = await this.helper.fetchWithSession(directUrl);
      const items = parseJxrlJsonp(await resp.text());
      if (items.length > 0) return items;
      failures.push("直连: 空数据/未登录");
    } catch (err) {
      errors.push(err);
      failures.push(`直连: ${err instanceof Error ? err.message : String(err)}`);
    }

    // 路径 2：zhjw portal3rd 页面漫游（info 换票 + checkSingle 免密，实测最稳）
    try {
      const session = await loadSession();
      if (!session) throw new ThuError({ code: "AUTH_REQUIRED", message: "未登录" });
      const cells = await fetchPortalSchedule({
        fetch: (u, i) => this.helper.fetchWithSession(u, i),
        fingerPrint: session.fingerPrint,
        fingerGenPrint: session.fingerGenPrint,
        fingerGenPrint3: session.fingerGenPrint3,
      });
      const items = portalCellsToItems(cells);
      if (items.length > 0) return items;
      failures.push("portal: 空数据");
    } catch (err) {
      errors.push(err);
      failures.push(`portal: ${err instanceof Error ? err.message : String(err)}`);
    }

    // 路径 3：WebVPN 漫游（jxmh JSON，需 thu webvpn login）
    try {
      const text = await this.fetchViaWebVpn();
      const items = parseJxrlJsonp(text);
      if (items.length > 0) return items;
      failures.push("WebVPN: 空数据");
    } catch (err) {
      errors.push(err);
      failures.push(`WebVPN: ${err instanceof Error ? err.message : String(err)}`);
    }

    // 三条路都是网络层失败 → 不是「学校改版」，交给 emitError 按网络环境归类（exit 4 / 6）
    const first = errors[0];
    if (errors.length === 3 && errors.every((e) => isNetworkError(e)) && first instanceof Error)
      throw first;
    // 有认证类错误 → 优先报认证（exit 3），别误导成改版
    const authErr = errors.find(
      (e): e is ThuError => e instanceof ThuError && e.code.startsWith("AUTH"),
    );
    if (authErr) throw authErr;

    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: `教务课表获取失败（${failures.join("；")}）`,
      action: "REPORT_BUG",
      hint: "请先运行 `thu webvpn login` 建立 WebVPN+教务会话（信任设备免密）后重试。",
    });
  }

  /**
   * 课表查询范围（整学期，YYYYMMDD）：取网络学堂的当前学期起止；
   * 学期接口挂了就退回「今天前后各半年」，保证换学期后不会永远查旧学期。
   */
  async scheduleRange(): Promise<{ start: string; end: string }> {
    try {
      const sem = await this.currentSemester();
      const start = sem.start.replace(/\D/g, "").slice(0, 8);
      const end = sem.end.replace(/\D/g, "").slice(0, 8);
      if (/^\d{8}$/.test(start) && /^\d{8}$/.test(end)) return { start, end };
    } catch {
      /* 走兜底 */
    }
    const day = 86_400_000;
    const compact = (d: Date) => ymd(d).replace(/-/g, "");
    return {
      start: compact(new Date(Date.now() - 183 * day)),
      end: compact(new Date(Date.now() + 183 * day)),
    };
  }

  /**
   * 成绩单 + GPA：走与课表相同的 zhjw 漫游链（cj.cjCjbAll.do）。
   * --semester 由调用方过滤。
   */
  async grades(): Promise<
    { course_name: string; credit: number; grade: string; point: number; semester: string }[]
  > {
    return withCache("info.grades", null, TTL.MEDIUM, () => this.gradesUncached());
  }

  private async gradesUncached(): Promise<
    { course_name: string; credit: number; grade: string; point: number; semester: string }[]
  > {
    const session = await loadSession();
    if (!session) {
      throw new ThuError({
        code: "AUTH_REQUIRED",
        message: "未登录。",
        action: "ASK_USER_LOGIN",
        hint: "请运行 `thu auth login`。",
      });
    }
    if (await isOffCampus()) {
      try {
        return parseReportHtml(
          await fetchGradesHtmlViaWebVpn({
            fetch: (u, i) => this.helper.fetchWithSession(u, i),
            device: session,
          }),
        );
      } catch (err) {
        if (err instanceof ThuError) throw err;
        throw new ThuError({
          code: "NETWORK_OFF_CAMPUS",
          message: `当前不在校园网内，WebVPN 也没取到成绩（${err instanceof Error ? err.message : String(err)}）。`,
          action: "CHECK_NETWORK",
          hint: "连接校园网后重试；或先 `thu webvpn login` 建立 WebVPN 会话。",
          cause: err,
        });
      }
    }
    return fetchPortalGrades({
      fetch: (u, i) => this.helper.fetchWithSession(u, i),
      fingerPrint: session.fingerPrint,
      fingerGenPrint: session.fingerGenPrint,
      fingerGenPrint3: session.fingerGenPrint3,
    });
  }

  private xsrfHeaders(): Record<string, string> {
    const jar = this.helper.getCookieJar();
    const xsrf = jar["learn.tsinghua.edu.cn"]?.["XSRF-TOKEN"];
    return xsrf ? { "X-XSRF-TOKEN": xsrf } : {};
  }
}
