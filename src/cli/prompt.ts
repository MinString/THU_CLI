import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

export async function promptText(question: string): Promise<string> {
  const rl = readline.createInterface({ input, output });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

export async function promptSecret(question: string): Promise<string> {
  if (!input.isTTY) {
    throw new Error("非交互式终端无法输入密码，请通过 Cookie 导入方式登录。");
  }

  output.write(question);
  return new Promise((resolve, reject) => {
    const chars: string[] = [];
    const wasRaw = input.isRaw;
    input.setRawMode(true);
    input.resume();

    const cleanup = () => {
      input.off("data", onData);
      input.setRawMode(wasRaw);
      input.pause();
    };

    const onData = (buf: Buffer) => {
      const str = buf.toString("utf-8");
      for (const ch of str) {
        if (ch === "\r" || ch === "\n") {
          cleanup();
          output.write("\n");
          resolve(chars.join(""));
          return;
        }
        if (ch === "\u0003") {
          cleanup();
          output.write("\n");
          reject(new Error("用户取消登录"));
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          chars.pop();
        } else {
          chars.push(ch);
        }
      }
    };

    input.on("data", onData);
  });
}
