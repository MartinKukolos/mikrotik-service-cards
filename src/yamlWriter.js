import yaml from "js-yaml";
import { mkdir, writeFile } from "fs/promises";
import { dirname } from "path";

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

function normalizeRecord(record) {
  if (!record) return null;
  if (Array.isArray(record)) {
    return record[0] || null;
  }
  return record;
}

function groupAddresses(addresses) {
  const map = new Map();
  (addresses || []).forEach((entry) => {
    const ifaceName = entry?.interface;
    if (!ifaceName) return;
    const list = map.get(ifaceName) || [];
    list.push({
      id: entry?.[".id"],
      address: entry?.address,
      network: entry?.network,
      actualInterface: entry?.["actual-interface"],
      disabled: boolFromString(entry?.disabled)
    });
    map.set(ifaceName, list);
  });
  return map;
}

function mapInterfaces(snapshot) {
  const addressMap = groupAddresses(snapshot.addresses);
  return (snapshot.interfaces || []).map((iface) => ({
    name: iface?.name || iface?.[".id"],
    type: iface?.type,
    comment: iface?.comment || undefined,
    mac: iface?.["mac-address"],
    mtu: iface?.mtu,
    disabled: boolFromString(iface?.disabled),
    addresses: addressMap.get(iface?.name) || []
  }));
}

function mapVlans(snapshot) {
  const addressMap = groupAddresses(snapshot.addresses);
  return (snapshot.vlanInterfaces || []).map((iface) => ({
    name: iface?.name,
    vlanId: iface?.["vlan-id"],
    interface: iface?.interface,
    mtu: iface?.mtu,
    comment: iface?.comment,
    disabled: boolFromString(iface?.disabled),
    addresses: addressMap.get(iface?.name) || []
  }));
}

function mapWireguard(snapshot) {
  const addressMap = groupAddresses(snapshot.addresses);
  return {
    interfaces: (snapshot.wireguardIfaces || []).map((iface) => ({
      name: iface?.name,
      publicKey: iface?.["public-key"],
      listenPort: iface?.["listen-port"],
      mtu: iface?.mtu,
      addresses: addressMap.get(iface?.name) || []
    })),
    peers: (snapshot.wireguardPeers || []).map((peer) => ({
      name: peer?.name || peer?.comment,
      interface: peer?.interface,
      publicKey: peer?.["public-key"],
      endpoint: peer?.["endpoint-address"] ? `${peer["endpoint-address"]}:${peer["endpoint-port"] || ""}` : undefined,
      allowedAddress: peer?.["allowed-address"] || peer?.["allowed-addresses"],
      presharedKeySet: Boolean(peer?.["preshared-key"])
    }))
  };
}

function mapRoutes(routes) {
  return (routes || []).map((route) => ({
    id: route?.[".id"],
    destination: route?.dst || route?.destination || route?.["dst-address"],
    gateway: route?.gateway || route?.["nexthop"],
    interface: route?.interface || route?.["active-interface"],
    table: route?.["routing-table"],
    distance: route?.distance,
    scope: route?.scope,
    targetScope: route?.["target-scope"],
    metrics: route?.metric,
    active: boolFromString(route?.active),
    dynamic: boolFromString(route?.dynamic),
    static: boolFromString(route?.static)
  }));
}

function mapStorage(disks) {
  return (disks || []).map((disk) => ({
    name: disk?.name,
    type: disk?.type,
    size: disk?.size || disk?.["total-space"],
    free: disk?.["free-space"],
    mounted: boolFromString(disk?.mounted)
  }));
}

function mapFirewallFilter(rules) {
  return (rules || []).map((rule) => ({
    id: rule?.[".id"],
    chain: rule?.chain,
    action: rule?.action,
    srcAddress: rule?.["src-address"],
    dstAddress: rule?.["dst-address"],
    inInterface: rule?.["in-interface"],
    outInterface: rule?.["out-interface"],
    comment: rule?.comment,
    disabled: boolFromString(rule?.disabled)
  }));
}

function mapFirewallNat(rules) {
  return (rules || []).map((rule) => ({
    id: rule?.[".id"],
    chain: rule?.chain,
    action: rule?.action,
    srcAddress: rule?.["src-address"],
    dstAddress: rule?.["dst-address"],
    outInterface: rule?.["out-interface"],
    toAddresses: rule?.["to-addresses"],
    toPorts: rule?.["to-ports"],
    comment: rule?.comment,
    disabled: boolFromString(rule?.disabled)
  }));
}

function mapDhcpServers(snapshot) {
  return (snapshot.dhcpServers || []).map((server) => ({
    id: server?.[".id"],
    name: server?.name,
    interface: server?.interface,
    addressPool: server?.["address-pool"],
    leaseTime: server?.["lease-time"],
    authoritative: server?.authoritative,
    disabled: boolFromString(server?.disabled)
  }));
}

function mapDhcpNetworks(networks) {
  return (networks || []).map((entry) => ({
    id: entry?.[".id"],
    address: entry?.address,
    gateway: entry?.gateway,
    dnsServer: entry?.["dns-server"],
    winsServer: entry?.["wins-server"],
    domain: entry?.domain,
    comment: entry?.comment
  }));
}

function mapDhcpPools(pools) {
  return (pools || []).map((pool) => ({
    id: pool?.[".id"],
    name: pool?.name,
    ranges: pool?.ranges,
    size: calculatePoolSize(pool?.ranges),
    nextPool: pool?.["next-pool"],
    comment: pool?.comment
  }));
}

/**
 * Normalizes snapshot/template data into the structured YAML model.
 */
function buildYamlModel(snapshot, templateData) {
  const routerMeta = {
    identity: templateData.identity,
    model: templateData.model,
    serial: templateData.serial,
    ros_version: templateData.ros_version,
    location: templateData.location,
    contact: templateData.contact,
    purpose: templateData.purpose
  };

  return {
    generated_at: new Date().toISOString(),
    router: routerMeta,
    network: {
      lan: templateData.lan,
      interfaces: mapInterfaces(snapshot),
      vlans: mapVlans(snapshot),
      wireguard: mapWireguard(snapshot),
      routes: mapRoutes(snapshot.routes)
    },
    services: {
      smb: normalizeRecord(snapshot.smb),
      snmp: normalizeRecord(snapshot.snmp),
      dns: normalizeRecord(snapshot.dns),
      dhcpServers: mapDhcpServers(snapshot),
      dhcpNetworks: mapDhcpNetworks(snapshot.dhcpNetworks),
      dhcpPools: mapDhcpPools(snapshot.dhcpPools)
    },
    firewall: {
      filter: mapFirewallFilter(snapshot.firewallFilter),
      nat: mapFirewallNat(snapshot.firewallNat)
    },
    backup: {
      export: templateData.backup_export
    }
  };
}

/**
 * Serializes the snapshot to YAML (with a header) and writes it to disk.
 */
export async function writeYamlSnapshot(snapshot, templateData, outputPath) {
  if (!outputPath) return null;
  const model = buildYamlModel(snapshot, templateData);
  const header = "# Generated by mikrotik-service-cards\n";
  const yamlBody = yaml.dump(model, { lineWidth: 120, noRefs: true, sortKeys: false });
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${header}${yamlBody}`, "utf8");
  return outputPath;
}