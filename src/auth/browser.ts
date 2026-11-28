import { spawn } from "node:child_process";

export type BrowserOpener = (url: string) => Promise<boolean>;

/** Opens a local page in the user's browser. Output is discarded so stdio MCP traffic stays clean. */
export const openInBrowser: BrowserOpener = (url) => new Promise((resolve) => {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]]
    : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
    : ["xdg-open", [url]];
  try {
    const child = spawn(cmd, args as string[], { stdio: "ignore", detached: true });
    child.on("error", () => resolve(false));
    child.on("spawn", () => { child.unref(); resolve(true); });
  } catch {
    resolve(false);
  }
});

export const noBrowser: BrowserOpener = async () => false;
