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
  const refreshFilesBtn = byId('refresh-files-btn');
  const upDirBtn = byId('up-dir-btn');
  const openRootBtn = byId('open-root-btn');
  const fileUploadInput = byId('file-upload-input');
  const filesStatusLog = byId('files-status-log');
  const filesRootDisplay = byId('files-root-display');
  const filesRootLabel = byId('files-root-label');
  const filesCurrentLabel = byId('files-current-label');
  const filesBreadcrumb = byId('files-breadcrumb');
  const fileTableBody = byId('file-table-body');
  const dirCount = byId('dir-count');
  const fileCount = byId('file-count');

  let currentDir = null;
  let parentDir = null;
  let rootDir = null;

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / (1024 ** index)).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
  }

  function setStatus(message, tone = 'color-cyan') {
    filesStatusLog.textContent = message;
    filesStatusLog.className = `files-status font-mono ${tone}`;
  }

  async function checkSession() {
    const res = await fetch('/api/session', { credentials: 'same-origin' });
    return res.json();
  }

  async function fetchDirectory(targetDir) {
    const search = new URLSearchParams();
    if (targetDir) search.set('dir', targetDir);
    const res = await fetch(`/api/files/list?${search.toString()}`, { credentials: 'same-origin' });
    const payload = await res.json();
    if (!res.ok || !payload.success) throw new Error(payload.error || 'Failed to load directory.');
    return payload;
  }

  function renderEntries(entries) {
    if (!entries.length) {
      fileTableBody.innerHTML = '<tr><td colspan="5" class="file-empty-state">This directory is empty.</td></tr>';
      dirCount.textContent = '0';
      fileCount.textContent = '0';
      return;
    }

    let directories = 0;
    let files = 0;
    fileTableBody.innerHTML = '';

    for (const entry of entries) {
      if (entry.isDirectory) directories += 1;
      else files += 1;

      const row = document.createElement('tr');
      row.className = 'file-entry-row';
      row.innerHTML = `
        <td><div class="file-entry-name"><span>${entry.isDirectory ? 'DIR' : 'FILE'}</span><span class="${entry.isDirectory ? 'color-green' : 'color-cyan'}">${entry.name}</span></div></td>
        <td><span class="file-kind-pill ${entry.isDirectory ? 'directory' : 'file'}">${entry.isDirectory ? 'DIRECTORY' : 'FILE'}</span></td>
        <td>${entry.isDirectory ? '--' : formatBytes(entry.size)}</td>
        <td>${new Date(entry.mtime).toLocaleString()}</td>
        <td class="file-actions-cell"><div class="file-inline-actions"></div></td>
      `;

      if (entry.isDirectory) {
        row.addEventListener('click', () => loadDirectory(entry.path));
      } else {
        const actions = row.querySelector('.file-inline-actions');
        const downloadButton = document.createElement('button');
        downloadButton.className = 'hud-btn nav-btn font-mono';
        downloadButton.textContent = 'DOWNLOAD';
        downloadButton.addEventListener('click', (event) => {
          event.stopPropagation();
          window.location.href = `/api/files/download?path=${encodeURIComponent(entry.path)}`;
        });
        actions.appendChild(downloadButton);
      }

      fileTableBody.appendChild(row);
    }

    dirCount.textContent = String(directories);
    fileCount.textContent = String(files);
  }

  async function loadDirectory(targetDir = currentDir) {
    setStatus('Loading directory listing...');
    try {
      const payload = await fetchDirectory(targetDir);
      currentDir = payload.currentDir;
      parentDir = payload.parentDir;
      rootDir = payload.root;
      filesRootDisplay.textContent = payload.rootLabel;
      filesRootLabel.textContent = payload.rootLabel;
      filesCurrentLabel.textContent = payload.currentDirLabel;
      filesBreadcrumb.textContent = payload.currentDirLabel;
      upDirBtn.disabled = !parentDir;
      renderEntries(payload.entries);
      setStatus(`Loaded ${payload.entries.length} entries from ${payload.currentDirLabel}.`, 'color-green');
    } catch (error) {
      fileTableBody.innerHTML = `<tr><td colspan="5" class="file-empty-state color-magenta">${error.message}</td></tr>`;
      setStatus(error.message, 'color-magenta');
    }
  }

  async function initializeSession() {
    try {
      const session = await checkSession();
      if (!session.authenticated) return;
      loginOverlay.classList.add('unlocked');
      rootDir = session.filesRoot;
      filesRootDisplay.textContent = session.filesRootLabel || '~';
      filesRootLabel.textContent = session.filesRootLabel || '~';
      await loadDirectory(session.filesRoot);
    } catch (error) {
      loginStatusLog.textContent = error.message;
      loginStatusLog.className = 'diagnostics-log color-magenta font-mono';
    }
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

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    loginStatusLog.textContent = 'Validating credentials...';
    loginStatusLog.className = 'diagnostics-log color-cyan font-mono';
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          username: operatorIdInput.value.trim(),
          password: decryptKeyInput.value,
          totpCode: totpCodeInput.value.trim()
        })
      });
      const payload = await res.json();
      if (!res.ok || !payload.success) throw new Error(payload.error || 'Authentication failed.');
      loginStatusLog.textContent = `Access granted. Welcome ${payload.username}.`;
      loginStatusLog.className = 'diagnostics-log color-green font-mono';
      loginOverlay.classList.add('unlocked');
      await initializeSession();
    } catch (error) {
      loginStatusLog.textContent = error.message;
      loginStatusLog.className = 'diagnostics-log color-magenta font-mono';
    }
  });

  logoutBtn.addEventListener('click', async () => {
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
    loginOverlay.classList.remove('unlocked');
    setStatus('Session closed.', 'color-amber');
  });

  refreshFilesBtn.addEventListener('click', () => {
    if (currentDir) loadDirectory(currentDir);
  });

  upDirBtn.addEventListener('click', () => {
    if (parentDir) loadDirectory(parentDir);
  });

  openRootBtn.addEventListener('click', () => {
    if (rootDir) loadDirectory(rootDir);
  });

  fileUploadInput.addEventListener('change', async () => {
    const [file] = fileUploadInput.files || [];
    if (!file || !currentDir) return;
    const formData = new FormData();
    formData.append('file', file);
    setStatus(`Uploading ${file.name}...`);
    try {
      const res = await fetch(`/api/files/upload?dir=${encodeURIComponent(currentDir)}`, {
        method: 'POST',
        body: formData,
        credentials: 'same-origin'
      });
      const payload = await res.json();
      if (!res.ok || !payload.success) throw new Error(payload.error || 'Upload failed.');
      setStatus(`Uploaded ${payload.file.name}.`, 'color-green');
      fileUploadInput.value = '';
      await loadDirectory(currentDir);
    } catch (error) {
      setStatus(error.message, 'color-magenta');
    }
  });

  loadAuthConfig().catch((error) => {
    loginStatusLog.textContent = error.message;
    loginStatusLog.className = 'diagnostics-log color-magenta font-mono';
  });
  initializeSession();
});
