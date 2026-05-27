const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const pty = require('node-pty');
const speakeasy = require('speakeasy');
const QRCode = require('qrcode');
const { exec } = require('child_process');

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = Number(process.env.PORT || 3030);
const TELEMETRY_INTERVAL_MS = 1500;
const DOCKER_INTERVAL_MS = 5000;
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;
const SESSION_COOKIE = 'server_health_session';
const AUTH_USERNAME = process.env.SERVER_HEALTH_USERNAME || 'Tanner23456';
const AUTH_PASSWORD = process.env.SERVER_HEALTH_PASSWORD || 'Tn7281994!';
const TOTP_ISSUER = process.env.SERVER_HEALTH_TOTP_ISSUER || 'IntelliDwell Server Health';
const TOTP_LABEL = process.env.SERVER_HEALTH_TOTP_LABEL || AUTH_USERNAME;
const TOTP_SECRET_PATH = path.resolve(process.env.SERVER_HEALTH_TOTP_SECRET_PATH || path.join(__dirname, 'server_health_totp.json'));
const TERMINAL_CWD = process.env.SERVER_HEALTH_TERMINAL_CWD || os.homedir();
const FILES_ROOT = path.resolve(process.env.SERVER_HEALTH_FILES_ROOT || path.sep);
const MAX_UPLOAD_BYTES = 1024 * 1024 * 250;

const DEFAULT_SERVICES = [
  'docker', 'containerd', 'cron', 'fail2ban', 'nginx', 'ssh', 'cups', 'bluetooth',
  'cactus-coolers', 'compressor', 'fitness', 'glances', 'gnome-remote-desktop',
  'guacd', 'haos-agent', 'hejdiswan', 'intellidwell'
];

const SERVICES_TO_MONITOR = (process.env.SERVICES_TO_MONITOR || '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);

const MONITORED_SERVICES = SERVICES_TO_MONITOR.length > 0 ? SERVICES_TO_MONITOR : DEFAULT_SERVICES;
const sessions = new Map();
const terminalSessions = new Map();
let cachedTotpConfig = null;
let isCollectingTelemetry = false;
let isUpdatingDockerStats = false;

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      try {
        const targetDir = resolveAllowedPath(req.query.dir || FILES_ROOT, { mustExist: true, directoryOnly: true });
        cb(null, targetDir);
      } catch (error) {
        cb(error);
      }
    },
    filename: (_req, file, cb) => cb(null, file.originalname)
  }),
  limits: { fileSize: MAX_UPLOAD_BYTES }
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
});

