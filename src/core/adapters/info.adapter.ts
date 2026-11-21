import { ThuError } from "../errors.js";
import type { Learn2018Helper } from "thu-learn-lib";
import { fetchScheduleViaWebVpn } from "../auth/webvpn.js";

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
  date: string;
  start: string;
  end: string;
  title: string;
  location: string;
  category: string;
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

export class InfoAdapter {
  constructor(private readonly helper: Learn2018Helper) {}

  /** 当前学期（来自网络学堂，可用）。 */
  async currentSemester(): Promise<{ id: string; name: string; start: string; end: string }> {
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
    const failures: string[] = [];

    // 路径 1：直连（校内网或已有 zhjw 会话）
    const directUrl =
      `https://zhjw.cic.tsinghua.edu.cn/jxmh_out.do?m=bks_jxrl_all` +
      `&p_start_date=${this.rangeStart()}&p_end_date=${this.rangeEnd()}&jsoncallback=m`;
    try {
      const resp = await this.helper.fetchWithSession(directUrl);
      const items = parseJxrlJsonp(await resp.text());
      if (items.length > 0) return items;
      failures.push("直连: 空数据/未登录");
    } catch (err) {
      failures.push(`直连: ${err instanceof Error ? err.message : String(err)}`);
    }

    // 路径 2：WebVPN 漫游（需先 thu webvpn login）
    try {
      const text = await fetchScheduleViaWebVpn({
        fetch: (u, i) => this.helper.fetchWithSession(u, i),
        semesterStart: this.rangeStart(),
        semesterEnd: this.rangeEnd(),
      });
      const items = parseJxrlJsonp(text);
      if (items.length > 0) return items;
      failures.push("WebVPN: 空数据");
    } catch (err) {
      failures.push(`WebVPN: ${err instanceof Error ? err.message : String(err)}`);
    }

    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: `教务课表获取失败（${failures.join("；")}）`,
      action: "REPORT_BUG",
      hint: "请先运行 `thu webvpn login`（输入一次密码建立 WebVPN+教务会话）后重试。",
    });
  }

  /** 课表查询范围（整学期）。 */
  private rangeStart(): string {
    return "20260901";
  }
  private rangeEnd(): string {
    return "20270301";
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async grades(): Promise<unknown[]> {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "成绩查询尚未接入：需教务会话（同 schedule 的阻塞点）。",
      action: "REPORT_BUG",
      hint: "计划在 Phase 3 随 WebVPN 路由一起接入。",
    });
  }

  private xsrfHeaders(): Record<string, string> {
    const jar = this.helper.getCookieJar();
    const xsrf = jar["learn.tsinghua.edu.cn"]?.["XSRF-TOKEN"];
    return xsrf ? { "X-XSRF-TOKEN": xsrf } : {};
  }
}
