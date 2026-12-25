/** `npm run testar`. Node 24 renamed the option that keeps the tests in one process. */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const option = Number(process.versions.node.split(".")[0]) >= 24 ? "--test-isolation=none" : "--experimental-test-isolation=none";
const { status } = spawnSync(process.execPath, ["--test", option, "src/**/*.test.ts"], { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: "inherit" });
process.exit(status ?? 1);
