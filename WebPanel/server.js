/**
 * ARK Cluster Web Control Panel
 * Main server entry point
 */

const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const basicAuth = require('basic-auth');
const path = require('path');
const fs = require('fs');

const rcon = require('./src/rcon');
const pm = require('./src/processManager');
const logWatcher = require('./src/logWatcher');

// Load config
const configPath = path.join(__dirname, 'config.json');
if (!fs.existsSync(configPath)) {
  console.error('[ERROR] config.json not found! Copy config.example.json to config.json and edit it.');
  process.exit(1);
}
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Auth middleware
function auth(req, res, next) {
  const credentials = basicAuth(req);
  if (!credentials ||
      credentials.name !== config.webPanel.username ||
      credentials.pass !== config.webPanel.password) {
    res.set('WWW-Authenticate', 'Basic realm="ARK Panel"');
    return res.status(401).send('Unauthorized');
  }
  next();
}
app.use('/api', auth);

// Helper: get server config by id
function getServer(id) {
  return config.servers.find(s => s.id === id);
}

// ─── API Routes ────────────────────────────────────────────────────────────────

// GET /api/servers — list all servers with status
app.get('/api/servers', async (req, res) => {
  const result = await Promise.all(config.servers.map(async (s) => {
    const running = pm.isRunning(s.id);
    let rconOnline = false;
    if (s.rcon) {
      try {
        await rcon.sendCommand(s.rcon.host, s.rcon.port, s.rcon.password, 'listplayers', 2000);
        rconOnline = true;
      } catch (_) {}
    }
    return {
      id: s.id,
      name: s.name,
      nameHe: s.nameHe || s.name,
      map: s.map,
      running,
      rconOnline,
      uptime: pm.getUptime(s.id)
    };
  }));
  res.json(result);
});

// POST /api/servers/:id/start
app.post('/api/servers/:id/start', async (req, res) => {
  const server = getServer(req.params.id);
  if (!server) return res.status(404).json({ error: 'Server not found' });
  try {
    const result = await pm.startServer(server);
    if (server.logFile) logWatcher.watchLog(server.id, server.logFile);
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/servers/:id/stop
app.post('/api/servers/:id/stop', async (req, res) => {
  const server = getServer(req.params.id);
  if (!server) return res.status(404).json({ error: 'Server not found' });
  try {
    // Try RCON saveworld first
    if (server.rcon) {
      try { await rcon.sendCommand(server.rcon.host, server.rcon.port, server.rcon.password, 'saveworld'); } catch (_) {}
    }
    const result = await pm.stopServer(server.id);
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/servers/:id/restart
app.post('/api/servers/:id/restart', async (req, res) => {
  const server = getServer(req.params.id);
  if (!server) return res.status(404).json({ error: 'Server not found' });
  try {
    if (server.rcon) {
      try { await rcon.sendCommand(server.rcon.host, server.rcon.port, server.rcon.password, 'saveworld'); } catch (_) {}
    }
    const result = await pm.restartServer(server);
    if (server.logFile) logWatcher.watchLog(server.id, server.logFile);
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/servers/:id/rcon  { command: "..." }
app.post('/api/servers/:id/rcon', async (req, res) => {
  const server = getServer(req.params.id);
  if (!server) return res.status(404).json({ error: 'Server not found' });
  if (!server.rcon) return res.status(400).json({ error: 'RCON not configured for this server' });
  const { command } = req.body;
  if (!command) return res.status(400).json({ error: 'No command provided' });
  try {
    const output = await rcon.sendCommand(server.rcon.host, server.rcon.port, server.rcon.password, command);
    res.json({ output });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/servers/:id/broadcast  { message: "..." }
app.post('/api/servers/:id/broadcast', async (req, res) => {
  const server = getServer(req.params.id);
  if (!server) return res.status(404).json({ error: 'Server not found' });
  if (!server.rcon) return res.status(400).json({ error: 'RCON not configured' });
  const { message } = req.body;
  if (!message) return res.status(400).json({ error: 'No message provided' });
  try {
    const output = await rcon.sendCommand(server.rcon.host, server.rcon.port, server.rcon.password, `broadcast ${message}`);
    res.json({ output });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/servers/:id/logs?lines=100
app.get('/api/servers/:id/logs', (req, res) => {
  const server = getServer(req.params.id);
  if (!server) return res.status(404).json({ error: 'Server not found' });
  const n = parseInt(req.query.lines) || 100;
  const lines = logWatcher.getLastLines(server.logFile, n);
  res.json({ lines });
});

// POST /api/broadcast-all  { message: "..." }  — broadcast to all running servers
app.post('/api/broadcast-all', async (req, res) => {
  const { message } = req.body;
  if (!message) return res.status(400).json({ error: 'No message provided' });
  const results = await Promise.all(
    config.servers
      .filter(s => s.rcon)
      .map(async (s) => {
        try {
          await rcon.sendCommand(s.rcon.host, s.rcon.port, s.rcon.password, `broadcast ${message}`);
          return { id: s.id, name: s.name, ok: true };
        } catch (e) {
          return { id: s.id, name: s.name, ok: false, error: e.message };
        }
      })
  );
  res.json({ results });
});

// GET /api/config — return server list metadata (no secrets)
app.get('/api/config', (req, res) => {
  res.json({
    servers: config.servers.map(s => ({
      id: s.id,
      name: s.name,
      nameHe: s.nameHe || s.name,
      map: s.map
    }))
  });
});

// ─── WebSocket ─────────────────────────────────────────────────────────────────

const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/ws' });

wss.on('connection', (ws, req) => {
  // Basic auth check on WS upgrade
  const authHeader = req.headers['authorization'];
  if (!authHeader) {
    ws.close(1008, 'Unauthorized');
    return;
  }
  const [type, encoded] = authHeader.split(' ');
  if (type !== 'Basic') { ws.close(1008, 'Unauthorized'); return; }
  const [name, pass] = Buffer.from(encoded, 'base64').toString().split(':');
  if (name !== config.webPanel.username || pass !== config.webPanel.password) {
    ws.close(1008, 'Unauthorized');
    return;
  }

  const subscribed = new Set();

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === 'subscribe' && msg.serverId) {
        subscribed.add(msg.serverId);
        logWatcher.subscribe(msg.serverId, ws);
        const server = getServer(msg.serverId);
        if (server && server.logFile) {
          logWatcher.watchLog(msg.serverId, server.logFile);
        }
      }
      if (msg.type === 'unsubscribe' && msg.serverId) {
        subscribed.delete(msg.serverId);
        logWatcher.unsubscribe(msg.serverId, ws);
      }
    } catch (_) {}
  });

  ws.on('close', () => {
    for (const id of subscribed) logWatcher.unsubscribe(id, ws);
  });

  // Send ping every 30s to keep connection alive
  const pingInterval = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'ping' }));
    }
  }, 30000);

  ws.on('close', () => clearInterval(pingInterval));
});

// ─── Start ─────────────────────────────────────────────────────────────────────

const PORT = config.webPanel.port || 8080;
server.listen(PORT, () => {
  console.log(`\n╔══════════════════════════════════════╗`);
  console.log(`║   ARK Web Control Panel Running       ║`);
  console.log(`║   http://localhost:${PORT}               ║`);
  console.log(`╚══════════════════════════════════════╝\n`);
  console.log(`Username: ${config.webPanel.username}`);
  console.log(`Password: [hidden]\n`);
});