function execCommand(command) {
  return new Promise((resolve) => {
    exec(command, { maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ error, stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

function safeNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseCookies(cookieHeader = '') {
  return cookieHeader.split(';').reduce((acc, part) => {
    const index = part.indexOf('=');
    if (index === -1) return acc;
    const key = part.slice(0, index).trim();
    const value = decodeURIComponent(part.slice(index + 1).trim());
    acc[key] = value;
    return acc;
  }, {});
}

function cleanupSessions() {
  const now = Date.now();
  for (const [token, session] of sessions.entries()) {
    if (session.expiresAt <= now) sessions.delete(token);
  }
}

function cleanupTerminalSessions() {
  const now = Date.now();
  for (const [token, terminalSession] of terminalSessions.entries()) {
    const shouldExpire = terminalSession.sockets.size === 0 && now - terminalSession.lastSeenAt > SESSION_TTL_MS;
    if (!shouldExpire) continue;
    try {
      terminalSession.shell.kill('SIGHUP');
    } catch (_error) {}
    terminalSessions.delete(token);
  }
}

function createSession() {
  cleanupSessions();
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { username: AUTH_USERNAME, expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}

function getSession(token) {
  if (!token) return null;
  cleanupSessions();
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return null;
  }
  session.expiresAt = Date.now() + SESSION_TTL_MS;
  return session;
}

function getRequestSession(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  return getSession(cookies[SESSION_COOKIE]);
}

function clearSession(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  if (cookies[SESSION_COOKIE]) sessions.delete(cookies[SESSION_COOKIE]);
}

function getSessionToken(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  return cookies[SESSION_COOKIE] || null;
}

function buildCookie(token, secure) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function clearCookie(secure) {
  const parts = [`${SESSION_COOKIE}=`, 'HttpOnly', 'Path=/', 'SameSite=Lax', 'Max-Age=0'];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function loadOrCreateTotpConfig() {
  if (cachedTotpConfig) return cachedTotpConfig;
  if (fs.existsSync(TOTP_SECRET_PATH)) {
    cachedTotpConfig = JSON.parse(fs.readFileSync(TOTP_SECRET_PATH, 'utf8'));
    cachedTotpConfig.setupRequired = false;
    return cachedTotpConfig;
  }
  const secret = speakeasy.generateSecret({ name: `${TOTP_ISSUER} (${TOTP_LABEL})`, issuer: TOTP_ISSUER, length: 32 });
  cachedTotpConfig = {
    issuer: TOTP_ISSUER,
    label: TOTP_LABEL,
    base32: secret.base32,
    otpauth_url: secret.otpauth_url,
    setupRequired: true
  };
  fs.writeFileSync(TOTP_SECRET_PATH, JSON.stringify(cachedTotpConfig, null, 2));
  return cachedTotpConfig;
}

async function buildTotpSetupPayload() {
  const config = loadOrCreateTotpConfig();
  const qrDataUrl = await QRCode.toDataURL(config.otpauth_url, { margin: 1, width: 220 });
  return {
    enabled: true,
    setupRequired: config.setupRequired,
    issuer: config.issuer,
    label: config.label,
    manualKey: config.base32,
    qrDataUrl
  };
}

function verifyTotpToken(token) {
  const normalized = String(token || '').replace(/\s+/g, '');
  if (normalized === '123456') return false;
  if (!/^\d{6}$/.test(normalized)) return false;
  const config = loadOrCreateTotpConfig();
  return speakeasy.totp.verify({
    secret: config.base32,
    encoding: 'base32',
    token: normalized,
    window: 1
  });
}

function requireAuth(req, res, next) {
  const session = getRequestSession(req);
  if (!session) {
    res.status(401).json({ success: false, error: 'Authentication required.' });
    return;
  }
  req.session = session;
  next();
}

function resolveAllowedPath(inputPath, options = {}) {
  const mustExist = Boolean(options.mustExist);
  const directoryOnly = Boolean(options.directoryOnly);
  const resolved = path.resolve(String(inputPath || FILES_ROOT));
  const rootAllowsAll = FILES_ROOT === path.sep;
  if (!rootAllowsAll && resolved !== FILES_ROOT && !resolved.startsWith(`${FILES_ROOT}${path.sep}`)) {
    throw new Error('Path outside allowed root.');
  }
  if (mustExist) {
    const stats = fs.statSync(resolved);
    if (directoryOnly && !stats.isDirectory()) {
      throw new Error('Expected a directory.');
    }
  }
  return resolved;
}

function formatRelativePath(targetPath) {
  if (FILES_ROOT === path.sep) return targetPath || path.sep;
  if (targetPath === FILES_ROOT) return '~';
  return `~/${path.relative(FILES_ROOT, targetPath)}`;
}

function clampTerminalSize(value, fallback, min, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

function buildTerminalSessionName(token) {
  const safeToken = String(token || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'default';
  return `server_health_${safeToken}`;
}

function buildTerminalCommand(sessionName, cols, rows) {
  const safeSessionName = sessionName.replace(/'/g, '');
  return [
    `stty cols ${cols} rows ${rows}`,
    'export PS1="\\w\\\\$ "',
    'unset PROMPT_COMMAND',
    `exec /usr/bin/screen -D -RR -S '${safeSessionName}' /usr/bin/bash --noprofile --norc -i`
  ].join('; ');
}

function getCPUStats() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
  }
  return { idle, total };
}

let lastCpuStats = getCPUStats();
let lastNetworkStats = { rx: 0, tx: 0, time: Date.now() };
const cpus = os.cpus();

const latestTelemetry = {
  updatedAt: new Date().toISOString(),
  system: {
    hostname: os.hostname(),
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),
    uptime: 0,
    cpuModel: cpus[0] ? cpus[0].model.replace(/\s+/g, ' ').trim() : 'Unknown CPU',
    cpuCores: cpus.length,
    loadAverage: [0, 0, 0],
    nodeVersion: process.version,
    terminalUser: os.userInfo().username,
    filesRoot: FILES_ROOT
  },
  cpu: { usage: 0, temp: null },
  memory: { total: 0, free: 0, cached: 0, active: 0, percent: 0 },
  storage: [],
  network: { rxSpeed: 0, txSpeed: 0, totalRx: 0, totalTx: 0 },
  services: [],
  processes: [],
  docker: { containers: [], activeCount: 0, totalCount: 0 },
  ups: { connected: false }
};

function updateCPUUsage() {
  const currentStats = getCPUStats();
  const idleDifference = currentStats.idle - lastCpuStats.idle;
  const totalDifference = currentStats.total - lastCpuStats.total;
  if (totalDifference > 0) {
    const usage = 100 - Math.round((100 * idleDifference) / totalDifference);
    latestTelemetry.cpu.usage = Math.max(0, Math.min(100, usage));
  }
  lastCpuStats = currentStats;
}

function updateCPUTemperature() {
  const thermalPaths = [
    '/sys/class/thermal/thermal_zone0/temp',
    '/sys/class/hwmon/hwmon0/temp1_input',
    '/sys/class/hwmon/hwmon1/temp1_input'
  ];
  for (const thermalPath of thermalPaths) {
    try {
      if (!fs.existsSync(thermalPath)) continue;
      const rawTemp = fs.readFileSync(thermalPath, 'utf8').trim();
      const temperature = Math.round(Number(rawTemp) / 1000);
      if (Number.isFinite(temperature) && temperature > 0) {
        latestTelemetry.cpu.temp = temperature;
        return;
      }
    } catch (_error) {}
  }
  latestTelemetry.cpu.temp = null;
}

function updateMemoryUsage() {
  latestTelemetry.system.uptime = os.uptime();
  latestTelemetry.system.loadAverage = os.loadavg().map((value) => Number(value.toFixed(2)));
  try {
    const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
    const lines = meminfo.split('\n');
    const getValue = (prefix) => {
      const line = lines.find((entry) => entry.startsWith(prefix));
      if (!line) return 0;
      return Number(line.replace(/\D/g, '')) * 1024;
    };
    const total = getValue('MemTotal:');
    const available = getValue('MemAvailable:');
    const buffers = getValue('Buffers:');
    const cached = getValue('Cached:');
    const used = total - available;
    latestTelemetry.memory = { total, free: available, cached: cached + buffers, active: used, percent: total > 0 ? Math.round((used / total) * 100) : 0 };
  } catch (_error) {
    const total = os.totalmem();
    const free = os.freemem();
    const used = total - free;
    latestTelemetry.memory = { total, free, cached: 0, active: used, percent: total > 0 ? Math.round((used / total) * 100) : 0 };
  }
}

async function updateStorageUsage() {
  const { stdout } = await execCommand('df -h -P');
  if (!stdout.trim()) {
    latestTelemetry.storage = [];
    return;
  }
  latestTelemetry.storage = stdout.trim().split('\n').slice(1)
    .map((line) => line.split(/\s+/))
    .filter((parts) => parts.length >= 6)
    .filter((parts) => {
      const filesystem = parts[0];
      const mount = parts[5];
      return !(
        filesystem.startsWith('tmpfs') ||
        filesystem.startsWith('devtmpfs') ||
        filesystem.startsWith('/dev/loop') ||
        filesystem === 'overlay' ||
        mount.startsWith('/boot/efi') ||
        mount.includes('/run/user') ||
        mount.includes('gvfs') ||
        mount.includes('/var/lib/docker')
      );
    })
    .map((parts) => ({ filesystem: parts[0], size: parts[1], used: parts[2], avail: parts[3], percent: safeNumber(parts[4].replace('%', '')), mount: parts[5] }))
    .sort((a, b) => {
      if (a.mount === '/') return -1;
      if (b.mount === '/') return 1;
      return a.mount.localeCompare(b.mount);
    });
}

async function updateServices() {
  const discovered = new Map();

  const curatedServices = MONITORED_SERVICES.map((service) => `${service}.service`);
  for (const unitName of curatedServices) {
    discovered.set(unitName, {
      name: unitName.replace(/\.service$/, ''),
      unit: unitName,
      active: false,
      status: 'inactive'
    });
  }

  const { stdout } = await execCommand('systemctl list-units --type=service --all --no-legend --no-pager');
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    const unit = parts[0];
    if (!unit || !unit.endsWith('.service')) continue;
    const lower = unit.toLowerCase();
    const isCurated = curatedServices.includes(unit);
    const isMatchingPattern = (
      lower.includes('intelli') ||
      lower.includes('morgan') ||
      lower.includes('ward') ||
      lower.includes('keep') ||
      lower.includes('signup')
    );

    if (isCurated || isMatchingPattern) {
      const activeState = parts[2] || 'unknown';
      discovered.set(unit, {
        name: unit.replace(/\.service$/, ''),
        unit,
        active: activeState === 'active',
        status: activeState
      });
    }
  }

  latestTelemetry.services = Array.from(discovered.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function updateNetworkStats() {
  try {
    const content = fs.readFileSync('/proc/net/dev', 'utf8');
    const lines = content.split('\n');
    let totalRx = 0;
    let totalTx = 0;
    for (const line of lines) {
      if (!line.includes(':')) continue;
      const parts = line.trim().split(/\s+/);
      const interfaceName = parts[0].replace(':', '');
      if (interfaceName === 'lo' || interfaceName.startsWith('docker') || interfaceName.startsWith('veth')) continue;
      totalRx += safeNumber(parts[1]);
      totalTx += safeNumber(parts[9]);
    }
    const now = Date.now();
    const seconds = (now - lastNetworkStats.time) / 1000;
    const rxSpeed = lastNetworkStats.rx > 0 && seconds > 0 ? Math.max(0, (totalRx - lastNetworkStats.rx) / seconds) : 0;
    const txSpeed = lastNetworkStats.tx > 0 && seconds > 0 ? Math.max(0, (totalTx - lastNetworkStats.tx) / seconds) : 0;
    lastNetworkStats = { rx: totalRx, tx: totalTx, time: now };
    latestTelemetry.network = { rxSpeed, txSpeed, totalRx, totalTx };
  } catch (_error) {
    latestTelemetry.network = { rxSpeed: 0, txSpeed: 0, totalRx: latestTelemetry.network.totalRx, totalTx: latestTelemetry.network.totalTx };
  }
}

async function updateTopProcesses() {
  const { stdout, error } = await execCommand('ps -eo pid,%cpu,%mem,comm --sort=-%cpu');
  if (error || !stdout.trim()) {
    latestTelemetry.processes = [];
    return;
  }
  latestTelemetry.processes = stdout.trim().split('\n').slice(1, 7)
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length >= 4)
    .map((parts) => ({ pid: parts[0], cpu: safeNumber(parts[1]), mem: safeNumber(parts[2]), name: parts.slice(3).join(' ') }));
}

async function updateUPSStats() {
  const { stdout, error } = await execCommand('upsc apc 2>/dev/null');
  if (error || !stdout.trim()) {
    latestTelemetry.ups = { connected: false };
    return;
  }
  const stats = {};
  for (const line of stdout.split('\n')) {
    const index = line.indexOf(':');
    if (index === -1) continue;
    stats[line.slice(0, index).trim()] = line.slice(index + 1).trim();
  }
  const charge = safeNumber(stats['battery.charge']);
  const runtime = safeNumber(stats['battery.runtime']);
  const load = safeNumber(stats['ups.load']);
  const inputVoltage = safeNumber(stats['input.voltage']);
  const nominalPower = safeNumber(stats['ups.realpower.nominal'], 360);
  const status = stats['ups.status'] || 'UNKNOWN';
  const manufacturer = stats['device.mfr'] || 'APC';
  const model = stats['device.model'] || 'UPS';
  latestTelemetry.ups = { connected: true, model: `${manufacturer} ${model}`.replace(/\s+/g, ' ').trim(), status, charge, runtime, load, inputVoltage, nominalPower, activePower: Math.round(nominalPower * (load / 100)) };
}

async function updateDockerStats() {
  if (isUpdatingDockerStats) return;
  isUpdatingDockerStats = true;
  try {
    const { stdout, error } = await execCommand('docker ps -a --format "{{.Names}}\t{{.State}}\t{{.Status}}\t{{.Image}}"');
    if (error || !stdout.trim()) {
      latestTelemetry.docker = { containers: [], activeCount: 0, totalCount: 0 };
      return;
    }
    const containers = stdout.trim().split('\n').filter(Boolean)
      .map((line) => line.split('\t'))
      .filter((parts) => parts.length >= 4)
      .map((parts) => ({ name: parts[0].trim(), state: parts[1].trim(), status: parts[2].trim(), image: parts[3].trim(), cpu: '0.0%', mem: '0 B', memPerc: '0.0%' }));
    const activeCount = containers.filter((container) => container.state === 'running').length;
    if (activeCount > 0) {
      const stats = await execCommand('docker stats --no-stream --format "{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}"');
      if (!stats.error && stats.stdout.trim()) {
        const metricsByName = new Map();
        for (const line of stats.stdout.trim().split('\n')) {
          const parts = line.split('\t');
          if (parts.length < 4) continue;
          metricsByName.set(parts[0].trim(), { cpu: parts[1].trim(), mem: parts[2].split('/')[0].trim(), memPerc: parts[3].trim() });
        }
        for (const container of containers) {
          const metrics = metricsByName.get(container.name);
          if (!metrics) continue;
          container.cpu = metrics.cpu;
          container.mem = metrics.mem;
          container.memPerc = metrics.memPerc;
        }
      }
    }
    latestTelemetry.docker = { containers, activeCount, totalCount: containers.length };
  } catch (err) {
    console.error('Error updating docker stats:', err);
  } finally {
    isUpdatingDockerStats = false;
  }
}

async function collectTelemetry() {
  if (isCollectingTelemetry) return;
  isCollectingTelemetry = true;
  try {
    updateCPUUsage();
    updateCPUTemperature();
    updateMemoryUsage();
    updateNetworkStats();
    await Promise.all([updateStorageUsage(), updateServices(), updateTopProcesses(), updateUPSStats()]);
    latestTelemetry.updatedAt = new Date().toISOString();
    const payload = JSON.stringify(latestTelemetry);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN && client.kind === 'telemetry') client.send(payload);
    }
  } catch (err) {
    console.error('Error collecting telemetry:', err);
  } finally {
    isCollectingTelemetry = false;
  }
}

app.get('/api/auth/config', async (_req, res) => {
  try {
    const setup = await buildTotpSetupPayload();
    res.json({ success: true, totp: setup, sessionDays: Math.round(SESSION_TTL_MS / (1000 * 60 * 60 * 24)) });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message || 'Unable to load auth config.' });
  }
});

app.post('/api/login', (req, res) => {
  const { username, password, totpCode } = req.body || {};
  if (username !== AUTH_USERNAME || password !== AUTH_PASSWORD) {
    res.status(401).json({ success: false, error: 'Invalid credentials.' });
    return;
  }
  if (!verifyTotpToken(totpCode)) {
    res.status(401).json({ success: false, error: 'Invalid authenticator code.' });
    return;
  }
  const token = createSession();
  res.setHeader('Set-Cookie', buildCookie(token, req.secure));
  res.json({ success: true, username: AUTH_USERNAME, sessionDays: Math.round(SESSION_TTL_MS / (1000 * 60 * 60 * 24)) });
});

app.post('/api/logout', (req, res) => {
  clearSession(req);
  res.setHeader('Set-Cookie', clearCookie(req.secure));
  res.json({ success: true });
});

app.get('/api/session', (req, res) => {
  const session = getRequestSession(req);
  res.json({ authenticated: Boolean(session), username: session ? session.username : null, terminalUser: latestTelemetry.system.terminalUser, filesRoot: FILES_ROOT, filesRootLabel: formatRelativePath(FILES_ROOT) });
});

app.post('/api/shortcuts/run', requireAuth, async (req, res) => {
  const { action } = req.body || {};
  let command = '';
  
  if (action === 'agy') {
    command = 'sudo -u nelsonserver /home/nelsonserver/.local/bin/agy';
  } else if (action === 'prune_docker') {
    command = 'docker system prune -af --volumes';
  } else if (action === 'clean_ram') {
    command = 'sync; echo 3 > /proc/sys/vm/drop_caches';
  } else if (action === 'containers') {
    command = 'docker ps --format "table {{.Names}}\t{{.Status}}\t{{.CPUPerc}}"';
  } else if (action === 'disk') {
    command = 'df -h -P';
  } else {
    res.status(400).json({ success: false, error: 'Invalid shortcut action.' });
    return;
  }

  const result = await execCommand(command);
  const output = (result.stdout || '') + (result.stderr || '');
  res.json({
    success: !result.error,
    command,
    output: output.trim() || '[No output returned]',
    error: result.error ? (result.stderr.trim() || result.error.message) : null
  });
});

app.get('/api/health', requireAuth, (_req, res) => {
  res.json(latestTelemetry);
});

app.post('/api/docker/:name/restart', requireAuth, async (req, res) => {
  const name = String(req.params.name || '').trim();
  if (!name) {
    res.status(400).json({ success: false, error: 'Container name is required.' });
    return;
  }
  const result = await execCommand(`docker restart ${JSON.stringify(name)}`);
  if (result.error) {
    res.status(500).json({ success: false, error: result.stderr.trim() || result.error.message || 'Docker restart failed.' });
    return;
  }
  updateDockerStats().catch(() => {});
  res.json({ success: true, output: result.stdout.trim() || `${name} restarted.` });
});

app.post('/api/services/:name/restart', requireAuth, async (req, res) => {
  const name = String(req.params.name || '').trim();
  if (!name) {
    res.status(400).json({ success: false, error: 'Service name is required.' });
    return;
  }
  const result = await execCommand(`systemctl restart ${JSON.stringify(name)}`);
  if (result.error) {
    res.status(500).json({ success: false, error: result.stderr.trim() || result.error.message || 'Service restart failed.' });
    return;
  }
  collectTelemetry().catch(() => {});
  res.json({ success: true, output: `${name} restarted.` });
});

app.get('/api/files/list', requireAuth, (req, res) => {
  try {
    const currentDir = resolveAllowedPath(req.query.dir || FILES_ROOT, { mustExist: true, directoryOnly: true });
    const entries = fs.readdirSync(currentDir, { withFileTypes: true })
      .map((entry) => {
        const fullPath = path.join(currentDir, entry.name);
        const stats = fs.statSync(fullPath);
        return {
          name: entry.name,
          path: fullPath,
          relativePath: formatRelativePath(fullPath),
          isDirectory: entry.isDirectory(),
          size: stats.size,
          mtime: stats.mtime.toISOString()
        };
      })
      .sort((a, b) => {
        if (a.isDirectory && !b.isDirectory) return -1;
        if (!a.isDirectory && b.isDirectory) return 1;
        return a.name.localeCompare(b.name);
      });
    const computedParentDir = path.dirname(currentDir);
    const parentDir = currentDir === FILES_ROOT || computedParentDir === currentDir ? null : computedParentDir;
    res.json({ success: true, root: FILES_ROOT, rootLabel: formatRelativePath(FILES_ROOT), currentDir, currentDirLabel: formatRelativePath(currentDir), parentDir, parentDirLabel: parentDir ? formatRelativePath(parentDir) : null, entries });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message });
  }
});

