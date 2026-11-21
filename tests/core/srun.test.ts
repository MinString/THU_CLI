import { describe, expect, it } from "vitest";
import { buildLoginParams, quirkBase64Encode, xEncode } from "../../src/core/auth/srun.js";

describe("quirkBase64Encode（srun 自定义 base64）", () => {
  // 用例来自 GoAuthing libauth/coding_test.go
  it.each([
    ["1", "9+=="],
    ["2", "9S=="],
    ["34", "9z+="],
    ["567", "0FZ7"],
    ["\x00", "LL=="],
  ])("%s → %s", (input, expected) => {
    expect(quirkBase64Encode(input)).toBe(expected);
  });
});

describe("xEncode（XXTEA 变体）", () => {
  const key = "aa0edd0fff7dd9f1f0ae4e981ec0114c7b0bf6f67c4895bed4f4ac634e97ecf2";
  const key0 = "0".repeat(64);

  it.each([
    ["1", key, "NmsaR0fCm5H="],
    ["agfawegwq12834eqrge", key, "DAxHygvRUjlDyJjmvChIzuavMsjy7B9L"],
    ["agfawegwq12834eqrge", key0, "TOdQ9ggF2y/mskS6Orkg+eUZIok9vqJr"],
    ["9$02%8r89)(&22{}we[f]|s", key, "kCG+xmvGAhCV717Y80Fk0o1YJ8SYvBdnUmQoqS=="],
  ])("官方用例", (input, k, expected) => {
    const enc = xEncode(input, k);
    expect(quirkBase64Encode(enc ?? "")).toBe(expected);
  });

  it("空串返回空", () => {
    expect(xEncode("", key)).toBe("");
  });
});

describe("buildLoginParams（登录参数构造）", () => {
  it("chksum 与 info 字段结构完整", () => {
    const p = buildLoginParams({
      username: "testuser",
      password: "testpass",
      token: "abc123",
      ip: "10.0.0.1",
      acId: "1",
    });
    expect(p.action).toBe("login");
    expect(p.password).toMatch(/^\{MD5\}[0-9a-f]{32}$/);
    expect(p.info).toMatch(/^\{SRBX1\}/);
    expect(p.chksum).toMatch(/^[0-9a-f]{40}$/);
    expect(p.n).toBe("200");
    expect(p.type).toBe("1");
    expect(p.double_stack).toBe("1");
  });

  it("logout 不含 password 字段", () => {
    const p = buildLoginParams({
      username: "u",
      password: "p",
      token: "t",
      ip: "10.0.0.1",
      acId: "1",
      logout: true,
    });
    expect(p.action).toBe("logout");
    expect(p.password).toBeUndefined();
  });
});
