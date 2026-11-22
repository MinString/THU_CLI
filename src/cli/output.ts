import { ThuError } from "../core/errors.js";
import { lastCacheHit } from "../core/cache.js";
import { classifyNetworkError, isNetworkError } from "../core/network.js";

export interface OutputOptions {
  json?: boolean | undefined;
  fields?: string | undefined;
  limit?: number | undefined;
  command: string;
  cached?: boolean | undefined;
}

export function shouldOutputJson(explicitJson?: boolean): boolean {
  return Boolean(explicitJson) || !process.stdout.isTTY;
}

function pickFields(data: unknown, fieldsCsv?: string, limit?: number): unknown {
  const fields = fieldsCsv
    ? fieldsCsv
        .split(",")
        .map((f) => f.trim())
        .filter(Boolean)
    : null;

  const projectItem = (item: unknown) => {
    if (!fields || !item || typeof item !== "object" || Array.isArray(item)) {
      return item;
    }
    const out: Record<string, unknown> = {};
    for (const key of fields) {
      if (key in (item as Record<string, unknown>)) {
        out[key] = (item as Record<string, unknown>)[key];
      }
    }
    return out;
  };

  if (Array.isArray(data)) {
    const sliced = typeof limit === "number" ? data.slice(0, limit) : data;
    return sliced.map(projectItem);
  }
  return projectItem(data);
}

export function emitSuccess<T>(
  data: T,
  opts: OutputOptions,
  humanFormatter?: (data: T) => string,
): void {
  const projected = pickFields(data, opts.fields, opts.limit);

  if (shouldOutputJson(opts.json)) {
    const envelope = {
      ok: true as const,
      data: projected,
      meta: {
        command: opts.command,
        fetched_at: new Date().toISOString(),
        cached: opts.cached ?? lastCacheHit(),
        ...(Array.isArray(projected) ? { count: projected.length } : {}),
      },
    };
    process.stdout.write(`${JSON.stringify(envelope)}\n`);
    return;
  }

  if (humanFormatter) {
    process.stdout.write(`${humanFormatter(data)}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(projected, null, 2)}\n`);
  }
}

/** emitError 转入异步收尾时抛出的哨兵，入口处吞掉即可（结果已由收尾逻辑输出）。 */
export class PendingExit extends Error {
  constructor() {
    super("pending-exit");
    this.name = "PendingExit";
  }
}

function finishError(thuErr: ThuError, explicitJson?: boolean): never {
  if (shouldOutputJson(explicitJson)) {
    process.stdout.write(`${JSON.stringify(thuErr.toJSON())}\n`);
  } else {
    process.stderr.write(`[${thuErr.code}] ${thuErr.message}\n提示: ${thuErr.hint}\n`);
  }
  process.exit(thuErr.exitCode);
}

function toThuError(err: unknown): ThuError {
  return err instanceof ThuError
    ? err
    : new ThuError({
        code: "INTERNAL_ERROR",
        message: err instanceof Error ? err.message : String(err),
        action: "REPORT_BUG",
        hint: "发生未预期内部错误，请附加 --debug 重新运行或检查上游接口变化。",
        cause: err,
      });
}

export function emitError(err: unknown, explicitJson?: boolean): never {
  if (isNetworkError(err)) {
    // 网络层错误：先探测是否在校内，再决定是 exit 4 还是 exit 6
    void classifyNetworkError(err).then(
      (classified) => finishError(classified ?? toThuError(err), explicitJson),
      () => finishError(toThuError(err), explicitJson),
    );
    throw new PendingExit();
  }
  finishError(toThuError(err), explicitJson);
}