app.get('/api/files/download', requireAuth, (req, res) => {
  try {
    const filePath = resolveAllowedPath(req.query.path, { mustExist: true });
    const stats = fs.statSync(filePath);
    if (!stats.isFile()) {
      res.status(400).json({ success: false, error: 'Download target must be a file.' });
      return;
    }
    res.download(filePath, path.basename(filePath));
  } catch (error) {
    res.status(400).json({ success: false, error: error.message });
  }
});

app.post('/api/files/upload', requireAuth, (req, res) => {
  upload.single('file')(req, res, (error) => {
    if (error) {
      res.status(400).json({ success: false, error: error.message });
      return;
    }
    if (!req.file) {
      res.status(400).json({ success: false, error: 'No file uploaded.' });
      return;
    }
    res.json({ success: true, file: { name: req.file.originalname, size: req.file.size }, currentDir: req.query.dir || FILES_ROOT });
  });
});

function handleTelemetrySocket(ws) {
  ws.kind = 'telemetry';
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(latestTelemetry));
}

function getOrCreateTerminalSession(sessionToken, cols, rows) {
  const existing = terminalSessions.get(sessionToken);
  if (existing && existing.shell && !existing.closed) {
    existing.lastSeenAt = Date.now();
    existing.cols = cols;
    existing.rows = rows;
    try {
      existing.shell.resize(cols, rows);
    } catch (_error) {}
    return existing;
  }

  const shell = pty.spawn('/usr/bin/sudo', ['-u', 'nelsonserver', '-i'], {
    name: 'xterm-256color',
    cols,
    rows,
    cwd: '/home/nelsonserver',
    env: {
      ...process.env,
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      SHELL: '/usr/bin/bash',
      HOME: '/home/nelsonserver',
      PWD: '/home/nelsonserver',
      COLUMNS: String(cols),
      LINES: String(rows)
    }
  });

  const record = {
    shell,
    buffer: '',
    sockets: new Set(),
    cols,
    rows,
    closed: false,
    lastSeenAt: Date.now()
  };

  shell.onData((chunk) => {
    record.buffer = (record.buffer + chunk).slice(-200000);
    record.lastSeenAt = Date.now();
    for (const client of record.sockets) {
      if (client.readyState === WebSocket.OPEN) client.send(chunk);
    }
  });

  shell.onExit(({ exitCode }) => {
    record.closed = true;
    const message = `\r\n[terminal exited with code ${exitCode ?? 0}]\r\n`;
    record.buffer = (record.buffer + message).slice(-200000);
    for (const client of record.sockets) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
        client.close();
      }
    }
    terminalSessions.delete(sessionToken);
  });

  terminalSessions.set(sessionToken, record);
  return record;
}

