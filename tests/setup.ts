/**
 * 测试全局隔离：
 * - 状态目录指向临时目录，避免测试读写用户真实的会话/缓存
 * - 默认关闭响应缓存，避免 mock 数据在用例之间串味（缓存测试自己显式打开）
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

process.env.XDG_STATE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "thu-test-state-"));
process.env.XDG_CONFIG_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "thu-test-config-"));
process.env.THU_NO_CACHE = "1";
process.env.THU_NETWORK_MODE = "campus"; // 单测不要去探测真实网络（network.test 自己清掉）
