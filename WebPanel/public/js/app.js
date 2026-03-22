/* ARK Web Control Panel - Frontend App */

// ── State ──────────────────────────────────────────────────────
let lang = localStorage.getItem('lang') || 'he';
let auth = { user: '', pass: '' };
let servers = [];
let currentServer = null;
let ws = null;
let followLog = true;
let refreshTimer = null;

// ── i18n ───────────────────────────────────────────────────────
function t(heText, enText) { return lang === 'he' ? heText : enText; }

function applyLang() {
  document.documentElement.lang = lang;
  document.body.classList.toggle('ltr', lang === 'en');
  document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr';
  document.getElementById('lang-btn').textContent = lang === 'he' ? 'EN' : 'עב';

  document.querySelectorAll('[data-he]').forEach(el => {
    const key = lang === 'he' ? 'he' : 'en';
    if (el.dataset[key]) el.textContent = el.dataset[key];
  });
  document.querySelectorAll('[data-he-placeholder]').forEach(el => {
    el.placeholder = lang === 'he' ? el.dataset.hePlaceholder : el.dataset.enPlaceholder;
  });
}

function toggleLang() {
  lang = lang === 'he' ? 'en' : 'he';
  localStorage.setItem('lang', lang);
  applyLang();
  renderServers();
}

// ── Auth ───────────────────────────────────────────────────────
function authHeader() {
  return 'Basic ' + btoa(auth.user + ':' + auth.pass);
}

async function doLogin() {
  auth.user = document.getElementById('login-user').value.trim();
  auth.pass = document.getElementById('login-pass').value;
  if (!auth.user || !auth.pass) return;

  try {
    const r = await fetch('/api/config', { headers: { Authorization: authHeader() } });
    if (r.status === 401) {
      document.getElementById('login-error').classList.remove('hidden');
      return;
    }
    document.getElementById('login-screen').classList.add('hidden');
    document.getElementById('app').classList.remove('hidden');
    applyLang();
    startApp();
  } catch (e) {
    showToast(t('שגיאת חיבור', 'Connection error'), 'error');
  }
}

function logout() {
  auth = { user: '', pass: '' };
  stopWs();
  clearInterval(refreshTimer);
  document.getElementById('app').classList.add('hidden');
  document.getElementById('login-screen').classList.remove('hidden');
  document.getElementById('login-pass').value = '';
}

// ── App Init ───────────────────────────────────────────────────
function startApp() {
  loadServers();
  refreshTimer = setInterval(loadServers, 15000);
}

async function loadServers() {
  try {
    const r = await fetch('/api/servers', { headers: { Authorization: authHeader() } });
    if (!r.ok) return;
    servers = await r.json();
    renderServers();
  } catch (_) {}
}

// ── Render ─────────────────────────────────────────────────────
function renderServers() {
  const grid = document.getElementById('servers-grid');
  if (!servers.length) {
    grid.innerHTML = `<div class="loading">${t('אין שרתים מוגדרים', 'No servers configured')}</div>`;
    return;
  }
  grid.innerHTML = servers.map(s => `
    <div class="server-card ${s.rconOnline ? 'online' : 'offline'}" onclick="openModal('${s.id}')">
      <div class="card-header">
        <div>
          <div class="card-name">${lang === 'he' && s.nameHe ? s.nameHe : s.name}</div>
          ${lang === 'he' && s.nameHe ? `<div class="card-name-he">${s.name}</div>` : ''}
        </div>
        <span class="status-badge ${s.rconOnline ? 'status-online' : 'status-offline'}">
          ${s.rconOnline ? t('פעיל', 'Online') : t('כבוי', 'Offline')}
        </span>
      </div>
      <div class="card-meta">
        <span>🗺 ${s.map}</span>
        ${s.uptime ? `<span>⏱ ${s.uptime}</span>` : ''}
      </div>
      <div class="card-actions" onclick="event.stopPropagation()">
        <button class="btn btn-sm btn-primary" onclick="quickAction('${s.id}','start')">${t('הפעל','Start')}</button>
        <button class="btn btn-sm btn-danger" onclick="quickAction('${s.id}','stop')">${t('כבה','Stop')}</button>
        <button class="btn btn-sm btn-outline" onclick="quickAction('${s.id}','restart')">${t('ריסטארט','Restart')}</button>
        <button class="btn btn-sm btn-outline" onclick="openModal('${s.id}');switchTab('console')">${t('קונסולה','Console')}</button>
      </div>
    </div>
  `).join('');
}

