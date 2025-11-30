# Mikrotik – {{identity}}

**Model:** {{model}}  
**Location:** {{location}}  
**Contact:** {{contact}}  
**Purpose:** {{purpose}}  
**Status:** active  
**RouterOS:** {{ros_version}}  
**Serial:** {{serial}}  
**Uptime:** {{uptime}}  

---

## Interfaces
| Name | Address | VLAN | Comment |
|------|---------|------|---------|
{{interfaces}}

---

## VPN (WireGuard)
- Public Key: {{wg_public_key}}
- Address: {{wg_ip}}
- Peers:
  {{wg_peers}}

---

## LAN / VLANs
- LAN: {{lan}}

### VLAN Interfaces
| VLAN | Interface | IP | Mask | Comment |
|------|-----------|----|------|---------|
{{vlans}}

---

## Storage
- SMB: {{smb_enabled}}
- USB: {{disk_info}}

---

## Monitoring
- CPU: {{cpu}}%
- RAM: {{ram}}%
- Temperature: {{temp}}°C

---

## Firewall

### Filter Rules
| Chain | Action | Source | Destination | In | Out | Comment |
|-------|--------|--------|-------------|----|-----|---------|
{{firewall.filter}}

### NAT Rules
| Chain | Action | Source | Destination | Out | Translated | Comment |
|-------|--------|--------|-------------|-----|------------|---------|
{{firewall.nat}}

---

## DHCP / DNS
- DHCP: {{dhcp_dns.summary}}
- DNS: {{dhcp_dns.dns}}

### DHCP Servers
| Name | Interface | Pool | Lease | Status | Comment |
|------|-----------|------|-------|--------|---------|
{{dhcp_dns.servers}}

### DHCP Networks
| Network | Gateway | DNS | Domain | Comment |
|---------|---------|-----|--------|---------|
{{dhcp_dns.networks}}

### DHCP Pools
| Pool | Ranges | Size | Next Pool | Comment |
|------|--------|------|-----------|---------|
{{dhcp_dns.pools}}

---

## Management Access
- {{management.winbox}}
- {{management.web}}
- {{management.api}}
- {{management.rest}}
- {{management.ssh}}

---

## Routes
| Destination | Gateway | Interface | Distance (Flags) |
|-------------|---------|-----------|------------------|
{{routes}}

---

## Monitoring intergarion

- Uptime Kuma: 

## Backup
Config export:

```
{{backup_export}}
```

## Notes

Criticla notes goes here
