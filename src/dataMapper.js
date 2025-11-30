function toNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function boolFromString(value) {
  if (value === undefined || value === null) return false;
  const normalized = String(value).toLowerCase();
  return normalized === "true" || normalized === "yes" || normalized === "enabled" || normalized === "1";
}

function ipv4ToInt(address) {
  if (!address || address.includes(":")) return null;
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const bytes = parts.map((part) => {
    const value = Number(part);
    return Number.isInteger(value) && value >= 0 && value <= 255 ? value : null;
  });
  if (bytes.some((byte) => byte === null)) return null;
  return ((bytes[0] << 24) >>> 0) + ((bytes[1] << 16) >>> 0) + ((bytes[2] << 8) >>> 0) + (bytes[3] >>> 0);
}

function calculatePoolSize(ranges) {
  if (!ranges) return null;
  const segments = String(ranges).split(",");
  let total = 0;
  for (const segment of segments) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    if (!trimmed.includes("-")) {
      const value = ipv4ToInt(trimmed);
      if (value === null) return null;
      total += 1;
      continue;
    }
    const [start, end] = trimmed.split("-").map((part) => part.trim());
    const startInt = ipv4ToInt(start);
    const endInt = ipv4ToInt(end);
    if (startInt === null || endInt === null) {
      return null;
    }
    const span = endInt - startInt + 1;
    if (span <= 0) {
      return null;
    }
    total += span;
  }
  return total || null;
}

function extractSnmpField(snmpData, key) {
  if (!snmpData) return null;
  if (Array.isArray(snmpData)) {
    const item = snmpData.find((entry) => entry && entry[key]);
    return item?.[key] || null;
  }
  return snmpData[key] || null;
}

function formatInterfaceRows(interfaces, addresses) {
  const addressMap = addresses.reduce((acc, entry) => {
    const ifaceName = entry.interface;
    if (!ifaceName) return acc;
    const list = acc.get(ifaceName) || [];
    list.push(entry.address);
    acc.set(ifaceName, list);
    return acc;
  }, new Map());

  return interfaces
    .filter((iface) => !boolFromString(iface?.disabled))
    .map((iface) => {
      const name = iface?.name || iface?.[".id"] || "?";
      const vlanId = iface?.["vlan-id"] || iface?.["default-vlan-id"] || "-";
      const comment = iface?.comment || "";
      const addr = (addressMap.get(name) || []).join("<br>");
      return `| ${name} | ${addr || ""} | ${iface?.type === "vlan" ? vlanId : "-"} | ${comment} |`;
    })
    .join("\n");
}

function selectWireguardInterface(wireguardIfaces, requested) {
  if (requested) {
    return wireguardIfaces.find((iface) => iface?.name === requested || iface?.[".id"] === requested) || wireguardIfaces[0];
  }
  return wireguardIfaces[0];
}

function formatWireguard(snapshot, addresses) {
  const { wireguardIfaces, wireguardPeers, metadata } = snapshot;
  const selected = selectWireguardInterface(wireguardIfaces, metadata?.wgInterface);
  if (!selected) {
    return {
      publicKey: "n/a",
      address: "n/a",
      peers: "- none"
    };
  }
  const ifaceName = selected.name;
  const ifaceAddresses = addresses.filter((addr) => addr.interface === ifaceName).map((addr) => addr.address);
  const peers = wireguardPeers
    .filter((peer) => !ifaceName || peer.interface === ifaceName)
    .map((peer) => {
      const label = peer.comment || peer["public-key"]?.slice(0, 12) || "peer";
      const endpoint = peer["endpoint-address"] ? `${peer["endpoint-address"]}:${peer["endpoint-port"] || ""}` : "unknown";
      const allowed = peer["allowed-address"] || peer["allowed-addresses"] || "0.0.0.0/0";
      return `- ${label} (${allowed}) → ${endpoint}`;
    });

  return {
    publicKey: selected["public-key"] || "n/a",
    address: ifaceAddresses.join(", ") || "n/a",
    peers: peers.length ? peers.join("\n  ") : "- none"
  };
}

