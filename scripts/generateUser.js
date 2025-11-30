#!/usr/bin/env node
import crypto from "crypto";
import yargs from "yargs";
import { hideBin } from "yargs/helpers";

/**
 * Generates a lowercase/number password of the requested length.
 */
function randomString(length) {
  const pool = "abcdefghijklmnopqrstuvwxyz0123456789";
  let result = "";
  while (result.length < length) {
    const bytes = crypto.randomBytes(length);
    for (const value of bytes) {
      if (result.length >= length) break;
      const idx = value % pool.length;
      result += pool[idx];
    }
  }
  return result;
}

/**
 * Produces the RouterOS CLI snippet that provisions the REST user.
 */
function buildSnippet(username, password, certificate, { allowExport, allowSensitive }) {
  const basePolicies = ["read", "api", "rest-api", "test", "winbox"];
  if (allowExport) {
    basePolicies.push("write");
  }
  if (allowSensitive) {
    basePolicies.push("sensitive");
  }
  const groupBlock = `/user/group/add name=rest-docs policy=${basePolicies.join(",")}`;
  const userBlock = `/user/add name="${username}" group=rest-docs password="${password}" comment="REST docs readonly" disabled=no`;
  const sslBlock = certificate
    ? `/ip/service/set [find where name="www-ssl"] certificate=${certificate} tls-version=only-1.2-1.3 disabled=no`
    : `/ip/service/set [find where name="www-ssl"] tls-version=only-1.2-1.3 disabled=no`;
  const disableHttp = `/ip/service/set [find where name="www"] disabled=yes`;

  return `# Paste into RouterOS terminal\n${groupBlock}\n${userBlock}\n${sslBlock}\n${disableHttp}`;
}

/**
 * Parses CLI flags, creates credentials, and prints both JSON+CLI output.
 */
async function main() {
  const argv = yargs(hideBin(process.argv))
    .option("username-prefix", {
      type: "string",
      describe: "Prefix for the generated RouterOS username",
      default: "docs"
    })
    .option("password-length", {
      type: "number",
      describe: "Total password length",
      default: 20
    })
    .option("certificate", {
      type: "string",
      describe: "Name of the TLS certificate already installed on RouterOS (for www-ssl)"
    })
        .option("allow-export", {
          type: "boolean",
          describe: "Include write permission in the generated policy so /export can run",
          default: false
        })
        .option("allow-sensitive", {
          type: "boolean",
          describe: "Include sensitive policy bit (needed when exporting WireGuard or other secret material)",
          default: false
        })
    .option("username", {
      type: "string",
      describe: "Explicit username (skip generation)"
    })
    .option("password", {
      type: "string",
      describe: "Explicit password (skip generation)"
    })
    .strict()
    .help()
    .parse();

  const username = argv.username || `${argv["username-prefix"]}-${randomString(6)}`;
  const password = argv.password || randomString(argv["password-length"]);

  const snippet = buildSnippet(username, password, argv.certificate, {
    allowExport: argv["allow-export"],
    allowSensitive: argv["allow-sensitive"]
  });

  console.log("Generated credentials:\n");
  console.log(JSON.stringify({ username, password }, null, 2));
  console.log("\nRouterOS CLI snippet:\n");
  console.log(snippet);
  if (argv["allow-export"]) {
    console.log("\nNote: write permission was added so /export can create temporary .rsc files.");
  } else {
    console.log("\nNeed config exports? Re-run with --allow-export to add write permission (required for /export).");
  }

  if (!argv["allow-sensitive"]) {
    console.log("Secrets (WireGuard keys, certificates) require the sensitive policy. Re-run with --allow-sensitive if needed.");
  }
}

main();
