/**
 * Source RCON Protocol Client
 * Used to send commands to ARK: Survival Evolved servers
 */

const net = require('net');

const PACKET_TYPE = {
  RESPONSE: 0,
  AUTH_RESPONSE: 2,
  COMMAND: 2,
  AUTH: 3
};

function buildPacket(id, type, body) {
  const bodyBuf = Buffer.from(body + '\x00\x00', 'utf8');
  const size = 4 + 4 + bodyBuf.length;
  const buf = Buffer.alloc(4 + size);
  buf.writeInt32LE(size, 0);
  buf.writeInt32LE(id, 4);
  buf.writeInt32LE(type, 8);
  bodyBuf.copy(buf, 12);
  return buf;
}

function parsePacket(data) {
  if (data.length < 12) return null;
  const size = data.readInt32LE(0);
  if (data.length < 4 + size) return null;
  return {
    size,
    id: data.readInt32LE(4),
    type: data.readInt32LE(8),
    body: data.slice(12, 4 + size - 2).toString('utf8')
  };
}

function sendCommand(host, port, password, command, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const client = new net.Socket();
    let buffer = Buffer.alloc(0);
    let authenticated = false;
    let timer;

    const cleanup = () => {
      clearTimeout(timer);
      client.destroy();
    };

    timer = setTimeout(() => {
      cleanup();
      reject(new Error('RCON timeout'));
    }, timeout);

    client.connect(port, host, () => {
      client.write(buildPacket(1, PACKET_TYPE.AUTH, password));
    });

    client.on('data', (data) => {
      buffer = Buffer.concat([buffer, data]);
      let packet;
      while ((packet = parsePacket(buffer)) !== null) {
        buffer = buffer.slice(4 + packet.size);

        if (!authenticated) {
          if (packet.id === -1) {
            cleanup();
            return reject(new Error('RCON authentication failed'));
          }
          authenticated = true;
          client.write(buildPacket(2, PACKET_TYPE.COMMAND, command));
        } else {
          cleanup();
          resolve(packet.body || '(no output)');
        }
      }
    });

    client.on('error', (err) => {
      cleanup();
      reject(err);
    });

    client.on('close', () => {
      if (!authenticated) {
        clearTimeout(timer);
        reject(new Error('Connection closed before auth'));
      }
    });
  });
}

module.exports = { sendCommand };
