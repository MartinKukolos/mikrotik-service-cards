import dotenv from "dotenv";
import { resolve, dirname, isAbsolute } from "path";
import { fileURLToPath } from "url";

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const bundledTemplatePath = resolve(packageRoot, "template.md");

/**
 * Coerces CLI/env values to booleans while honoring defaults.
 * Accepts truthy strings such as "true", "yes", "1".
 */
function toBoolean(value, defaultValue = false) {
  if (value === undefined || value === null || value === "") {
    return defaultValue;
  }
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  const normalized = String(value).trim().toLowerCase();
  if (["true", "1", "yes", "y"].includes(normalized)) return true;
  if (["false", "0", "no", "n"].includes(normalized)) return false;
  return defaultValue;
}

function resolvePathMaybe(value, fallback) {
  const chosen = value ?? fallback ?? null;
  if (!chosen) return null;
  return isAbsolute(chosen) ? chosen : resolve(process.cwd(), chosen);
}

/**
 * Builds the runtime configuration from CLI args and environment variables.
 * Throws when mandatory router connection details are missing.
 */
export function loadConfig(cliOptions) {
  dotenv.config();

  const templateCandidate = cliOptions.template || process.env.TEMPLATE_PATH;
  const outputCandidate = cliOptions.output || process.env.OUTPUT_PATH || "docs/router.md";
  const yamlCandidate = cliOptions.yamlOutput || process.env.YAML_PATH;

  const config = {
    routerUrl: cliOptions.routerUrl || process.env.MIKROTIK_URL,
    username: cliOptions.username || process.env.MIKROTIK_USER,
    password: cliOptions.password || process.env.MIKROTIK_PASSWORD,
    templatePath: resolvePathMaybe(templateCandidate, bundledTemplatePath),
    outputPath: resolvePathMaybe(outputCandidate, resolve(process.cwd(), "docs/router.md")),
    yamlOutputPath: resolvePathMaybe(yamlCandidate, null),
    timeoutMs: Number(cliOptions.timeout || process.env.REQUEST_TIMEOUT_MS || 8000),
    location: cliOptions.location || process.env.LOCATION,
    purpose: cliOptions.purpose || process.env.PURPOSE,
    contact: cliOptions.contact || process.env.CONTACT,
    lanCidr: cliOptions.lan || process.env.LAN_CIDR,
    wgInterface: cliOptions.wgInterface || process.env.WG_INTERFACE,
    includeConfig: toBoolean(
      cliOptions.includeConfig,
      toBoolean(process.env.INCLUDE_CONFIG_EXPORT, false)
    ),
    insecure: toBoolean(cliOptions.insecure, toBoolean(process.env.MIKROTIK_INSECURE, false))
  };

  if (!config.routerUrl) {
    throw new Error("Router URL is required (pass --router-url or set MIKROTIK_URL).");
  }
  if (!config.username || !config.password) {
    throw new Error("Router credentials are required (provide --username/--password or env vars).");
  }

  return config;
}
