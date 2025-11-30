#!/usr/bin/env node
import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import { loadConfig } from "./config.js";
import { MikrotikClient } from "./mikrotikClient.js";
import { mapSnapshotToTemplate } from "./dataMapper.js";
import { renderTemplate } from "./templateRenderer.js";
import { writeYamlSnapshot } from "./yamlWriter.js";

/**
 * CLI entry point: parses arguments, pulls data from RouterOS, and writes Markdown/YAML outputs.
 */
async function main() {
  const argv = yargs(hideBin(process.argv))
    .option("router-url", {
      type: "string",
      describe: "Base URL to the Mikrotik host (e.g. https://router)",
      demandOption: false
    })
    .option("username", {
      type: "string",
      describe: "RouterOS username"
    })
    .option("password", {
      type: "string",
      describe: "RouterOS password"
    })
    .option("output", {
      type: "string",
      describe: "Path for the generated Markdown file"
    })
    .option("yaml-output", {
      type: "string",
      describe: "Optional path for the generated YAML snapshot"
    })
    .option("template", {
      type: "string",
      describe: "Path to the template file",
      default: "template.md"
    })
    .option("location", {
      type: "string",
      describe: "Location text to inject into the template"
    })
    .option("purpose", {
      type: "string",
      describe: "Purpose text to inject into the template"
    })
    .option("contact", {
      type: "string",
      describe: "Contact information to inject when SNMP contact is absent"
    })
    .option("lan", {
      type: "string",
      describe: "LAN CIDR description to show in the LAN/VLAN section"
    })
    .option("wg-interface", {
      type: "string",
      describe: "WireGuard interface name to document"
    })
    .option("include-config", {
      type: "boolean",
      describe: "Include /export compact output inside the document",
      default: false
    })
    .option("insecure", {
      type: "boolean",
      describe: "Allow self-signed HTTPS certificates (sets rejectUnauthorized=false)",
      default: false
    })
    .option("timeout", {
      type: "number",
      describe: "REST request timeout in milliseconds",
      default: 8000
    })
    .strict()
    .help()
    .parse();

  try {
    const config = loadConfig(argv);
    const client = new MikrotikClient(config);
    const snapshot = await client.fetchSnapshot({
      includeConfig: config.includeConfig,
      wgInterface: config.wgInterface,
      lanHint: config.lanCidr,
      location: config.location,
      purpose: config.purpose,
      contact: config.contact
    });
    const templateData = mapSnapshotToTemplate(snapshot, config);
    await renderTemplate(config.templatePath, config.outputPath, templateData);
    console.log(`Generated documentation at ${config.outputPath}`);

    if (config.yamlOutputPath) {
      await writeYamlSnapshot(snapshot, templateData, config.yamlOutputPath);
      console.log(`Exported YAML snapshot at ${config.yamlOutputPath}`);
    }
  } catch (error) {
    console.error("Failed to generate documentation:", error.message);
    process.exitCode = 1;
  }
}

main();
