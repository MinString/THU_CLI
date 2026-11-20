export type LoginMethod = "password" | "smrz" | "passkey";

export function buildLoginMenu(hasPasskey: boolean, hasSession: boolean): string {
  const lines = [
    "选择登录方式:",
    "  1) 账号密码登录",
    "  2) 实名认证登录（「国家网络身份认证」APP 扫码）",
  ];
  if (hasPasskey) {
    lines.push("  3) 无密码登录（本机 Passkey）");
  }
  if (!hasPasskey) {
    lines.push("");
    lines.push("  （提示: 密码登录成功后可用 `thu auth passkey enroll` 开通无密码登录）");
  }
  if (!hasSession) {
    lines.push("");
    lines.push("  （提示: 实名认证扫码需先在「国家网络身份认证」APP 绑定清华账号）");
  }
  lines.push("  q) 放弃");
  lines.push("请选择 [1]: ");
  return lines.join("\n");
}

/** 解析菜单输入；默认回车 = 密码登录。null = 放弃/无效。 */
export function parseLoginChoice(input: string, hasPasskey: boolean): LoginMethod | null {
  const v = input.trim().toLowerCase();
  if (v === "" || v === "1") return "password";
  if (v === "2") return "smrz";
  if (v === "3") return hasPasskey ? "passkey" : null;
  if (v === "q" || v === "quit") return null;
  return null;
}
