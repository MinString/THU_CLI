import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { LoginAdapter } from "./tools/auth.js";
import { LearnTools } from "./tools/learn.js";
import { InfoTools } from "./tools/info.js";
import { NetTools } from "./tools/net.js";
import { ThuError } from "../core/errors.js";
import { collectBrief } from "../cli/commands/brief.cmd.js";

/**
 * MCP Server（stdio）：把 core 层只读服务暴露为 MCP Tools。
 * 与 CLI 共享同一套 adapter，行为完全一致（DESIGN.md 铁律 4）。
 */

function jsonResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

function errorResult(err: unknown) {
  const thuErr =
    err instanceof ThuError
      ? err.toJSON()
      : { ok: false, error: { code: "INTERNAL_ERROR", message: String(err) } };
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
      description: "获取当前学期的课程列表（课程 id、名称、教师、时间地点）。",
      inputSchema: {
        semester: z.string().optional().describe("学期 id，如 2026-2027-1；默认当前学期"),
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
        "获取本学期课表（日期、起止时间、课程名、地点、分类）。直连失败时自动尝试 WebVPN。",
      inputSchema: {},
    },
    async () => {
      try {
        return jsonResult(await info.schedule());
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
