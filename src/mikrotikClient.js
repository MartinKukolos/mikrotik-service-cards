import axios from "axios";
import http from "http";
import https from "https";

function normalizeBaseUrl(url) {
  const trimmed = url.replace(/\/$/, "");
  if (trimmed.endsWith("/rest")) {
    return trimmed;
  }
  return `${trimmed}/rest`;
}

function ensureArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

/**
 * Thin wrapper around the RouterOS REST API with resilient helpers for noisy endpoints.
 */
export class MikrotikClient {
  constructor({ routerUrl, username, password, timeoutMs = 8000, insecure = false }) {
    this.baseUrl = normalizeBaseUrl(routerUrl);
    const isHttps = this.baseUrl.startsWith("https://");
    const httpAgent = new http.Agent({ keepAlive: false });
    const httpsAgent = isHttps
      ? new https.Agent({ keepAlive: false, rejectUnauthorized: !insecure })
      : undefined;

    this.http = axios.create({
      baseURL: this.baseUrl,
      timeout: timeoutMs,
      auth: { username, password },
      headers: { "Content-Type": "application/json" },
      httpAgent: isHttps ? undefined : httpAgent,
      httpsAgent
    });
  }

  normalizePath(path) {
    return path.replace(/^\/+/, "");
  }

  async safeGet(path, params, fallback = null, options = {}) {
    try {
      const response = await this.http.get(this.normalizePath(path), { params });
      return response.data;
    } catch (error) {
      if (!options?.muteErrors) {
        this.logRequestError("GET", path, error);
      }
      return fallback;
    }
  }

  async safePost(path, payload, fallback = null, config = {}, options = {}) {
    try {
      const response = await this.http.post(this.normalizePath(path), payload, config);
      return response.data;
    } catch (error) {
      if (!options?.muteErrors) {
        this.logRequestError("POST", path, error);
      }
      return fallback;
    }
  }

  async delete(path) {
    await this.http.delete(this.normalizePath(path));
  }

  logRequestError(method, path, error) {
    const status = error?.response?.status;
    const message = error?.response?.data?.message || error?.message;
    const detail = error?.response?.data?.detail
      || error?.response?.data?.error
      || (error?.response?.data && JSON.stringify(error.response.data));
    const statusText = status ? `${status} ` : "";
    const extra = detail ? ` | detail: ${detail}` : "";
    console.warn(`[mikrotik] ${method} ${path} failed: ${statusText}${message || "unknown error"}${extra}`);
  }

  /**
   * Requests DHCP servers using the v7 endpoint and falls back to the legacy path when needed.
   */
  async fetchDhcpServersList() {
    const primary = await this.safeGet("ip/dhcp-server/server", null, null, { muteErrors: true });
    if (primary?.length) {
      return ensureArray(primary);
    }
    const fallback = await this.safeGet("ip/dhcp-server", null, [], { muteErrors: true });
    if (fallback?.length) {
      console.warn("[mikrotik] /ip/dhcp-server/server unavailable, using legacy /ip/dhcp-server endpoint");
      return ensureArray(fallback);
    }
    return ensureArray(primary || fallback || []);
  }

