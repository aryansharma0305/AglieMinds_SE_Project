import { spawnSync } from "node:child_process";
const python = process.env.PYTHON_BIN || (process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python");
const result = spawnSync(python, ["-m", "unittest", "discover", "-s", "worker"], { stdio: "inherit" });
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
