# 🧬 Cyberpunk Server Health Telemetry & Management Dashboard

A highly customized server health telemetry dashboard. Monitor real-time system metrics, UPS battery levels, and whitelisted directories. Includes an interactive SSH terminal secured by TOTP 2FA, allowing system cleanups right in the browser.

---

## 🔬 Core Features & Architecture
### 🔬 Diagnostic telemetries
* **Guarded Web Pseudo-Terminal**: Full interactive terminal sessions powered by **node-pty** over WebSockets, secured with two-factor Speakeasy TOTP authentication.
* **Systemd Controller Matrix**: Displays status and allows managing/restarting of core services (`docker`, `nginx`, `cups`, `bluetooth`, `compressor`, `hejdiswan`, etc.).
* **Real-time Telemetry Dashboard**: Continually monitors CPU usage, memory stats, whitelisted filesystem paths, and APC UPS battery metrics.

---

## 🛠️ Technology Stack & Environment
* **Core Technologies**: Node.js, Express, WebSockets, node-pty, Speakeasy TOTP, Multer, systemd monitoring
* **Deployment Workspace**: NelsonServer private self-hosted infrastructure.

---

## 📦 Setup & Local Installation
1. Install project dependencies: `npm install`
2. Setup TOTP and admin credentials in your environment variables:
   * `SERVER_HEALTH_USERNAME` & `SERVER_HEALTH_PASSWORD`
   * `SERVER_HEALTH_TOTP_SECRET_PATH` (points to `server_health_totp.json`)
3. Launch dashboard service: `node server.js` (runs on default port `3030` or configured port `6001`)

---

## 📡 NelsonServer Dual-Push Configuration

This repository is permanently configured with a dual-remote pipeline:
* **Local Bare Server Repository**: `/srv/git/server_health.git`
* **GitHub Repository**: `git@github.com:TannerNelson16/server_health.git`

### Unified Push
Whenever you make commits, a single:
```bash
git push origin main
```
instantly synchronizes your codebase with **both** your local private server and your GitHub account at the same time!

*All private configuration credentials (`.env`), databases, and large media files are completely isolated locally via `.gitignore` shields, ensuring only pristine source code reaches GitHub.*
