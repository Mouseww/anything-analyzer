# Proxy Setup Guide (Must Read Before Configuring a Proxy)

[English](proxy-setup-guide.en.md) | [简体中文](proxy-setup-guide.md)

> This guide is for users who want to use third-party IP proxies (residential, datacenter, ISP proxies, etc.) with Anything Analyzer. It covers configuration steps, troubleshooting for common issues, and recommended proxy providers.
>
> **If you are about to purchase or configure an IP proxy service, read this guide first — it helps you avoid the most common configuration pitfalls.**

---

## Contents

1. [First, tell the two "proxy" settings apart](#1-first-tell-the-two-proxy-settings-apart)
2. [Configuration steps](#2-configuration-steps)
3. [Troubleshooting common issues](#3-troubleshooting-common-issues)
4. [Recommended proxy providers](#4-recommended-proxy-providers)

---

## 1. First, tell the two "proxy" settings apart

Anything Analyzer has two settings related to "proxy". They do **completely different things** — make sure you configure the right one:

| Setting | Location | What it does | Who needs it |
|---------|----------|--------------|--------------|
| **Global proxy** | Settings → Proxy | Routes the app's own outbound traffic (embedded browser, MITM proxy upstream forwarding) through your **third-party IP proxy service** | Users who purchased a proxy plan from a provider |
| **MITM proxy** | Settings → MITM Proxy | The app's **built-in capture proxy** (default port `8888`) for capturing traffic from external apps, phones, and scripts | Users who need traffic capture |

In short:

- You bought residential/datacenter proxies from a provider such as **Thordata** and want Anything Analyzer's browser traffic to exit through them → configure **Settings → Proxy** (the focus of this guide).
- You want to capture HTTPS traffic from Postman, mobile apps, or Python scripts → use **Settings → MITM Proxy** (see the [README quick start](../README.en.md#capture-appsterminalmobile--mitm-proxy)).

Both can be used together: traffic captured by the MITM proxy is automatically forwarded upstream through your global proxy.

---

## 2. Configuration steps

### 2.1 Get your connection details from the provider

Log in to your provider's dashboard (e.g. [Thordata](https://www.thordata.com/)), activate a proxy product, and you will typically receive:

| Detail | Example format | App field |
|--------|----------------|-----------|
| Protocol | HTTP / HTTPS / SOCKS5 | Proxy type |
| Endpoint (gateway) | `gw.example.com` or an IP | Host |
| Port | `xxxx` | Port |
| Username | Sub-user / auth username | Username |
| Password | Auth password | Password |

> 💡 Tip: many providers offer both HTTP and SOCKS5 endpoints for residential proxies (sometimes on different ports). Fill in the protocol you actually activated — a protocol/port mismatch is the most common cause of connection failures.

### 2.2 Fill in the app

1. Open Anything Analyzer → **Settings → Proxy**
2. **Proxy type**: choose the protocol provided by your vendor (HTTP / HTTPS / SOCKS5)
3. **Host**: the endpoint address (**the address only** — no `http://` prefix, and do not embed credentials, see [issue 3](#issue-3-host-field-filled-with-userpasshost-format))
4. **Port**: the port from your provider
5. **Username / Password**: the credentials from your provider (leave empty for unauthenticated proxies)
6. Click **"Save Proxy Settings"** — the configuration takes **effect immediately**, no restart required

### 2.3 Verify the proxy works

After saving, open any IP-check site in the embedded browser (e.g. `https://httpbin.org/ip` or `https://api.ip.sb/ip`). If the returned IP is the exit IP assigned by your provider, the proxy is working.

---

## 3. Troubleshooting common issues

### Issue 1: Connection failed / timeout

- **Check the protocol**: filling an HTTP endpoint as SOCKS5 (or vice versa) fails immediately. Verify against your provider's dashboard.
- **Check your account**: make sure the plan has not expired, the traffic quota is not exhausted, and the proxy service is active.
- **Check IP allowlists**: some providers offer "IP allowlist" authentication. If enabled, make sure your current exit IP is allowlisted, or switch to username/password authentication.
- **Local network restrictions**: corporate/campus networks may block outbound connections to unusual ports. Try a different network (e.g. a phone hotspot) to compare.

### Issue 2: HTTP 407 (proxy authentication required)

- 407 means the proxy requires authentication. Double-check the **username / password** against your provider's dashboard (note that many providers use a dedicated proxy sub-user, not your main account login).
- Anything Analyzer automatically answers proxy auth challenges with the credentials you saved — no manual action needed. If the credentials are wrong, 407 will persist.
- If the password contains special characters, copy-paste it instead of typing it manually.

### Issue 3: Host field filled with `user:pass@host` format

**Never** embed credentials in the host field (e.g. `user:pass@gw.example.com`). The app does not support this notation and it causes errors such as `ERR_NO_SUPPORTED_PROXIES`. Instead:

- Host field: `gw.example.com` only
- Username and password: their own fields

### Issue 4: Proxy configured, but the browser IP did not change

- Verify inside the **embedded browser** as described in [section 2.3](#23-verify-the-proxy-works) — not in your system browser, which does not use Anything Analyzer's proxy settings.
- Confirm you saw the "proxy settings saved" toast when saving.
- With rotating proxies, the exit IP changes per request by design.

### Issue 5: Proxy works, but LLM API calls still fail

The global proxy applies to the **embedded browser** and **MITM proxy upstream forwarding**; LLM API requests made by the main process currently do **not** go through it. If the LLM service is unreachable from your network:

- use a network where the LLM service is directly reachable, or
- route the whole machine through a system-level proxy/VPN

### Issue 6: SOCKS5 or HTTP?

- Both work equally well for this app — **choose whichever endpoint type your provider gives you**.
- If your provider supports both and you are unsure, prefer HTTP (best compatibility, easiest to debug).

---

## 4. Recommended proxy providers

> 📌 **Note**: this section contains sponsored placements. Listed providers are sponsorship partners of this project; the guide itself (steps and troubleshooting) works with any provider.

### Thordata — Featured partner

[![Visit Thordata](https://img.shields.io/badge/Visit-Thordata-4A90D9?style=for-the-badge)](https://www.thordata.com/)

**[https://www.thordata.com](https://www.thordata.com)**

**Thordata** is a professional proxy provider built for web data scraping, offering residential, datacenter, ISP, and mobile proxies with global coverage, plus a product line including a Web Scraper API, SERP API, Scraping Browser, and Web Unlocker. It supports mainstream protocols such as HTTP/HTTPS/SOCKS5 and offers a free trial.

**Why it fits Anything Analyzer users:**

- 🔁 **Residential proxies with smart rotation** — harder to detect and block when reverse-engineering target websites, ideal for long-running, high-volume request capture
- 🌍 **Global coverage** — pick exit IPs by country/city when you need to simulate regional access (geo-restricted APIs and content)
- 🧪 **Free trial** — test before you pay, lowering the cost of evaluation
- 🔌 **Multi-protocol endpoints** — HTTP/HTTPS/SOCKS5 all work with this app's proxy settings (just follow [section 2](#2-configuration-steps))

**Getting started:** sign up at the [Thordata dashboard](https://www.thordata.com/) → activate a proxy product → grab the endpoint, port, and credentials from the dashboard → enter them in Anything Analyzer's Settings → Proxy.

---

*This guide is updated as the app evolves. If you hit a proxy problem not covered here, please [open an issue](https://github.com/Mouseww/anything-analyzer/issues).*
