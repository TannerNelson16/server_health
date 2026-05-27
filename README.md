# Holographic Server Health Telemetry Dashboard

A highly futuristic, cyberpunk-themed server health dashboard. Monitore system metrics, UPS telemetry, active Docker Matrix Reactor states, and perform cleanups via an interactive, secure Holographic SSH Terminal.

---

## 🚀 Key Features
* Tailored custom software architecture optimized for NelsonServer.
* Robust configuration models with clean environment variable fallback systems.
* Seamless integration with self-hosted bare repository networks and off-site cloud backups.

---

## 🛠️ Technology Stack
* **Core**: Node.js, Express, WebSocket streaming, Speakeasy TOTP secure auth, Web Audio sound synthesis
* **Environment**: Linux Server deployment compatibility.

---

## 📦 Local Installation & Setup

1. Install modules: `npm install`
2. Start server: `node server.js`
3. Open `http://localhost:6001` (or your reverse-proxied production domain)

---

## 📡 NelsonServer Dual-Push Deployment Configuration

This repository is configured with **automatic local & cloud synchronization**! 

* **Local bare repository**: `/srv/git/server_health.git`
* **GitHub remote**: `git@github.com:TannerNelson16/server_health.git`

### Secure Dual-Push
Whenever you run `git push origin`, it instantly and securely uploads your commits to **both** your local private bare repository on NelsonServer and your off-site GitHub account in a single step!

```bash
git push origin main
```
*Your secrets, `.env` config credentials, and local databases are protected locally in your `.gitignore` shield, ensuring only clean source code reaches GitHub.*
