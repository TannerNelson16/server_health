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
  const terminalUser = byId('terminal-user');
  const terminalViewport = byId('terminal-viewport');
  const liveInput = byId('terminal-live-input');
  const connectionDot = byId('terminal-connection-dot');
  const statusCopy = byId('terminal-status-copy');
  const restartBtn = byId('terminal-restart-btn');
  const sendBtn = byId('terminal-send-btn');
  const ctrlCBtn = byId('terminal-ctrl-c-btn');
  const ctrlDBtn = byId('terminal-ctrl-d-btn');
  const ctrlLBtn = byId('terminal-ctrl-l-btn');
  const upBtn = byId('terminal-up-btn');
  const ctrlRBtn = byId('terminal-ctrl-r-btn');

  let socket = null;
  let reconnectTimer = null;
  let resizeTimer = null;
  let shouldReconnect = true;
  let suppressDisconnectNotice = false;
  let reconnecting = false;
  let followOutput = true;
  let quickInputHistory = [];
  let quickInputHistoryIndex = -1;

  const terminal = new Terminal({
    cursorBlink: true,
    convertEol: false,
    fontFamily: '"Share Tech Mono", monospace',
    fontSize: 15,
    theme: {
      background: '#07101c',
      foreground: '#d5f2ff',
      cursor: '#00f0ff',
      selectionBackground: 'rgba(0, 240, 255, 0.22)'
    },
    allowTransparency: true,
    scrollback: 5000
  });
  const fitAddon = new FitAddon.FitAddon();
  terminal.loadAddon(fitAddon);
  terminal.open(terminalViewport);
  fitAddon.fit();

  function setConnectionState(state, label) {
    connectionDot.className = `terminal-connection-dot ${state}`;
    if (label) statusCopy.textContent = label;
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

  function sendSocketPayload(payload) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(payload));
    return true;
  }

  function sendInput(data) {
    return sendSocketPayload({ type: 'input', data });
  }

  function sendResize() {
    fitAddon.fit();
    sendSocketPayload({ type: 'resize', cols: terminal.cols, rows: terminal.rows });
  }

  function refreshFollowState() {
    const viewport = terminal.element?.querySelector('.xterm-viewport');
    if (!viewport) return;
    const distanceFromBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    followOutput = distanceFromBottom < 24;
  }

  function scrollTerminalToBottom(force = false) {
    if (!force && !followOutput) return;
    requestAnimationFrame(() => terminal.scrollToBottom());
  }

  function writeTerminal(data, forceScroll = false) {
    terminal.write(data);
    scrollTerminalToBottom(forceScroll);
  }

  function connectTerminal() {
    if (socket && socket.readyState === WebSocket.OPEN) {
      suppressDisconnectNotice = true;
      socket.close();
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    fitAddon.fit();
    setConnectionState('connecting', reconnecting ? 'Reattaching to the running shell session...' : 'Opening shell session...');
    terminal.reset();
    socket = new WebSocket(`${protocol}//${window.location.host}/terminal?cols=${terminal.cols}&rows=${terminal.rows}`);

    socket.onopen = () => {
      if (reconnectTimer) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      reconnecting = false;
      writeTerminal('\r\n[terminal connected]\r\n', true);
      setConnectionState('online', 'Connected to your persistent shell session.');
      terminal.focus();
      liveInput.focus();
      sendResize();
    };

    socket.onmessage = (event) => {
      if (typeof event.data === 'string') {
        writeTerminal(event.data);
      }
    };

    socket.onclose = () => {
      if (!suppressDisconnectNotice) {
        writeTerminal('\r\n[terminal disconnected]\r\n', true);
        setConnectionState('offline', 'Connection lost. Reconnecting...');
      }
      suppressDisconnectNotice = false;
      if (shouldReconnect && !reconnectTimer) {
        reconnecting = true;
        reconnectTimer = window.setTimeout(connectTerminal, 1200);
      }
    };
  }

  function restartTerminalConnection() {
    if (reconnectTimer) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    reconnecting = true;
    connectTerminal();
  }

  function sendControl(code, label) {
    if (!sendInput(code)) return;
    setConnectionState('online', `${label} sent.`);
    liveInput.focus();
  }

  function sendQuickInput() {
    const value = liveInput.value;
    if (!value) return;
    sendInput(value);
    sendInput('\n');
    if (!quickInputHistory.length || quickInputHistory[quickInputHistory.length - 1] !== value) {
      quickInputHistory.push(value);
      if (quickInputHistory.length > 100) quickInputHistory.shift();
    }
    quickInputHistoryIndex = quickInputHistory.length;
    liveInput.value = '';
    liveInput.focus();
  }

  async function initializeSession() {
    try {
      const session = await checkSession();
      if (session.authenticated) {
        shouldReconnect = true;
        terminalUser.textContent = session.terminalUser || 'unknown';
        loginOverlay.classList.add('unlocked');
        connectTerminal();
      }
    } catch (error) {
      loginStatusLog.textContent = error.message;
      loginStatusLog.className = 'diagnostics-log color-magenta font-mono';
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
      const session = await checkSession();
      shouldReconnect = true;
      terminalUser.textContent = session.terminalUser || 'unknown';
      loginOverlay.classList.add('unlocked');
      connectTerminal();
    } catch (error) {
      loginStatusLog.textContent = error.message;
      loginStatusLog.className = 'diagnostics-log color-magenta font-mono';
    }
  });

  logoutBtn.addEventListener('click', async () => {
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
    shouldReconnect = false;
    reconnecting = false;
    if (reconnectTimer) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (socket) {
      suppressDisconnectNotice = true;
      socket.close();
    }
    liveInput.value = '';
    setConnectionState('offline', 'Logged out.');
    loginOverlay.classList.remove('unlocked');
  });

  terminal.onData((data) => {
    sendInput(data);
  });

  terminalViewport.addEventListener('click', () => {
    terminal.focus();
  });

  terminal.onResize(() => {
    sendResize();
  });

  setTimeout(() => {
    const viewport = terminal.element?.querySelector('.xterm-viewport');
    if (viewport) {
      viewport.addEventListener('scroll', refreshFollowState, { passive: true });
    }
  }, 0);

  liveInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      sendQuickInput();
      event.preventDefault();
      return;
    }
    if (event.key === 'ArrowUp') {
      if (!quickInputHistory.length) return;
      quickInputHistoryIndex = Math.max(0, quickInputHistoryIndex - 1);
      liveInput.value = quickInputHistory[quickInputHistoryIndex] || '';
      requestAnimationFrame(() => liveInput.setSelectionRange(liveInput.value.length, liveInput.value.length));
      event.preventDefault();
      return;
    }
    if (event.key === 'ArrowDown') {
      if (!quickInputHistory.length) return;
      quickInputHistoryIndex = Math.min(quickInputHistory.length, quickInputHistoryIndex + 1);
      liveInput.value = quickInputHistory[quickInputHistoryIndex] || '';
      requestAnimationFrame(() => liveInput.setSelectionRange(liveInput.value.length, liveInput.value.length));
      event.preventDefault();
    }
  });

  sendBtn.addEventListener('click', sendQuickInput);
  restartBtn.addEventListener('click', () => {
    setConnectionState('connecting', 'Reattaching to the persistent shell...');
    restartTerminalConnection();
  });
  ctrlCBtn.addEventListener('click', () => sendControl('\u0003', 'Ctrl+C'));
  ctrlDBtn.addEventListener('click', () => sendControl('\u0004', 'Ctrl+D'));
  ctrlLBtn.addEventListener('click', () => sendControl('\u000c', 'Ctrl+L'));
  upBtn.addEventListener('click', () => sendControl('\u001b[A', 'Up Arrow'));
  ctrlRBtn.addEventListener('click', () => sendControl('\u0012', 'Ctrl+R'));

  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      sendResize();
    }, 180);
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && shouldReconnect && (!socket || socket.readyState !== WebSocket.OPEN)) connectTerminal();
  });

  loadAuthConfig().catch((error) => {
    loginStatusLog.textContent = error.message;
    loginStatusLog.className = 'diagnostics-log color-magenta font-mono';
  });
  initializeSession();
});