function resolveLan(metadataLan, addresses) {
  if (metadataLan) return metadataLan;
  const bridge = addresses.find((addr) => addr?.interface?.toLowerCase().includes("bridge"));
  if (bridge?.address) return bridge.address;
  return addresses[0]?.address || "n/a";
}

function buildAddressMap(addresses) {
  return addresses.reduce((acc, entry) => {
    const ifaceName = entry.interface;
    if (!ifaceName) return acc;
    const list = acc.get(ifaceName) || [];
    list.push(entry.address);
    acc.set(ifaceName, list);
    return acc;
  }, new Map());
}

function cidrToParts(address) {
  if (!address) return { ip: "", mask: "" };
  if (!address.includes("/")) {
    return { ip: address, mask: "" };
  }
  const [ip, suffix] = address.split("/");
  if (ip.includes(":")) {
    return { ip, mask: `/${suffix}` };
  }
  const prefix = Number(suffix);
  if (!Number.isFinite(prefix)) {
    return { ip, mask: suffix };
  }
  return { ip, mask: ipv4MaskFromPrefix(prefix) };
}

function ipv4MaskFromPrefix(prefix) {
  if (prefix <= 0) return "0.0.0.0";
  if (prefix >= 32) return "255.255.255.255";
  const mask = (0xffffffff << (32 - prefix)) >>> 0;
  return [24, 16, 8, 0]
    .map((shift) => (mask >>> shift) & 0xff)
    .join(".");
}

function formatVlanTable(vlanInterfaces, addresses) {
  const addressMap = buildAddressMap(addresses);
  const rows = [];

  vlanInterfaces
    .filter((iface) => !boolFromString(iface?.disabled))
    .forEach((iface) => {
      const addressesForIface = addressMap.get(iface.name) || [""];
      addressesForIface.forEach((addr, index) => {
        const vlanId = iface?.["vlan-id"] || iface?.vlan || iface?.name || "?";
        const parent = iface?.interface || "-";
        const { ip, mask } = cidrToParts(addr);
        const comment = index === 0 ? (iface?.comment || "") : "";
        rows.push(`| ${vlanId} | ${parent} | ${ip} | ${mask} | ${comment} |`);
      });
    });

  if (!rows.length) {
    rows.push("| - | - | - | - | - |");
  }

  return rows.join("\n");
}

function formatStorage(smb, disks) {
  const smbEntry = Array.isArray(smb) ? smb[0] : smb;
  const smbEnabled = boolFromString(smbEntry?.enabled) ? "enabled" : "disabled";
  if (!disks.length) {
    return { smb: smbEnabled, diskInfo: "no disks" };
  }
  const entries = disks.map((disk) => {
    const name = disk?.name || disk?.label || "disk";
    const free = toNumber(disk?.["free-space"]) || 0;
    const size = toNumber(disk?.["total-space"]) || toNumber(disk?.size) || 0;
    if (size > 0) {
      const used = size - free;
      return `${name} ${formatBytes(used)} / ${formatBytes(size)}`;
    }
    return `${name} ${formatBytes(free)} free`;
  });
  return { smb: smbEnabled, diskInfo: entries.join(", ") };
}

function formatBytes(bytes) {
  if (!bytes) return "0B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)}${units[idx]}`;
}

function formatMonitoring(resource, health) {
  const cpuLoad = resource?.["cpu-load"] ?? resource?.cpu_load ?? resource?.cpuLoad;
  const cpu = cpuLoad !== undefined ? cpuLoad.toString() : "n/a";
  const totalMemory = toNumber(resource?.["total-memory"]);
  const freeMemory = toNumber(resource?.["free-memory"]);
  const ramPercent = totalMemory && freeMemory !== null
    ? Math.round(((totalMemory - freeMemory) / totalMemory) * 100)
    : null;
  const temperature = extractTemperature(health);
  return {
    cpu: cpu?.toString() || "0",
    ram: ramPercent !== null ? ramPercent.toString() : "n/a",
    temperature: temperature || "n/a"
  };
}

