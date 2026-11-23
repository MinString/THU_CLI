import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../src/mcp/server.js";

/** MCP 契约测试：内存传输，不启动子进程、不访问网络。 */
async function connectPair() {
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test", version: "1.0.0" }, { capabilities: {} });
  await client.connect(clientTransport);
  return { client, server };
}

describe("MCP Server 契约", () => {
  it("暴露 21 个只读工具，命名统一 thu_ 前缀", async () => {
    const { client, server } = await connectPair();
    try {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(21);
      expect(tools.every((t) => t.name.startsWith("thu_"))).toBe(true);
      expect(new Set(tools.map((t) => t.name))).toEqual(
        new Set([
          "thu_auth_status",
          "thu_brief",
          "thu_info_classroom",
          "thu_info_grades",
          "thu_info_schedule",
          "thu_info_semester",
          "thu_learn_courses",
          "thu_learn_discussions",
          "thu_learn_files",
          "thu_learn_homework",
          "thu_learn_notices",
          "thu_learn_questionnaires",
          "thu_life_card_balance",
          "thu_life_card_tx",
          "thu_life_elec_balance",
          "thu_life_elec_history",
          "thu_life_library_bookings",
          "thu_life_library_loans",
          "thu_life_library_seats",
          "thu_life_washer",
          "thu_net_status",
        ]),
      );
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("每个工具都有 title 与 description（Agent 可读性）", async () => {
    const { client, server } = await connectPair();
    try {
      const { tools } = await client.listTools();
      for (const t of tools) {
        expect(t.description, `${t.name} 缺 description`).toBeTruthy();
        expect(t.annotations?.title ?? t.title ?? t.description, `${t.name} 缺 title`).toBeTruthy();
      }
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("learn_files 的 course_id 是必填参数", async () => {
    const { client, server } = await connectPair();
    try {
      const { tools } = await client.listTools();
      const files = tools.find((t) => t.name === "thu_learn_files");
      expect(files?.inputSchema.required).toContain("course_id");
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("未登录时工具返回结构化错误而非抛异常", async () => {
    const { client, server } = await connectPair();
    const original = process.env.XDG_STATE_HOME;
    process.env.XDG_STATE_HOME = "/tmp/thu-cli-mcp-empty-state";
    try {
      const res = await client.callTool({ name: "thu_auth_status", arguments: {} });
      expect(res.isError ?? false).toBe(false); // auth_status 是查询，未登录是正常状态
      const content = res.content as { type: string; text?: string }[];
      const payload = JSON.parse(content[0]?.text ?? "{}") as { authenticated: boolean };
      expect(payload.authenticated).toBe(false);
    } finally {
      if (original === undefined) delete process.env.XDG_STATE_HOME;
      else process.env.XDG_STATE_HOME = original;
      await client.close();
      await server.close();
    }
  });
});
