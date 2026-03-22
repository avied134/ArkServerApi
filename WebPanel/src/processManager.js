/**
 * Process Manager
 * Handles starting, stopping, and monitoring ARK server processes
 */

const { exec, spawn } = require('child_process');
const path = require('path');
const os = require('os');

const processes = new Map(); // id -> { process, startTime }

function isWindows() {
  return os.platform() === 'win32';
}

function startServer(serverConfig) {
  return new Promise((resolve, reject) => {
    if (processes.has(serverConfig.id)) {
      return reject(new Error('Server is already running'));
    }

    const { executable, args } = serverConfig.process;

    let proc;
    if (isWindows()) {
      proc = spawn(executable, args.split(' '), {
        detached: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: false
      });
    } else {
      // Linux fallback (for dev/testing)
      proc = spawn('echo', ['[Simulated] Server started: ' + serverConfig.name], {
        stdio: ['ignore', 'pipe', 'pipe']
      });
    }

    proc.on('error', (err) => {
      processes.delete(serverConfig.id);
      reject(err);
    });

    proc.on('exit', (code) => {
      processes.delete(serverConfig.id);
    });

    processes.set(serverConfig.id, {
      process: proc,
      startTime: new Date()
    });

    resolve({ message: `Server ${serverConfig.name} started`, pid: proc.pid });
  });
}

function stopServer(serverId) {
  return new Promise((resolve, reject) => {
    const entry = processes.get(serverId);
    if (!entry) {
      return reject(new Error('Server is not running (not tracked by panel)'));
    }

    const proc = entry.process;
    if (isWindows()) {
      exec(`taskkill /PID ${proc.pid} /T /F`, (err) => {
        processes.delete(serverId);
        if (err) return reject(err);
        resolve({ message: 'Server stopped' });
      });
    } else {
      try {
        process.kill(proc.pid, 'SIGTERM');
        processes.delete(serverId);
        resolve({ message: 'Server stopped' });
      } catch (e) {
        processes.delete(serverId);
        reject(e);
      }
    }
  });
}

async function restartServer(serverConfig) {
  try {
    await stopServer(serverConfig.id);
    await new Promise(r => setTimeout(r, 3000));
  } catch (_) {
    // OK if not running
  }
  return startServer(serverConfig);
}

function isRunning(serverId) {
  return processes.has(serverId);
}

function getUptime(serverId) {
  const entry = processes.get(serverId);
  if (!entry) return null;
  const ms = Date.now() - entry.startTime.getTime();
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return `${h}h ${m}m`;
}

// Check if a process is actually running by port (for externally started servers)
function checkPortInUse(port) {
  return new Promise((resolve) => {
    const cmd = isWindows()
      ? `netstat -ano | findstr :${port}`
      : `ss -tlnp | grep :${port}`;
    exec(cmd, (err, stdout) => {
      resolve(!!stdout && stdout.trim().length > 0);
    });
  });
}

module.exports = { startServer, stopServer, restartServer, isRunning, getUptime, checkPortInUse };