function extractTemperature(health) {
  if (!health?.length) return null;
  const tempSensor = health.find((sensor) => {
    const name = (sensor?.name || sensor?.["type"])?.toLowerCase() || "";
    return name.includes("temp");
  }) || health[0];
  return tempSensor?.value || tempSensor?.["temperature"] || null;
}

function formatRoutes(routes) {
  if (!routes?.length) {
    return "| - | - | - | - |";
  }
  return routes
    .filter((route) => !boolFromString(route?.disabled))
    .slice(0, 50)
    .map((route) => {
      const dst = route?.dst || route?.destination || route?.["dst-address"] || "?";
      const gateway = route?.gateway || route?.["gateway"] || route?.["nexthop"] || "?";
      const interfaceName = route?.interface || route?.["active-interface"] || route?.["routing-table"] || "-";
      const distance = route?.distance || route?.metric || route?.["routing-table"] || "-";
      const statusParts = [];
      if (boolFromString(route?.dynamic)) statusParts.push("dyn");
      if (boolFromString(route?.active)) statusParts.push("active");
      if (boolFromString(route?.static)) statusParts.push("static");
      const status = statusParts.join(", ") || "-";
      return `| ${dst} | ${gateway} | ${interfaceName} | ${distance} (${status}) |`;
    })
    .join("\n");
}

function formatFilterTable(rules) {
  if (!rules?.length) {
    return "| - | - | - | - | - | - | - |";
  }
  return rules
    .filter((rule) => !boolFromString(rule?.disabled))
    .slice(0, 50)
    .map((rule) => {
      const chain = rule?.chain || "?";
      const action = rule?.action || "?";
      const src = rule?.["src-address"] || "-";
      const dst = rule?.["dst-address"] || "-";
      const inIf = rule?.["in-interface"] || "-";
      const outIf = rule?.["out-interface"] || "-";
      const comment = rule?.comment || "";
      return `| ${chain} | ${action} | ${src} | ${dst} | ${inIf} | ${outIf} | ${comment} |`;
    })
    .join("\n");
}

function formatNatTable(rules) {
  if (!rules?.length) {
    return "| - | - | - | - | - | - | - |";
  }
  return rules
    .filter((rule) => !boolFromString(rule?.disabled))
    .slice(0, 50)
    .map((rule) => {
      const chain = rule?.chain || "?";
      const action = rule?.action || "?";
      const src = rule?.["src-address"] || "-";
      const dst = rule?.["dst-address"] || "-";
      const outInterface = rule?.["out-interface"] || "-";
      const toAddr = rule?.["to-addresses"] || "-";
      const toPort = rule?.["to-ports"] || "";
      const translated = toPort ? `${toAddr}:${toPort}` : toAddr;
      const comment = rule?.comment || "";
      return `| ${chain} | ${action} | ${src} | ${dst} | ${outInterface} | ${translated} | ${comment} |`;
    })
    .join("\n");
}

function selectDhcpNetwork(server, networks) {
  if (!server || !networks?.length) return null;
  const byPool = server["address-pool"]
    ? networks.find((net) => net?.["address-pool"] === server["address-pool"])
    : null;
  if (byPool) return byPool;
  if (server.interface) {
    const byInterface = networks.find((net) => net?.interface === server.interface);
    if (byInterface) return byInterface;
  }
  return networks[0] || null;
}

function formatDhcpSummary(servers, networks) {
  if (!servers?.length) {
    return "disabled";
  }
  const activeServers = servers.filter((server) => !boolFromString(server?.disabled));
  if (!activeServers.length) {
    return "disabled";
  }
  return activeServers
    .map((server) => {
      const iface = server?.interface || "?";
      const network = selectDhcpNetwork(server, networks);
      const cidr = network?.address || network?.comment || server?.address || "n/a";
      return `enabled on ${iface} (${cidr})`;
    })
    .join("; ");
}

function normalizeServerList(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter(Boolean);
  return String(value)
    .split(/[,\s]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length);
}

