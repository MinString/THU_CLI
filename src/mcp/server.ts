import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { LoginAdapter } from "./tools/auth.js";
import { LearnTools } from "./tools/learn.js";
import { InfoTools } from "./tools/info.js";
import { NetTools } from "./tools/net.js";
import { LifeTools } from "./tools/life.js";
import { ThuError } from "../core/errors.js";
import { classifyNetworkError } from "../core/network.js";
import { flushTrackedJars } from "../core/auth/helper-factory.js";
import { collectBrief } from "../cli/commands/brief.cmd.js";

/**
 * MCP Server（stdio）：把 core 层只读服务暴露为 MCP Tools。
 * 与 CLI 共享同一套 adapter，行为完全一致（DESIGN.md 铁律 4）。
 */

function jsonResult(payload: unknown) {
  flushTrackedJars(); // 常驻进程：每次调用结束就回写上游轮换的 cookie
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

async function errorResult(err: unknown) {
  flushTrackedJars();
  const classified = await classifyNetworkError(err).catch(() => null);
  const e = classified ?? err;
  const thuErr =
    e instanceof ThuError
      ? e.toJSON()
      : { ok: false, error: { code: "INTERNAL_ERROR", message: String(e) } };
  return {
    content: [{ type: "text" as const, text: JSON.stringify(thuErr, null, 2) }],
    isError: true,
  };
}

export function createServer(): McpServer {
  const server = new McpServer({
    name: "thu-cli",
    version: "0.1.0",
  });

  const learn = new LearnTools();
  const info = new InfoTools();
  const net = new NetTools();
  const auth = new LoginAdapter();
  const life = new LifeTools();

  server.registerTool(
    "thu_brief",
    {
      title: "今日简报",
      description:
        "一次拿全：今日课程、作业紧迫度（逾期/今天/3天内）、未读公告数、校园网状态、教学周。Agent 首选入口。",
      inputSchema: {},
    },
    async () => {
      try {
        return jsonResult(await collectBrief());
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_auth_status",
    {
      title: "检查清华会话状态",
      description: "检查本地会话是否存在以及网络学堂会话是否仍然有效。",
      inputSchema: {},
    },
    async () => {
      try {
        return jsonResult(await auth.status());
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_learn_courses",
    {
      title: "网络学堂课程列表",
      description:
        "获取课程列表（课程 id、名称、教师、时间地点）；默认当前学期，semester=all 取所有学期。",
      inputSchema: {
        semester: z
          .string()
          .optional()
          .describe("学期 id（如 2026-2027-1）、current（默认）或 all（所有学期）"),
      },
    },
    async ({ semester }) => {
      try {
        return jsonResult(await learn.courses({ semester }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_learn_homework",
    {
      title: "网络学堂作业列表",
      description: "获取作业列表，含截止时间与剩余天数（days_left，负数表示已过期）。",
      inputSchema: {
        course_id: z.string().optional().describe("只查某课程"),
        unsubmitted_only: z.boolean().optional().describe("只看未提交"),
        due_within_days: z.number().optional().describe("只看 N 天内截止"),
        limit: z.number().optional().describe("最多返回条数"),
      },
    },
    async ({ course_id, unsubmitted_only, due_within_days, limit }) => {
      try {
        return jsonResult(
          await learn.homework({
            courseId: course_id,
            unsubmittedOnly: unsubmitted_only,
            dueWithinDays: due_within_days,
            limit,
          }),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_learn_notices",
    {
      title: "网络学堂公告",
      description: "获取课程公告（可按未读/时间过滤），content 为 Markdown。",
      inputSchema: {
        course_id: z.string().optional().describe("只查某课程"),
        unread_only: z.boolean().optional().describe("只看未读"),
        since: z.string().optional().describe("ISO 日期，只看该日期之后"),
        limit: z.number().optional(),
      },
    },
    async ({ course_id, unread_only, since, limit }) => {
      try {
        return jsonResult(
          await learn.notices({
            courseId: course_id,
            unreadOnly: unread_only,
            since,
            limit,
          }),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_learn_files",
    {
      title: "网络学堂课件列表",
      description: "列出某课程的课件文件（含大小、分类、上传时间）。",
      inputSchema: { course_id: z.string().describe("课程 id（先查 courses）") },
    },
    async ({ course_id }) => {
      try {
        return jsonResult(await learn.files({ courseId: course_id }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_learn_discussions",
    {
      title: "网络学堂讨论区",
      description: "获取讨论区列表（按最后回复时间排序），含回复数与浏览量。",
      inputSchema: {
        course_id: z.string().optional().describe("只查某课程"),
        limit: z.number().optional(),
      },
    },
    async ({ course_id, limit }) => {
      try {
        return jsonResult(await learn.discussions({ courseId: course_id, limit }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_learn_questionnaires",
    {
      title: "网络学堂问卷",
      description: "获取问卷/调查列表，含是否已提交与截止时间（未提交的排前面）。",
      inputSchema: {
        course_id: z.string().optional().describe("只查某课程"),
        unsubmitted_only: z.boolean().optional().describe("只看未提交"),
      },
    },
    async ({ course_id, unsubmitted_only }) => {
      try {
        return jsonResult(
          await learn.questionnaires({ courseId: course_id, unsubmittedOnly: unsubmitted_only }),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_info_semester",
    {
      title: "学期信息",
      description: "当前学期与下一学期的 id、名称、起止日期。",
      inputSchema: {},
    },
    async () => {
      try {
        return jsonResult(await info.semester());
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_info_schedule",
    {
      title: "教务课表",
      description:
        "本学期课表（星期、节次、起止时间、课程名、地点、周次、教师）。可用 date（today/tomorrow/YYYY-MM-DD）或 week 过滤。",
      inputSchema: {
        date: z.string().optional().describe("today / tomorrow / YYYY-MM-DD"),
        week: z.number().int().min(1).max(30).optional().describe("教学周"),
      },
    },
    async ({ date, week }) => {
      try {
        return jsonResult(await info.schedule({ date, week }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_info_grades",
    {
      title: "成绩单与 GPA",
      description:
        "成绩单（课程/学分/等级/绩点/学期）。summary=true 返回学分加权 GPA 与分学期统计。",
      inputSchema: {
        semester: z.string().optional().describe("学期，如 2026-2027-1 / 2026-夏"),
        summary: z.boolean().optional(),
      },
    },
    async ({ semester, summary }) => {
      try {
        return jsonResult(await info.grades({ semester, summary }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_info_classroom",
    {
      title: "空教室",
      description: "某楼某天（默认今天）各教室的空闲节次；给 period 则只列该节空闲的教室。",
      inputSchema: {
        building: z.string().describe("楼名，如 六教 / 三教"),
        date: z.string().optional().describe("today / tomorrow / YYYY-MM-DD"),
        period: z.number().int().min(1).max(6).optional(),
      },
    },
    async ({ building, date, period }) => {
      try {
        return jsonResult(await info.classroom({ building, date, period }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_life_card_balance",
    {
      title: "校园卡余额",
      description: "校园卡余额（元）、卡号、状态、单笔/日限额、有效期。",
      inputSchema: {},
    },
    async () => {
      try {
        return jsonResult(await life.cardBalance());
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_life_card_tx",
    {
      title: "校园卡流水",
      description: "近 N 天消费/充值流水（最新在前）与汇总（summary 基于全部流水）。",
      inputSchema: {
        days: z.number().int().min(1).max(365).optional(),
        limit: z.number().int().min(1).max(1000).optional(),
      },
    },
    async ({ days, limit }) => {
      try {
        return jsonResult(await life.cardTx({ days, limit }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_life_elec_balance",
    {
      title: "宿舍电费",
      description: "宿舍剩余电量（度）、楼栋房间、更新时间、低电量告警（low）。",
      inputSchema: {},
    },
    async () => {
      try {
        return jsonResult(await life.elecBalance());
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_life_elec_history",
    {
      title: "电费充值明细",
      description: "宿舍电费充值记录（时间、金额、同步状态、楼号）与合计金额。",
      inputSchema: {},
    },
    async () => {
      try {
        return jsonResult(await life.elecHistory());
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_life_library_seats",
    {
      title: "图书馆剩余座位",
      description:
        "各馆各楼层各区域的剩余座位数（实时）。find 按馆名过滤，available 只看有空位的。",
      inputSchema: {
        find: z.string().optional().describe("馆名关键词，如 北馆"),
        available: z.boolean().optional(),
      },
    },
    async ({ find, available }) => {
      try {
        return jsonResult(await life.librarySeats({ find, available }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_life_library_loans",
    {
      title: "图书馆在借书籍 / 到期提醒",
      description:
        "在借书籍（按应还日期排序，含 days_left、overdue、renewable）与逾期/3 天内到期计数；history=true 看借阅历史；due_within 只看 N 天内到期的。",
      inputSchema: {
        history: z.boolean().optional(),
        due_within: z.number().int().min(0).max(365).optional(),
      },
    },
    async ({ history, due_within }) => {
      try {
        return jsonResult(await life.libraryLoans({ history, due_within }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_life_library_bookings",
    {
      title: "图书馆座位预约记录",
      description: "我的座位预约记录（预约号、空间、起止时间、状态），最新在前。",
      inputSchema: {},
    },
    async () => {
      try {
        return jsonResult(await life.seatBookings());
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_life_washer",
    {
      title: "洗衣机状态",
      description: "某栋楼洗衣机/烘干机实时状态（免登录）。find 省略时用 config washer_find。",
      inputSchema: {
        find: z.string().optional().describe("楼名关键词，如 紫荆6"),
        available: z.boolean().optional().describe("只看空闲"),
      },
    },
    async ({ find, available }) => {
      try {
        return jsonResult(await life.washer({ find, available }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "thu_net_status",
    {
      title: "校园网在线状态",
      description: "查当前校园网（srun）在线状态、IP、本次在线累计流量与计费。",
      inputSchema: {},
    },
    async () => {
      try {
        return jsonResult(await net.status());
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  return server;
}

export async function serveStdio(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // stdio 模式下保持进程存活，直到对端关闭
  process.stderr.write("[thu:mcp] MCP server 已启动（stdio）\n");
}
