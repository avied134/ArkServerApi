/**
 * Log Watcher
 * Watches ARK server log files and streams new lines to WebSocket clients
 */

const fs = require('fs');
const path = require('path');

const watchers = new Map(); // serverId -> watcher
const subscribers = new Map(); // serverId -> Set of ws clients

function subscribe(serverId, ws) {
  if (!subscribers.has(serverId)) {
    subscribers.set(serverId, new Set());
  }
  subscribers.get(serverId).add(ws);
}

function unsubscribe(serverId, ws) {
  const subs = subscribers.get(serverId);
  if (subs) subs.delete(ws);
}

function broadcast(serverId, line) {
  const subs = subscribers.get(serverId);
  if (!subs) return;
  const msg = JSON.stringify({ type: 'log', serverId, line });
  for (const ws of subs) {
    try {
      if (ws.readyState === 1) ws.send(msg);
    } catch (_) {}
  }
}

function watchLog(serverId, logFile) {
  if (watchers.has(serverId)) return;
  if (!logFile || !fs.existsSync(logFile)) return;

  let size = fs.statSync(logFile).size;

  const watcher = fs.watch(logFile, () => {
    try {
      const stat = fs.statSync(logFile);
      if (stat.size <= size) return;

      const stream = fs.createReadStream(logFile, { start: size, end: stat.size });
      size = stat.size;

      let buf = '';
      stream.on('data', chunk => { buf += chunk.toString(); });
      stream.on('end', () => {
        const lines = buf.split('\n').filter(l => l.trim());
        for (const line of lines) broadcast(serverId, line);
      });
    } catch (_) {}
  });

  watchers.set(serverId, watcher);
}

function stopWatch(serverId) {
  const w = watchers.get(serverId);
  if (w) { w.close(); watchers.delete(serverId); }
}

function getLastLines(logFile, n = 100) {
  if (!logFile || !fs.existsSync(logFile)) return [];
  try {
    const content = fs.readFileSync(logFile, 'utf8');
    const lines = content.split('\n').filter(l => l.trim());
    return lines.slice(-n);
  } catch (_) {
    return [];
  }
}

module.exports = { watchLog, stopWatch, subscribe, unsubscribe, getLastLines };