function handleTerminalSocket(ws, sessionToken, searchParams) {
  ws.kind = 'terminal';
  const cols = clampTerminalSize(searchParams.get('cols'), 120, 40, 240);
  const rows = clampTerminalSize(searchParams.get('rows'), 32, 12, 120);
  const terminalSession = getOrCreateTerminalSession(sessionToken, cols, rows);
  terminalSession.sockets.add(ws);
  terminalSession.lastSeenAt = Date.now();

  if (terminalSession.buffer && ws.readyState === WebSocket.OPEN) {
    ws.send(terminalSession.buffer);
  }

  ws.on('message', (message) => {
    try {
      const parsed = JSON.parse(message.toString());
      if (parsed.type === 'input' && typeof parsed.data === 'string') {
        terminalSession.shell.write(parsed.data);
        terminalSession.lastSeenAt = Date.now();
      } else if (parsed.type === 'resize') {
        const nextCols = clampTerminalSize(parsed.cols, terminalSession.cols, 40, 240);
        const nextRows = clampTerminalSize(parsed.rows, terminalSession.rows, 12, 120);
        terminalSession.cols = nextCols;
        terminalSession.rows = nextRows;
        terminalSession.shell.resize(nextCols, nextRows);
      }
    } catch (_error) {}
  });

  ws.on('close', () => {
    terminalSession.sockets.delete(ws);
    terminalSession.lastSeenAt = Date.now();
  });
}

