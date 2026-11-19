export type ErrorCode =
  | "INVALID_ARGS"
  | "CONFIG_MISSING"
  | "AUTH_REQUIRED"
  | "AUTH_EXPIRED"
  | "NETWORK_OFF_CAMPUS"
  | "CONFIRMATION_REQUIRED"
  | "RATE_LIMITED"
  | "UPSTREAM_TIMEOUT"
  | "UPSTREAM_CHANGED"
  | "INTERNAL_ERROR";

export type AgentAction =
  | "FIX_ARGS"
  | "ASK_USER_INPUT"
  | "ASK_USER_LOGIN"
  | "CHECK_NETWORK"
  | "ASK_USER_CONFIRM"
  | "RETRY_LATER"
  | "REPORT_BUG";

const EXIT_CODE_MAP: Record<ErrorCode, number> = {
  INVALID_ARGS: 2,
  CONFIG_MISSING: 2,
  AUTH_REQUIRED: 3,
  AUTH_EXPIRED: 3,
  NETWORK_OFF_CAMPUS: 4,
  CONFIRMATION_REQUIRED: 5,
  RATE_LIMITED: 6,
  UPSTREAM_TIMEOUT: 6,
  UPSTREAM_CHANGED: 7,
  INTERNAL_ERROR: 1,
};

const DEFAULT_ACTION: Record<ErrorCode, AgentAction> = {
  INVALID_ARGS: "FIX_ARGS",
  CONFIG_MISSING: "ASK_USER_INPUT",
  AUTH_REQUIRED: "ASK_USER_LOGIN",
  AUTH_EXPIRED: "ASK_USER_LOGIN",
  NETWORK_OFF_CAMPUS: "CHECK_NETWORK",
  CONFIRMATION_REQUIRED: "ASK_USER_CONFIRM",
  RATE_LIMITED: "RETRY_LATER",
  UPSTREAM_TIMEOUT: "RETRY_LATER",
  UPSTREAM_CHANGED: "REPORT_BUG",
  INTERNAL_ERROR: "REPORT_BUG",
};

const RETRYABLE_CODES = new Set<ErrorCode>(["RATE_LIMITED", "UPSTREAM_TIMEOUT"]);

export interface ThuErrorOptions {
  code: ErrorCode;
  message: string;
  action?: AgentAction;
  hint?: string;
  retryable?: boolean;
  cause?: unknown;
}

export class ThuError extends Error {
  readonly code: ErrorCode;
  readonly exitCode: number;
  readonly action: AgentAction;
  readonly hint: string;
  readonly retryable: boolean;

  constructor(opts: ThuErrorOptions) {
    super(opts.message, { cause: opts.cause });
    this.name = "ThuError";
    this.code = opts.code;
    this.exitCode = EXIT_CODE_MAP[opts.code];
    this.action = opts.action ?? DEFAULT_ACTION[opts.code];
    this.hint = opts.hint ?? "";
    this.retryable = opts.retryable ?? RETRYABLE_CODES.has(opts.code);
  }

  toJSON() {
    return {
      ok: false as const,
      error: {
        code: this.code,
        message: this.message,
        retryable: this.retryable,
        action: this.action,
        hint: this.hint,
      },
    };
  }
}

export function exitCodeFor(code: ErrorCode): number {
  return EXIT_CODE_MAP[code];
}
