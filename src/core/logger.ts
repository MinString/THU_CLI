/** 脱敏 stderr logger —— 铁律 2：调试信息只写 stderr，且自动过滤敏感字段。 */
interface SensitivePattern {
  re: RegExp;
  replace: string;
}

const SENSITIVE_PATTERNS: SensitivePattern[] = [
  { re: /\b(Cookie|Authorization|X-XSRF-TOKEN)\s*[:=]\s*[^\s;"']+/gi, replace: "$1=<redacted>" },
  { re: /("password"|i_pass)\s*[:=]\s*"?[^",;\s]+"?/gi, replace: "$1=<redacted>" },
  { re: /\b20\d{8}\b/g, replace: "<student-id>" }, // 学号
];

export function redact(text: string): string {
  return SENSITIVE_PATTERNS.reduce(
    (acc, { re, replace }) => acc.replace(new RegExp(re.source, re.flags), replace),
    text,
  );
}

function write(level: string, msg: string): void {
  process.stderr.write(`[thu:${level}] ${redact(msg)}\n`);
}

export const logger = {
  debug(msg: string) {
    write("debug", msg);
  },
  warn(msg: string) {
    write("warn", msg);
  },
  error(msg: string) {
    write("error", msg);
  },
};