async function quickAction(id, action) {
  showToast(t(`שולח פקודה...`, `Sending command...`), '');
  try {
    const r = await fetch(`/api/servers/${id}/${action}`, {
      method: 'POST',
      headers: { Authorization: authHeader() }
    });
    const d = await r.json();
    showToast(d.message || d.error, r.ok ? 'success' : 'error');
    setTimeout(loadServers, 3000);
  } catch (e) {
    showToast(e.message, 'error');
  }
}

// ── Modal ──────────────────────────────────────────────────────
function openModal(id) {
  currentServer = servers.find(s => s.id === id);
  if (!currentServer) return;
  document.getElementById('modal-title').textContent = lang === 'he' && currentServer.nameHe ? currentServer.nameHe : currentServer.name;
  document.getElementById('modal-overlay').classList.remove('hidden');
  document.getElementById('rcon-output').innerHTML = '';
  switchTab('console');
  connectWs(id);
  loadLogs(id);
}

function closeModal(e) {
  if (e.target === document.getElementById('modal-overlay')) closeModalDirect();
}

function closeModalDirect() {
  document.getElementById('modal-overlay').classList.add('hidden');
  stopWs();
  currentServer = null;
}

function switchTab(name) {
  document.querySelectorAll('.tab-content').forEach(t => {
    t.classList.remove('active');
    t.classList.add('hidden');
  });
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.getElementById(`tab-${name}`).classList.remove('hidden');
  document.getElementById(`tab-${name}`).classList.add('active');
  document.querySelector(`[data-tab="${name}"]`).classList.add('active');
  applyLang();
}

// ── RCON ───────────────────────────────────────────────────────
async function sendRcon() {
  const input = document.getElementById('rcon-input');
  const cmd = input.value.trim();
  if (!cmd || !currentServer) return;
  input.value = '';
  appendRcon('> ' + cmd, 'cmd');
  try {
    const r = await fetch(`/api/servers/${currentServer.id}/rcon`, {
      method: 'POST',
      headers: { Authorization: authHeader(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: cmd })
    });
    const d = await r.json();
    appendRcon(d.output || d.error, r.ok ? 'resp' : 'err');
  } catch (e) {
    appendRcon(e.message, 'err');
  }
}

function quickCmd(cmd) {
  document.getElementById('rcon-input').value = cmd;
  sendRcon();
}

function quickRcon(prefix) {
  document.getElementById('rcon-input').value = prefix;
  document.getElementById('rcon-input').focus();
  switchTab('console');
}

function appendRcon(text, cls) {
  const out = document.getElementById('rcon-output');
  const line = document.createElement('div');
  line.className = `rcon-line ${cls}`;
  line.textContent = text;
  out.appendChild(line);
  out.scrollTop = out.scrollHeight;
}

// ── Logs ───────────────────────────────────────────────────────
async function loadLogs(id) {
  try {
    const r = await fetch(`/api/servers/${id}/logs?lines=150`, { headers: { Authorization: authHeader() } });
    const d = await r.json();
    const out = document.getElementById('log-output');
    out.innerHTML = '';
    for (const line of d.lines) appendLog(line);
  } catch (_) {}
}

function appendLog(line) {
  const out = document.getElementById('log-output');
  const el = document.createElement('span');
  el.className = 'log-line ' + getLogClass(line);
  el.textContent = line + '\n';
  out.appendChild(el);
  if (followLog) out.scrollTop = out.scrollHeight;
}

