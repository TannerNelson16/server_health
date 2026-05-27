document.addEventListener('DOMContentLoaded', () => {
  const byId = (id) => document.getElementById(id);
  const loginOverlay = byId('login-overlay');
  const loginForm = byId('login-form');
  const operatorIdInput = byId('operator-id');
  const decryptKeyInput = byId('decrypt-key');
  const totpCodeInput = byId('totp-code');
  const totpSetup = byId('totp-setup');
  const totpQr = byId('totp-qr');
  const totpManualKey = byId('totp-manual-key');
  const loginStatusLog = byId('login-status-log');
  const logoutBtn = byId('logout-btn');

  const clockDisplay = byId('clock-display');
  const uptimeDisplay = byId('uptime-display');
  const hostnameDisplay = byId('hostname-display');
  const osDisplay = byId('os-display');
  const connStatus = byId('conn-status');
  const loadDisplay = byId('load-display');
  const updatedAt = byId('updated-at');
  const rootUsage = byId('root-usage');
  const servicesSummary = byId('services-summary');
  const dockerSummary = byId('docker-summary');
  const cpuPercentBadge = byId('cpu-percent');
  const cpuGaugeBar = byId('cpu-gauge-bar');
  const cpuGaugeTxt = byId('cpu-gauge-txt');
  const cpuCores = byId('cpu-cores');
  const cpuTemp = byId('cpu-temp');
  const cpuModel = byId('cpu-model');
  const ramPercentBadge = byId('ram-percent');
  const ramActiveTxt = byId('ram-active-txt');
  const ramCachedTxt = byId('ram-cached-txt');
  const ramFreeTxt = byId('ram-free-txt');
  const ramActiveBar = byId('ram-active-bar');
  const ramCachedBar = byId('ram-cached-bar');
  const ramFreeBar = byId('ram-free-bar');
  const storageContainer = byId('storage-container');
  const servicesGrid = byId('services-grid');
  const servicesActiveCount = byId('services-active-count');
  const servicesTotalCount = byId('services-total-count');
  const netTxVal = byId('net-tx-val');
  const netRxVal = byId('net-rx-val');
  const netTxTotal = byId('net-tx-total');
  const netRxTotal = byId('net-rx-total');
  const dockerList = byId('docker-list');
  const dockerActiveCount = byId('docker-active-count');
  const dockerTotalCount = byId('docker-total-count');
  const processList = byId('process-list');
  const terminalFeed = byId('terminal-feed');
  const clearLogBtn = byId('clear-log-btn');
  const upsStatusBadge = byId('ups-status-badge');
  const upsOfflinePanel = byId('ups-offline-panel');
  const upsOnlinePanel = byId('ups-online-panel');
  const upsWatts = byId('ups-watts');
  const batteryFillPct = byId('battery-fill-pct');
  const batteryPercentLbl = byId('battery-percent-lbl');
  const upsModel = byId('ups-model');
  const upsLoadPct = byId('ups-load-pct');
  const upsRuntime = byId('ups-runtime');
  const upsVoltage = byId('ups-voltage');
  const audioToggle = byId('audio-toggle');
  const audioToggleLbl = audioToggle.querySelector('.audio-lbl');
  const criticalAlertScreen = byId('critical-alert-screen');
  const alertMessage = byId('alert-message');
  const dismissAlertBtn = byId('dismiss-alert-btn');
  const cpuWidget = document.querySelector('.cpu-widget');
  const ramWidget = document.querySelector('.memory-widget');

  let socket = null;
  let reconnectTimer = null;
  let isAudioEnabled = false;
  let audioCtx = null;
  let alertLoop = null;
  let alertActive = false;

  const MAX_DATA_POINTS = 20;
  const chartLabels = Array(MAX_DATA_POINTS).fill('');
  const CYAN = '#00f0ff';
  const MAGENTA = '#ff0055';

  function initAudio() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }

  function playSynthSound(type) {
    if (!isAudioEnabled) return;
    initAudio();
    if (!audioCtx || audioCtx.state === 'suspended') return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    if (type === 'alert') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.linearRampToValueAtTime(320, now + 0.18);
      osc.frequency.linearRampToValueAtTime(520, now + 0.36);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
      osc.start(now);
      osc.stop(now + 0.38);
      return;
    }
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(type === 'disconnect' ? 220 : 420, now);
    osc.frequency.exponentialRampToValueAtTime(type === 'disconnect' ? 120 : 900, now + 0.12);
    gain.gain.setValueAtTime(0.04, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  function logToTerminal(message, type = 'sys-info') {
    const d = new Date();
    const stamp = `[${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}]`;
    const line = document.createElement('div');
    line.className = `term-line ${type}`;
    line.textContent = `${stamp} ${message}`;
    terminalFeed.appendChild(line);
    while (terminalFeed.children.length > 60) terminalFeed.removeChild(terminalFeed.firstChild);
    terminalFeed.scrollTop = terminalFeed.scrollHeight;
  }

  function formatUptime(seconds) {
    if (!seconds) return '00:00:00';
    const d = Math.floor(seconds / 86400);
    const h = Math.floor((seconds % 86400) / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    return `${d > 0 ? `${d}d ` : ''}${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function formatBytes(bytes, decimals = 1) {
    if (!bytes) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / (1024 ** index)).toFixed(decimals)} ${units[index]}`;
  }

  function formatNetSpeed(bytesPerSec) {
    const bitsPerSec = bytesPerSec * 8;
    if (bitsPerSec >= 1_000_000_000) return `${(bitsPerSec / 1_000_000_000).toFixed(2)} Gbps`;
    if (bitsPerSec >= 1_000_000) return `${(bitsPerSec / 1_000_000).toFixed(2)} Mbps`;
    if (bitsPerSec >= 1_000) return `${(bitsPerSec / 1_000).toFixed(1)} Kbps`;
    return `${bitsPerSec.toFixed(0)} bps`;
  }

  function updateClock() {
    clockDisplay.textContent = new Date().toLocaleTimeString([], { hour12: false });
  }

  const baseChartOptions = { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { grid: { display: false }, ticks: { display: false } }, y: { grid: { color: 'rgba(0, 240, 255, 0.05)', drawTicks: false }, ticks: { color: '#516b7c', font: { family: 'Share Tech Mono', size: 9 }, maxTicksLimit: 3 } } }, animation: { duration: 300 }, elements: { point: { radius: 0 }, line: { tension: 0.35, borderWidth: 1.5 } } };
  const cpuCtx = byId('cpuChart').getContext('2d');
  const cpuGrad = cpuCtx.createLinearGradient(0, 0, 0, 100);
  cpuGrad.addColorStop(0, 'rgba(0, 240, 255, 0.22)');
  cpuGrad.addColorStop(1, 'rgba(0, 240, 255, 0.00)');
  const cpuChart = new Chart(cpuCtx, { type: 'line', data: { labels: chartLabels, datasets: [{ data: Array(MAX_DATA_POINTS).fill(0), borderColor: CYAN, backgroundColor: cpuGrad, fill: true }] }, options: { ...baseChartOptions, scales: { ...baseChartOptions.scales, y: { ...baseChartOptions.scales.y, min: 0, max: 100 } } } });
  const ramCtx = byId('ramChart').getContext('2d');
  const ramGrad = ramCtx.createLinearGradient(0, 0, 0, 100);
  ramGrad.addColorStop(0, 'rgba(255, 0, 85, 0.22)');
  ramGrad.addColorStop(1, 'rgba(255, 0, 85, 0.00)');
  const ramChart = new Chart(ramCtx, { type: 'line', data: { labels: chartLabels, datasets: [{ data: Array(MAX_DATA_POINTS).fill(0), borderColor: MAGENTA, backgroundColor: ramGrad, fill: true }] }, options: { ...baseChartOptions, scales: { ...baseChartOptions.scales, y: { ...baseChartOptions.scales.y, min: 0, max: 100 } } } });
  const netCtx = byId('netChart').getContext('2d');
  const netChart = new Chart(netCtx, { type: 'line', data: { labels: chartLabels, datasets: [{ data: Array(MAX_DATA_POINTS).fill(0), borderColor: CYAN, borderDash: [3, 3], fill: false }, { data: Array(MAX_DATA_POINTS).fill(0), borderColor: MAGENTA, fill: false }] }, options: { ...baseChartOptions } });

  const upsCtx = byId('upsChart').getContext('2d');
  const upsGrad = upsCtx.createLinearGradient(0, 0, 0, 100);
  upsGrad.addColorStop(0, 'rgba(0, 240, 255, 0.22)');
  upsGrad.addColorStop(1, 'rgba(0, 240, 255, 0.00)');
  const upsChart = new Chart(upsCtx, { type: 'line', data: { labels: chartLabels, datasets: [{ data: Array(MAX_DATA_POINTS).fill(0), borderColor: CYAN, backgroundColor: upsGrad, fill: true }] }, options: { ...baseChartOptions, scales: { ...baseChartOptions.scales, y: { ...baseChartOptions.scales.y, min: 0, suggestedMax: 360 } } } });

  function pushPoint(chart, datasetIndex, value) {
    const series = chart.data.datasets[datasetIndex].data;
    series.shift();
    series.push(value);
    chart.update('none');
  }

  function renderStorage(drives) {
    if (!drives || drives.length === 0) {
      storageContainer.innerHTML = '<div class="storage-loading font-mono color-magenta">NO STORAGE DATA AVAILABLE</div>';
      rootUsage.textContent = '--';
      return;
    }
    storageContainer.innerHTML = '';
    for (const drive of drives) {
      const miniRadius = 18;
      const miniCirc = 2 * Math.PI * miniRadius;
      const miniOffset = miniCirc - (drive.percent / 100) * miniCirc;
      let driveColor = 'stroke-cyan';
      if (drive.percent >= 90) driveColor = 'stroke-magenta';
      else if (drive.percent >= 75) driveColor = 'stroke-amber';
      const driveCard = document.createElement('div');
      driveCard.className = 'storage-drive-item';
      driveCard.innerHTML = `<div class="storage-drive-meta"><span class="drive-mount-name font-mono">${drive.mount}</span><span class="drive-fs-lbl font-mono">${drive.filesystem}</span><span class="drive-values font-mono font-xs">USED: ${drive.used} / ${drive.size} | FREE: ${drive.avail}</span></div><div class="storage-mini-gauge"><svg viewBox="0 0 44 44" width="44" height="44"><circle cx="22" cy="22" r="18" fill="none" stroke="rgba(0, 240, 255, 0.04)" stroke-width="4"></circle><circle cx="22" cy="22" r="18" fill="none" stroke-width="4" stroke-linecap="round" class="${driveColor}" style="stroke-dasharray:${miniCirc};stroke-dashoffset:${miniOffset};transform:rotate(-90deg);transform-origin:50% 50%;"></circle></svg><div class="drive-overlay-pct color-cyan">${drive.percent}%</div></div>`;
      storageContainer.appendChild(driveCard);
    }
    const rootDrive = drives.find((drive) => drive.mount === '/') || drives[0];
    rootUsage.textContent = `${rootDrive.percent}%`;
  }

  async function apiPost(path) {
    const res = await fetch(path, { method: 'POST', credentials: 'same-origin' });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || payload.success === false) {
      throw new Error(payload.error || 'Request failed.');
    }
    return payload;
  }

  function renderServices(services) {
    if (!services || services.length === 0) {
      servicesGrid.innerHTML = '<div class="service-loading font-mono color-magenta">SERVICES SCRAPE ERROR</div>';
      servicesSummary.textContent = '0 / 0';
      return;
    }
    let activeCount = 0;
    servicesGrid.innerHTML = '';
    for (const service of services) {
      if (service.active) activeCount += 1;
      const card = document.createElement('div');
      card.className = `service-card ${service.active ? 'active' : 'inactive'}`;
      card.innerHTML = `<span class="srv-name" title="${service.name}: ${service.status}">${service.name}</span><div class="service-card-actions"><span class="srv-indicator"></span><button class="mini-restart-btn" data-service-restart="${service.name}">RESTART</button></div>`;
      servicesGrid.appendChild(card);
    }
    servicesActiveCount.textContent = activeCount;
    servicesTotalCount.textContent = services.length;
    servicesSummary.textContent = `${activeCount} / ${services.length}`;
  }

  function renderProcesses(processes) {
    if (!processes || processes.length === 0) {
      processList.innerHTML = '<tr><td colspan="4" class="txt-center color-magenta font-mono">PROCESS DATA UNAVAILABLE</td></tr>';
      return;
    }
    processList.innerHTML = '';
    for (const proc of processes) {
      const row = document.createElement('tr');
      row.innerHTML = `<td>${proc.pid}</td><td class="color-cyan">${proc.name}</td><td class="txt-right color-amber">${proc.cpu.toFixed(1)}%</td><td class="txt-right">${proc.mem.toFixed(1)}%</td>`;
      processList.appendChild(row);
    }
  }

  function renderDocker(docker) {
    dockerActiveCount.textContent = docker.activeCount || 0;
    dockerTotalCount.textContent = docker.totalCount || 0;
    dockerSummary.textContent = `${docker.activeCount || 0} / ${docker.totalCount || 0}`;
    if (!docker.containers || docker.containers.length === 0) {
      dockerList.innerHTML = '<tr><td colspan="5" class="txt-center color-magenta">NO DOCKER DATA AVAILABLE</td></tr>';
      return;
    }
    dockerList.innerHTML = '';
    for (const container of docker.containers) {
      const running = container.state === 'running';
      const row = document.createElement('tr');
      row.innerHTML = `<td class="color-cyan">${container.name}<div><button class="mini-restart-btn" data-docker-restart="${container.name}">RESTART</button></div></td><td class="font-xs" style="max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${container.image}">${container.image}</td><td><span class="docker-status-pill ${running ? 'running' : 'exited'}"><span class="pulse-indicator"></span>${container.state}</span></td><td class="txt-right color-amber">${running ? container.cpu : '0.0%'}</td><td class="txt-right">${running ? container.mem : '0 B'}</td>`;
      dockerList.appendChild(row);
    }
  }

  function renderUps(ups) {
    if (!ups || !ups.connected) {
      upsOnlinePanel.classList.add('hidden');
      upsOfflinePanel.classList.remove('hidden');
      upsStatusBadge.textContent = 'OFFLINE';
      upsStatusBadge.className = 'metric-badge color-magenta';
      pushPoint(upsChart, 0, 0);
      return;
    }
    upsOfflinePanel.classList.add('hidden');
    upsOnlinePanel.classList.remove('hidden');
    upsStatusBadge.textContent = ups.status.toUpperCase();
    upsStatusBadge.className = `metric-badge ${ups.status.includes('OL') ? 'color-green' : 'color-amber'}`;
    upsWatts.textContent = ups.activePower;
    batteryPercentLbl.textContent = `${ups.charge}%`;
    batteryFillPct.style.height = `${ups.charge}%`;
    batteryFillPct.className = `battery-fill ${ups.charge > 50 ? 'color-green' : ups.charge > 20 ? 'color-amber' : 'color-magenta'}`;
    upsModel.textContent = ups.model.toUpperCase();
    upsLoadPct.textContent = `${ups.load}%`;
    upsRuntime.textContent = `${(ups.runtime / 60).toFixed(1)} MIN`;
    upsVoltage.textContent = `${ups.inputVoltage.toFixed(1)} V`;
    pushPoint(upsChart, 0, ups.activePower);
  }

  function checkAlerts(data) {
    const cpuCritical = data.cpu.usage >= 90;
    const ramCritical = data.memory.percent >= 90;
    cpuWidget.classList.toggle('warning-flash', cpuCritical);
    ramWidget.classList.toggle('warning-flash', ramCritical);
    if ((cpuCritical || ramCritical) && !alertActive) {
      alertActive = true;
      criticalAlertScreen.classList.remove('hidden');
      alertMessage.textContent = `SYSTEM LOAD REACHING HAZARDOUS BOUNDS. CPU: ${data.cpu.usage}% | RAM: ${data.memory.percent}%`;
      logToTerminal('Critical threshold crossed.', 'sys-alert');
      playSynthSound('alert');
      if (isAudioEnabled) alertLoop = setInterval(() => playSynthSound('alert'), 1600);
    }
    if (!cpuCritical && !ramCritical && alertActive) {
      alertActive = false;
      criticalAlertScreen.classList.add('hidden');
      if (alertLoop) { clearInterval(alertLoop); alertLoop = null; }
    }
  }

  function renderTelemetry(data) {
    hostnameDisplay.textContent = data.system.hostname.toUpperCase();
    osDisplay.textContent = `${data.system.platform.toUpperCase()} (${data.system.release}) [${data.system.arch}]`.toUpperCase();
    uptimeDisplay.textContent = formatUptime(data.system.uptime);
    loadDisplay.textContent = (data.system.loadAverage || [0, 0, 0]).map((value) => Number(value).toFixed(2)).join(' / ');
    updatedAt.textContent = new Date(data.updatedAt).toLocaleTimeString([], { hour12: false });
    cpuPercentBadge.textContent = `${data.cpu.usage}%`;
    cpuGaugeTxt.textContent = data.cpu.usage;
    cpuCores.textContent = data.system.cpuCores;
    cpuTemp.textContent = data.cpu.temp == null ? 'N/A' : `${data.cpu.temp}°C`;
    cpuModel.textContent = data.system.cpuModel;
    const circumference = 2 * Math.PI * 42;
    cpuGaugeBar.style.strokeDashoffset = circumference - (data.cpu.usage / 100) * circumference;
    pushPoint(cpuChart, 0, data.cpu.usage);
    const totalGB = data.memory.total / (1024 ** 3);
    const activeGB = data.memory.active / (1024 ** 3);
    const cachedGB = data.memory.cached / (1024 ** 3);
    const freeGB = data.memory.free / (1024 ** 3);
    ramPercentBadge.textContent = `${data.memory.percent}%`;
    ramActiveTxt.textContent = `${activeGB.toFixed(2)} / ${totalGB.toFixed(2)} GB`;
    ramCachedTxt.textContent = `${cachedGB.toFixed(2)} GB`;
    ramFreeTxt.textContent = `${freeGB.toFixed(2)} GB`;
    ramActiveBar.style.width = `${Math.round((data.memory.active / data.memory.total) * 100) || 0}%`;
    ramCachedBar.style.width = `${Math.round((data.memory.cached / data.memory.total) * 100) || 0}%`;
    ramFreeBar.style.width = `${Math.round((data.memory.free / data.memory.total) * 100) || 0}%`;
    pushPoint(ramChart, 0, data.memory.percent);
    netTxVal.textContent = formatNetSpeed(data.network.txSpeed);
    netRxVal.textContent = formatNetSpeed(data.network.rxSpeed);
    netTxTotal.textContent = `SENT: ${formatBytes(data.network.totalTx)}`;
    netRxTotal.textContent = `RECV: ${formatBytes(data.network.totalRx)}`;
    pushPoint(netChart, 0, data.network.txSpeed);
    pushPoint(netChart, 1, data.network.rxSpeed);
    renderStorage(data.storage);
    renderServices(data.services);
    renderProcesses(data.processes);
    renderDocker(data.docker || { containers: [], activeCount: 0, totalCount: 0 });
    renderUps(data.ups);
    checkAlerts(data);
  }

  function connectToTelemetry() {
    if (socket) socket.close();
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    socket = new WebSocket(`${protocol}//${window.location.host}`);
    logToTerminal('Opening telemetry socket.', 'cmd-line');
    socket.onopen = () => {
      connStatus.textContent = 'CONNECTED';
      connStatus.className = 'color-green font-orbitron';
      logToTerminal('Telemetry link established.', 'sys-ok');
      playSynthSound('connect');
      if (reconnectTimer) { clearInterval(reconnectTimer); reconnectTimer = null; }
    };
    socket.onmessage = (event) => {
      try { renderTelemetry(JSON.parse(event.data)); } catch (error) { logToTerminal(`Telemetry parse fault: ${error.message}`, 'sys-alert'); }
    };
    socket.onclose = () => {
      connStatus.textContent = 'RECONNECTING';
      connStatus.className = 'color-magenta font-orbitron';
      logToTerminal('Telemetry link closed.', 'sys-alert');
      playSynthSound('disconnect');
      if (!reconnectTimer && !loginOverlay.classList.contains('unlocked')) return;
      if (!reconnectTimer) reconnectTimer = setInterval(connectToTelemetry, 4000);
    };
    socket.onerror = () => logToTerminal('Telemetry socket error detected.', 'sys-alert');
  }

  async function checkSession() {
    const res = await fetch('/api/session', { credentials: 'same-origin' });
    return res.json();
  }

  async function loadAuthConfig() {
    const res = await fetch('/api/auth/config', { credentials: 'same-origin' });
    const payload = await res.json();
    if (!res.ok || !payload.success) throw new Error(payload.error || 'Unable to load auth config.');
    if (payload.totp?.setupRequired && payload.totp?.qrDataUrl) {
      totpQr.src = payload.totp.qrDataUrl;
      totpManualKey.textContent = payload.totp.manualKey || '';
      totpSetup.classList.remove('hidden');
    } else {
      totpSetup.classList.add('hidden');
    }
  }

  function unlockUi() {
    loginOverlay.classList.add('unlocked');
    connStatus.textContent = 'AUTH OK';
    connStatus.className = 'color-cyan font-orbitron';
    if (!socket || socket.readyState > 1) connectToTelemetry();
  }

  async function initializeSession() {
    try {
      const session = await checkSession();
      if (session.authenticated) {
        unlockUi();
        logToTerminal(`Authenticated as ${session.username}.`, 'sys-ok');
      } else {
        loginOverlay.classList.remove('unlocked');
      }
    } catch (error) {
      logToTerminal(`Session check failed: ${error.message}`, 'sys-alert');
    }
  }

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    loginStatusLog.textContent = 'Validating credentials...';
    loginStatusLog.className = 'diagnostics-log color-cyan font-mono';
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ username: operatorIdInput.value.trim(), password: decryptKeyInput.value, totpCode: totpCodeInput.value.trim() })
      });
      const payload = await res.json();
      if (!res.ok || !payload.success) throw new Error(payload.error || 'Authentication failed.');
      loginStatusLog.textContent = `Access granted. Welcome ${payload.username}.`;
      loginStatusLog.className = 'diagnostics-log color-green font-mono';
      unlockUi();
      logToTerminal(`Authenticated as ${payload.username}.`, 'sys-ok');
    } catch (error) {
      loginStatusLog.textContent = error.message;
      loginStatusLog.className = 'diagnostics-log color-magenta font-mono';
      playSynthSound('disconnect');
    }
  });

  logoutBtn.addEventListener('click', async () => {
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
    if (socket) socket.close();
    loginOverlay.classList.remove('unlocked');
    connStatus.textContent = 'AUTH REQUIRED';
    connStatus.className = 'color-amber font-orbitron';
    loginStatusLog.textContent = 'Logged out.';
    loginStatusLog.className = 'diagnostics-log color-amber font-mono';
  });

  audioToggle.addEventListener('click', () => {
    isAudioEnabled = !isAudioEnabled;
    audioToggle.classList.toggle('muted', !isAudioEnabled);
    audioToggle.classList.toggle('active', isAudioEnabled);
    audioToggleLbl.textContent = isAudioEnabled ? 'SYNTH: ON' : 'SYNTH: OFF';
    if (isAudioEnabled) {
      initAudio();
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
      playSynthSound('connect');
    }
  });

  clearLogBtn.addEventListener('click', () => { terminalFeed.innerHTML = ''; logToTerminal('Terminal feed cleared.', 'sys-ok'); });
  servicesGrid.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-service-restart]');
    if (!button) return;
    const name = button.getAttribute('data-service-restart');
    if (!name) return;
    button.disabled = true;
    logToTerminal(`Restarting service: ${name}`, 'cmd-line');
    try {
      await apiPost(`/api/services/${encodeURIComponent(name)}/restart`);
      logToTerminal(`Service restarted: ${name}`, 'sys-ok');
    } catch (error) {
      logToTerminal(`Service restart failed for ${name}: ${error.message}`, 'sys-alert');
    } finally {
      button.disabled = false;
    }
  });
  dockerList.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-docker-restart]');
    if (!button) return;
    const name = button.getAttribute('data-docker-restart');
    if (!name) return;
    button.disabled = true;
    logToTerminal(`Restarting container: ${name}`, 'cmd-line');
    try {
      await apiPost(`/api/docker/${encodeURIComponent(name)}/restart`);
      logToTerminal(`Container restarted: ${name}`, 'sys-ok');
    } catch (error) {
      logToTerminal(`Container restart failed for ${name}: ${error.message}`, 'sys-alert');
    } finally {
      button.disabled = false;
    }
  });

  // Wire up main dashboard tactical shortcuts
  document.querySelectorAll('[data-shortcut]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const action = btn.getAttribute('data-shortcut');
      if (!action) return;
      btn.disabled = true;
      logToTerminal(`Executing shortcut action: ${action.toUpperCase()}...`, 'cmd-line');
      playSynthSound('connect');
      try {
        const res = await fetch('/api/shortcuts/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ action })
        });
        const payload = await res.json();
        if (!res.ok || !payload.success) throw new Error(payload.error || 'Execution failed.');
        
        logToTerminal(`$ ${payload.command}`, 'cmd-line');
        payload.output.split('\n').forEach((line) => {
          logToTerminal(line, 'sys-info');
        });
        playSynthSound('connect');
      } catch (error) {
        logToTerminal(`Error: ${error.message}`, 'sys-alert');
        playSynthSound('disconnect');
      } finally {
        btn.disabled = false;
      }
    });
  });

  dismissAlertBtn.addEventListener('click', () => { criticalAlertScreen.classList.add('hidden'); alertActive = false; if (alertLoop) { clearInterval(alertLoop); alertLoop = null; } logToTerminal('Alert acknowledged.', 'sys-ok'); });

  setInterval(updateClock, 1000);
  updateClock();
  loadAuthConfig().catch((error) => {
    loginStatusLog.textContent = error.message;
    loginStatusLog.className = 'diagnostics-log color-magenta font-mono';
  });
  initializeSession();
});
