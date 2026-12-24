import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { type ExtensionAPI, VERSION as PI_VERSION } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";

const FETCH_TIMEOUT_MS = 10000;
const CONNECTION_TIMEOUT_MS = 5000;

/** Where the version check asks for the latest published package. */
const NPM_LATEST_URL = process.env["PI_NPM_REGISTRY_URL"] ?? 'https://registry.npmjs.org/@earendil-works/pi-coding-agent/latest';

const cwd = process.cwd();
const possiblePaths = [join(cwd, "package.json"), join(cwd, "..", "package.json"), join(cwd, "..", "..", "package.json")];

function findPackageJsonPath(): string | undefined {
  for (const path of possiblePaths) {
    // eslint-disable-next-line node/no-sync -- sync fs used for package.json discovery
    if (!existsSync(path)) continue;
    try {
      const content = readFileSync(path, "utf-8");
      JSON.parse(content);
      return path;
    } catch {
      continue;
    }
  }
  return undefined;
}

function readPackageInfo(path: string): { name?: string; version?: string } {
  try {
    const content = readFileSync(path, "utf-8");
    const pkg = JSON.parse(content) as { name?: string; version?: string };
    return { name: pkg.name, version: pkg.version } as { name?: string; version?: string };
  } catch {
    return {};
  }
}

// Default values (fallback)
let PICLAW_APP_NAME = "piclaw";
let PICLAW_VERSION = "0.0.1";

// Try to read piclaw package.json from various locations
const pkgPath = findPackageJsonPath();
if (pkgPath) {
  const { name, version } = readPackageInfo(pkgPath);
  if (name) PICLAW_APP_NAME = name;
  if (version) PICLAW_VERSION = version;
}

async function checkForUpdate(): Promise<string | undefined> {
    if (process.env["PI_SKIP_VERSION_CHECK"] || process.env["PI_OFFLINE"]) return undefined;
    try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        // Also set a connection timeout for DNS resolution
        const connectionTimeoutId = setTimeout(() => controller.abort(), CONNECTION_TIMEOUT_MS);
        const response = await fetch(NPM_LATEST_URL, {
            signal: controller.signal,
        });
        clearTimeout(timeoutId);
        clearTimeout(connectionTimeoutId);
        if (!response.ok) return undefined;
        const data = await response.json();
        const latestVersion = (data as Record<string, unknown>)["version"] as string | undefined;
        if (latestVersion && latestVersion !== PI_VERSION) {
            return latestVersion;
        }
    } catch {
        // ignore errors — AbortController handles cleanup
    }
    return undefined;
}

export default function (api: ExtensionAPI): void {
	api.on("session_start", async (_event, ctx) => {
		if (ctx.hasUI) {
			const updateVersion = await checkForUpdate();

			ctx.ui.setHeader((_tui, theme) => {
				let header = `${theme.fg("dim", `${PICLAW_APP_NAME} agent build on top of pi.dev sdk.`)} \n`;
				header += `${theme.bold(theme.fg("accent", PICLAW_APP_NAME))}${theme.fg("dim", ` v${PICLAW_VERSION}`)}`;
				if (updateVersion) {
					header += `\n${theme.fg("warning", "Update Available")}`;
					header += `\n${theme.fg("dim", `New version ${updateVersion} is available.`)}`;
					header += `\n${theme.bold("Run piclaw update")}`;
				}
				return new Text(header, 1, 0);
			});
		}
	});
}