function getLogClass(line) {
  const l = line.toLowerCase();
  if (l.includes('error') || l.includes('fatal') || l.includes('crash')) return 'err';
  if (l.includes('warn') || l.includes('warning')) return 'warn';
  return 'info';
}

function clearLog() {
  document.getElementById('log-output').innerHTML = '';
}

function toggleFollow() {
  followLog = document.getElementById('log-follow').checked;
  if (followLog) {
    const out = document.getElementById('log-output');
    out.scrollTop = out.scrollHeight;
  }
}

// ── WebSocket ──────────────────────────────────────────────────
function connectWs(serverId) {
  stopWs();
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const wsUrl = `${proto}://${location.host}/ws`;
  const wsAuth = 'Basic ' + btoa(auth.user + ':' + auth.pass);

  try {
    ws = new WebSocket(wsUrl, [], { headers: { Authorization: wsAuth } });
  } catch (_) {
    // Some browsers don't support custom WS headers
    ws = new WebSocket(wsUrl + '?auth=' + encodeURIComponent(wsAuth));
  }

  ws.onopen = () => {
    ws.send(JSON.stringify({ type: 'subscribe', serverId }));
    setStatus(t('מחובר לשרת', 'Connected to server'));
  };

  ws.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.type === 'log' && msg.serverId === serverId) {
        appendLog(msg.line);
      }
    } catch (_) {}
  };

  ws.onclose = () => setStatus(t('מנותק', 'Disconnected'));
  ws.onerror = () => setStatus(t('שגיאת חיבור', 'Connection error'));
}

function stopWs() {
  if (ws) { ws.close(); ws = null; }
}

function setStatus(msg) {
  const el = document.getElementById('modal-status');
  if (el) el.textContent = msg;
}

// ── Broadcast All ──────────────────────────────────────────────
function showBroadcastAll() {
  document.getElementById('broadcast-panel').classList.remove('hidden');
  document.getElementById('broadcast-input').focus();
  applyLang();
}

function hideBroadcastAll() {
  document.getElementById('broadcast-panel').classList.add('hidden');
  document.getElementById('broadcast-input').value = '';
}

async function sendBroadcastAll() {
  const msg = document.getElementById('broadcast-input').value.trim();
  if (!msg) return;
  try {
    const r = await fetch('/api/broadcast-all', {
      method: 'POST',
      headers: { Authorization: authHeader(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: msg })
    });
    const d = await r.json();
    const ok = d.results.filter(x => x.ok).length;
    showToast(`${t('נשלח ל','Sent to ')} ${ok}/${d.results.length} ${t('שרתים','servers')}`, 'success');
    hideBroadcastAll();
  } catch (e) {
    showToast(e.message, 'error');
  }
}

// ── Single Broadcast ───────────────────────────────────────────
async function sendSingleBroadcast() {
  const msg = document.getElementById('single-broadcast').value.trim();
  if (!msg || !currentServer) return;
  try {
    const r = await fetch(`/api/servers/${currentServer.id}/broadcast`, {
      method: 'POST',
      headers: { Authorization: authHeader(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: msg })
    });
    const d = await r.json();
    showToast(d.output || d.error, r.ok ? 'success' : 'error');
    document.getElementById('single-broadcast').value = '';
  } catch (e) {
    showToast(e.message, 'error');
  }
}

// ── Server Action from Modal ───────────────────────────────────
async function serverAction(action) {
  if (!currentServer) return;
  await quickAction(currentServer.id, action);
}

// ── Toast ──────────────────────────────────────────────────────
let toastTimer = null;
function showToast(msg, type) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `toast ${type}`;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3000);
}

// ── Init ───────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  applyLang();

  // Login on Enter
  document.getElementById('login-pass').addEventListener('keydown', e => {
    if (e.key === 'Enter') doLogin();
  });
  document.getElementById('login-user').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('login-pass').focus();
  });
});
