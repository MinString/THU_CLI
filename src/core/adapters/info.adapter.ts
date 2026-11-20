import { ThuError } from "../errors.js";
import type { Learn2018Helper } from "thu-learn-lib";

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

  // eslint-disable-next-line @typescript-eslint/require-await
  async schedule(): Promise<NormalizedScheduleItem[]> {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "教务课表尚未接入：learn 会话无法漫游到 zhjw（需 CAS service 换票或 WebVPN）。",
      action: "REPORT_BUG",
      hint: "计划在 Phase 3 接入。目前可用 `thu learn courses` 获取课程时间地点（数据等价）。",
    });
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