  /**
   * Collects all REST resources needed to render the documentation snapshot.
   * The method is tolerant of partial failures and returns fallback data where possible.
   */
  async fetchSnapshot(options = {}) {
    const {
      includeConfig = false,
      wgInterface,
      lanHint,
      location,
      purpose,
      contact
    } = options;

    const [identity, resource, routerboard, interfaces, addresses, vlanInterfaces, wireguardIfaces, wireguardPeers, smb, disks, health, snmp, routes, services, firewallFilter, firewallNat, dhcpServers, dhcpNetworks, dhcpPools, dns] = await Promise.all([
      this.safeGet("system/identity", null, {}),
      this.safeGet("system/resource", null, {}),
      this.safeGet("system/routerboard", null, {}, { muteErrors: true }),
      this.safeGet("interface", null, []),
      this.safeGet("ip/address", null, []),
      this.safeGet("interface/vlan", null, []),
      this.safeGet("interface/wireguard", null, []),
      this.safeGet("interface/wireguard/peers", null, []),
      this.safeGet("ip/smb", null, {}),
      this.safeGet("disk", null, []),
      this.safeGet("system/health", null, []),
      this.safeGet("snmp", null, {}),
      this.safeGet("ip/route", null, []),
      this.safeGet("ip/service", null, []),
      this.safeGet("ip/firewall/filter", null, []),
      this.safeGet("ip/firewall/nat", null, []),
      this.fetchDhcpServersList(),
      this.safeGet("ip/dhcp-server/network", null, []),
      this.safeGet("ip/pool", null, []),
      this.safeGet("ip/dns", null, {})
    ]);

    let backupExport = "Export skipped (use --include-config).";
    if (includeConfig) {
      backupExport = await this.exportCompactConfig();
    }

    return {
      identity,
      resource,
      routerboard,
      interfaces: ensureArray(interfaces),
      addresses: ensureArray(addresses),
      vlanInterfaces: ensureArray(vlanInterfaces),
      wireguardIfaces: ensureArray(wireguardIfaces),
      wireguardPeers: ensureArray(wireguardPeers),
      smb,
      disks: ensureArray(disks),
      health: ensureArray(health),
      snmp,
      routes: ensureArray(routes),
      services: ensureArray(services),
      firewallFilter: ensureArray(firewallFilter),
      firewallNat: ensureArray(firewallNat),
      dhcpServers: ensureArray(dhcpServers),
      dhcpNetworks: ensureArray(dhcpNetworks),
      dhcpPools: ensureArray(dhcpPools),
      dns: Array.isArray(dns) ? dns[0] : dns,
      metadata: {
        location,
        purpose,
        contact,
        lanHint,
        wgInterface
      },
      backupExport
    };
  }

  /**
   * Triggers `/export compact`, downloads the generated .rsc file, and returns its contents.
   */
  async exportCompactConfig() {
    const filename = `docs-export-${Date.now()}.rsc`;
    const payload = { compact: "", file: filename };
    try {
      await this.http.post(this.normalizePath("export"), payload);
    } catch (error) {
      this.logRequestError("POST", "export", error);
      const reason = error?.response?.data?.detail
        || error?.response?.data?.message
        || error?.response?.data?.error
        || (error?.response?.data && JSON.stringify(error.response.data))
        || error?.message;
      return `Failed to export config (${reason || "unknown error"}). Ensure the REST user has write permission or rerun without --include-config.`;
    }
    try {
      const fileData = await this.downloadFile(filename);
      await this.delete(`file/${encodeURIComponent(filename)}`);
      return fileData.trim();
    } catch (error) {
      this.logRequestError("GET", `file/${filename}`, error);
      return `Config stored on router as ${filename}, download manually.`;
    }
  }

  async downloadFile(filename) {
    const response = await this.http.get(this.normalizePath(`file/${filename}`), {
      responseType: "arraybuffer"
    });
    let text;
    if (typeof response.data === "string") {
      text = response.data;
    } else if (response.data instanceof ArrayBuffer) {
      text = Buffer.from(response.data).toString("utf8");
    } else if (Buffer.isBuffer(response.data)) {
      text = response.data.toString("utf8");
    } else if (response.data?.data) {
      text = Buffer.from(response.data.data, "base64").toString("utf8");
    } else {
      text = String(response.data || "");
    }

    const trimmed = text.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          const entry = parsed[0];
          if (entry?.contents) {
            return entry.contents.replace(/\r\n/g, "\n");
          }
        } else if (parsed?.contents) {
          return parsed.contents.replace(/\r\n/g, "\n");
        }
      } catch (error) {
        // Fall back to raw text if JSON parsing fails
      }
    }

    return text.replace(/\r\n/g, "\n");
  }
}