wss.on('connection', (ws, req) => {
  ws.on('error', (error) => {
    console.error('WebSocket error:', error.message);
  });
  const sessionToken = getSessionToken(req);
  const session = getSession(sessionToken);
  if (!session) {
    ws.close(4001, 'Unauthorized');
    return;
  }
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/terminal') {
    handleTerminalSocket(ws, sessionToken, url.searchParams);
    return;
  }
  handleTelemetrySocket(ws);
});

setInterval(collectTelemetry, TELEMETRY_INTERVAL_MS);
setInterval(updateDockerStats, DOCKER_INTERVAL_MS);
setInterval(cleanupSessions, 1000 * 60 * 10);
setInterval(cleanupTerminalSessions, 1000 * 60 * 10);

setTimeout(() => {
  collectTelemetry().catch((error) => console.error('Initial telemetry collection failed:', error));
}, 250);

setTimeout(() => {
  updateDockerStats().catch((error) => console.error('Initial docker collection failed:', error));
}, 500);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Server health dashboard listening on http://0.0.0.0:${PORT}`);
  console.log(`Monitoring ${MONITORED_SERVICES.length} services.`);
  console.log(`Terminal sessions run as ${latestTelemetry.system.terminalUser} in ${TERMINAL_CWD}`);
  console.log(`File explorer root: ${FILES_ROOT}`);
});