function formatDnsSummary(dns) {
  if (!dns) {
    return "n/a";
  }
  const cacheSize = dns["cache-size"] || dns["max-cache-size"] || dns["cache-max-ttl"] || "n/a";
  const primaryServers = normalizeServerList(dns.servers);
  const dynamicServers = normalizeServerList(dns["dynamic-servers"]);
  const upstream = [...new Set([...primaryServers, ...dynamicServers])];
  const upstreamText = upstream.length ? upstream.join(" / ") : "n/a";
  return `cache-size ${cacheSize}, upstream: ${upstreamText}`;
}

function formatDhcpServersTable(servers) {
  if (!servers?.length) {
    return "| - | - | - | - | - | - |";
  }
  return servers
    .map((server) => {
      const name = server?.name || server?.[".id"] || "?";
      const iface = server?.interface || "-";
      const pool = server?.["address-pool"] || "-";
      const lease = server?.["lease-time"] || "default";
      const status = boolFromString(server?.disabled) ? "disabled" : "enabled";
      const comment = server?.comment || "";
      return `| ${name} | ${iface} | ${pool} | ${lease} | ${status} | ${comment} |`;
    })
    .join("\n");
}

function formatDhcpNetworksTable(networks) {
  if (!networks?.length) {
    return "| - | - | - | - | - |";
  }
  return networks
    .map((net) => {
      const network = net?.address || "?";
      const gateway = net?.gateway || "-";
      const dns = net?.["dns-server"] || "-";
      const domain = net?.domain || "-";
      const comment = net?.comment || "";
      return `| ${network} | ${gateway} | ${dns} | ${domain} | ${comment} |`;
    })
    .join("\n");
}

function formatDhcpPoolsTable(pools) {
  if (!pools?.length) {
    return "| - | - | - | - | - |";
  }
  return pools
    .map((pool) => {
      const name = pool?.name || pool?.[".id"] || "?";
      const ranges = pool?.ranges || pool?.value || "-";
      const nextPool = pool?.["next-pool"] || "-";
      const comment = pool?.comment || "";
      const size = calculatePoolSize(pool?.ranges || pool?.value);
      const sizeText = size !== null ? size.toString() : "?";
      return `| ${name} | ${ranges} | ${sizeText} | ${nextPool} | ${comment} |`;
    })
    .join("\n");
}

/**
 * Summarizes DHCP servers/networks/pools alongside DNS cache metadata for display.
 */
function formatDhcpDnsSection(dhcpServers, dhcpNetworks, dhcpPools, dns) {
  return {
    summary: formatDhcpSummary(dhcpServers, dhcpNetworks),
    servers: formatDhcpServersTable(dhcpServers),
    networks: formatDhcpNetworksTable(dhcpNetworks),
    pools: formatDhcpPoolsTable(dhcpPools),
    dns: formatDnsSummary(dns)
  };
}

function extractPrimaryAddress(addresses) {
  if (!addresses?.length) return null;
  const wan = addresses.find((entry) => entry?.interface?.toLowerCase() === "wan");
  const target = wan || addresses[0];
  if (!target?.address) return null;
  return target.address.split("/")[0];
}

/**
 * Builds human-friendly management endpoint strings from /ip/service data.
 * Ensures URLs omit CIDR suffixes and clarifies whether each service is enabled.
 */
