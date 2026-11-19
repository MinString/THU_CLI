import { afterEach, describe, expect, it, vi } from "vitest";
import { emitSuccess, shouldOutputJson } from "../../src/cli/output.js";

function captureStdout(fn: () => void): string {
  const chunks: string[] = [];
  const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
    chunks.push(String(chunk));
    return true;
  });
  try {
    fn();
  } finally {
    spy.mockRestore();
  }
  return chunks.join("");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("shouldOutputJson（Agent-First 铁律 1）", () => {
  it("显式 --json 时始终 JSON", () => {
    expect(shouldOutputJson(true)).toBe(true);
  });

  it("非 TTY 管道默认 JSON", () => {
    const desc = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
    Object.defineProperty(process.stdout, "isTTY", { value: false, configurable: true });
    try {
      expect(shouldOutputJson(false)).toBe(true);
    } finally {
      if (desc) Object.defineProperty(process.stdout, "isTTY", desc);
      else delete (process.stdout as { isTTY?: boolean }).isTTY;
    }
  });
});

describe("emitSuccess 信封契约", () => {
  it("输出 ok/data/meta 三段，meta 含 command 与 ISO 时间", () => {
    const out = captureStdout(() => {
      emitSuccess({ a: 1 }, { command: "test.ok", json: true });
    });
    const parsed = JSON.parse(out) as {
      ok: boolean;
      data: unknown;
      meta: { command: string; fetched_at: string; cached: boolean };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.data).toEqual({ a: 1 });
    expect(parsed.meta.command).toBe("test.ok");
    expect(parsed.meta.cached).toBe(false);
    expect(() => new Date(parsed.meta.fetched_at)).not.toThrow();
    expect(new Date(parsed.meta.fetched_at).toISOString()).toBe(parsed.meta.fetched_at);
  });

  it("数组数据附带 count，且 --limit 截断", () => {
    const items = [{ id: "1" }, { id: "2" }, { id: "3" }];
    const out = captureStdout(() => {
      emitSuccess(items, { command: "test.list", json: true, limit: 2 });
    });
    const parsed = JSON.parse(out) as { data: unknown[]; meta: { count: number } };
    expect(parsed.data).toHaveLength(2);
    expect(parsed.meta.count).toBe(2);
  });

  it("--fields 白名单裁剪（Agent 上下文压缩）", () => {
    const out = captureStdout(() => {
      emitSuccess(
        [
          { id: "hw1", title: "作业一", deadline: "2026-11-20", submitted: false },
          { id: "hw2", title: "作业二", deadline: "2026-11-21", submitted: true },
        ],
        { command: "learn.hw", json: true, fields: "id,deadline" },
      );
    });
    const parsed = JSON.parse(out) as { data: Record<string, unknown>[] };
    expect(parsed.data).toEqual([
      { id: "hw1", deadline: "2026-11-20" },
      { id: "hw2", deadline: "2026-11-21" },
    ]);
  });

  it("stdout 只有单行 JSON，无任何非 JSON 提示语（铁律 2）", () => {
    const out = captureStdout(() => {
      emitSuccess({ ok_case: true }, { command: "x", json: true });
    });
    expect(out.endsWith("\n")).toBe(true);
    expect(out.split("\n").filter((l) => l.length > 0)).toHaveLength(1);
    expect(() => JSON.parse(out) as unknown).not.toThrow();
  });
});