function formatManagementServices(services, addresses) {
  const map = new Map();
  services?.forEach((svc) => {
    if (!svc?.name) return;
    map.set(svc.name, svc);
  });
  const mainAddress = extractPrimaryAddress(addresses);

  function describe(name, options = {}) {
    const svc = map.get(name);
    if (!svc) return `${options.label || name}: unavailable`;
    const enabled = !boolFromString(svc.disabled);
      const statusText = enabled ? "enabled" : "disabled";
    const port = svc.port || options.defaultPort;
    if (!enabled) {
      return `${options.label || name}: disabled`;
    }
    const rendered = options.buildUrl?.(port);
    if (rendered) {
        return `${options.label || name}: ${rendered} (${statusText})`;
    }
    const proto = options.protocol || "tcp";
      return `${options.label || name}: ${proto}/${port || "unknown"} (${statusText})`;
  }

  const winbox = describe("winbox", {
    label: "WinBox",
    protocol: "tcp",
    defaultPort: 8291,
    buildUrl: () => mainAddress || "tcp/8291"
  });

  const web = describe("www-ssl", {
    label: "Web UI",
    buildUrl: (port) => mainAddress ? `https://${mainAddress}${port && port !== "443" ? `:${port}` : ""}` : `tcp/${port || 443}`
  });

  const api = describe("api", {
    label: "API",
    protocol: "tcp",
    defaultPort: 8728
  });

  const restService = map.get("rest") ? "rest" : map.get("www-ssl") ? "www-ssl" : null;
  const rest = restService
    ? describe(restService, {
        label: "REST API",
        buildUrl: (port) => mainAddress ? `https://${mainAddress}${port && port !== "443" ? `:${port}` : ""}/rest/` : `tcp/${port || 443}`
      })
    : "REST API: unavailable";

  const ssh = describe("ssh", {
    label: "SSH",
    protocol: "tcp",
    defaultPort: 22
  });

  return { winbox, web, api, rest, ssh };
}

/**
 * Converts a raw snapshot (REST payloads plus CLI metadata) into the
 * Handlebars-ready structure consumed by template.md.
 */
export function mapSnapshotToTemplate(snapshot, config = {}) {
  const identityName = snapshot.identity?.name || "unknown";
  const model = snapshot.routerboard?.model || snapshot.resource?.["board-name"] || "unknown";
  const rosVersion = snapshot.resource?.version || "unknown";
  const serial = snapshot.routerboard?.["serial-number"] || "unknown";
  const uptime = snapshot.resource?.uptime || "n/a";
  const snmpLocation = extractSnmpField(snapshot.snmp, "location");
  const snmpContact = extractSnmpField(snapshot.snmp, "contact");
  const interfaces = formatInterfaceRows(snapshot.interfaces || [], snapshot.addresses || []);
  const wireguard = formatWireguard(snapshot, snapshot.addresses || []);
  const lan = resolveLan(snapshot.metadata?.lanHint || config.lanCidr, snapshot.addresses || []);
  const vlansTable = formatVlanTable(snapshot.vlanInterfaces || [], snapshot.addresses || []);
  const storage = formatStorage(snapshot.smb || {}, snapshot.disks || []);
  const monitoring = formatMonitoring(snapshot.resource || {}, snapshot.health || []);
  const routes = formatRoutes(snapshot.routes || []);
  const management = formatManagementServices(snapshot.services || [], snapshot.addresses || []);
  const firewall = {
    filter: formatFilterTable(snapshot.firewallFilter || []),
    nat: formatNatTable(snapshot.firewallNat || [])
  };
  const dhcp_dns = formatDhcpDnsSection(
    snapshot.dhcpServers || [],
    snapshot.dhcpNetworks || [],
    snapshot.dhcpPools || [],
    snapshot.dns || {}
  );
  const effectiveLocation = snmpLocation || snapshot.metadata?.location || config.location || "n/a";
  const effectiveContact = snmpContact || snapshot.metadata?.contact || config.contact || "n/a";

  return {
    identity: identityName,
    model,
    location: effectiveLocation,
    contact: effectiveContact,
    purpose: snapshot.metadata?.purpose || config.purpose || "n/a",
    ros_version: rosVersion,
    serial,
    uptime,
    interfaces: interfaces || "",
    wg_public_key: wireguard.publicKey,
    wg_ip: wireguard.address,
    wg_peers: wireguard.peers,
    lan,
    vlans: vlansTable,
    smb_enabled: storage.smb,
    disk_info: storage.diskInfo,
    cpu: monitoring.cpu,
    ram: monitoring.ram,
    temp: monitoring.temperature,
    backup_export: snapshot.backupExport?.trim() || "(empty)",
    routes,
    management,
    firewall,
    dhcp_dns
  };
}
