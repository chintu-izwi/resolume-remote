import crypto from 'node:crypto';
import net from 'node:net';
import { EventEmitter } from 'node:events';

const MAX_MESSAGE = 16e6;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

export class WsPeer extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.closed = false;
    this.fragOpcode = null;
    this.fragChunks = [];
    this.lastSeen = Date.now();

    socket.on('data', (chunk) => {
      this.lastSeen = Date.now();
      this.#onData(chunk);
    });
    socket.on('close', () => {
      if (!this.closed) {
        this.closed = true;
        this.emit('close');
      }
    });
    // A dropped phone must not crash the server; 'close' always follows.
    socket.on('error', () => socket.destroy());
  }

  sendText(str) {
    if (this.closed || this.socket.destroyed) return;
    this.socket.write(encodeFrame(0x1, Buffer.from(str, 'utf8')));
  }

  ping() {
    if (this.closed || this.socket.destroyed) return;
    this.socket.write(encodeFrame(0x9, Buffer.alloc(0)));
  }

  sendJson(obj) {
    this.sendText(JSON.stringify(obj));
  }

  sendBinary(buf) {
    if (this.closed || this.socket.destroyed) return;
    this.socket.write(encodeFrame(0x2, Buffer.isBuffer(buf) ? buf : Buffer.from(buf)));
  }

  close(code = 1000) {
    if (this.closed) return;
    this.closed = true;
    const b = Buffer.allocUnsafe(2);
    b.writeUInt16BE(code, 0);
    try {
      this.socket.end(encodeFrame(0x8, b));
    } catch {
      this.socket.destroy();
    }
  }

  #onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        payloadLen = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }

      if (payloadLen > MAX_MESSAGE) { this.socket.destroy(); return; }
      const maskLen = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLen + payloadLen) return;

      const maskKey = masked ? this.buffer.subarray(offset, offset + 4) : null;
      offset += maskLen;
      let payload = Buffer.from(this.buffer.subarray(offset, offset + payloadLen));
      this.buffer = this.buffer.subarray(offset + payloadLen);

      if (masked && maskKey) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= maskKey[i & 3];
        }
      }

      if (opcode === 0x8) {
        this.close();
        this.emit('close');
        return;
      }
      if (opcode === 0x9) {
        if (!this.closed && !this.socket.destroyed) {
          this.socket.write(encodeFrame(0xA, payload));
        }
        continue;
      }
      if (opcode === 0xA) continue;

      if (opcode === 0x0) {
        if (this.fragOpcode === null) continue;
        this.fragChunks.push(payload);
        this.fragSize += payload.length;
        if (this.fragSize > MAX_MESSAGE) { this.socket.destroy(); return; }
        if (fin) {
          const full = Buffer.concat(this.fragChunks);
          const op = this.fragOpcode;
          this.fragOpcode = null;
          this.fragChunks = [];
          this.#dispatch(op, full);
        }
      } else if (!fin) {
        this.fragOpcode = opcode;
        this.fragChunks = [payload];
        this.fragSize = payload.length;
      } else {
        this.#dispatch(opcode, payload);
      }
    }
  }

  #dispatch(opcode, payload) {
    if (opcode === 0x1) {
      this.emit('message', payload.toString('utf8'), false);
    } else if (opcode === 0x2) {
      this.emit('message', payload, true);
    }
  }
}

// A web page from the internet, open in some browser here, must not be able to reach the wall.
// Our own page comes from the address it connects to; a program sends no Origin.
// The address itself must be a number or a name of this network, not a borrowed internet name.
export function allowed({ origin, host = '' }) {
  const name = host.replace(/:\d+$/, '').toLowerCase();
  const local = net.isIP(name.replace(/^\[|\]$/g, '')) || !name.includes('.') || /\.(local|lan|home|home\.arpa)$/.test(name);
  if (!local) return false;
  if (!origin) return true;
  try { return new URL(origin).host === new URL(`http://${host}`).host; } catch { return false; }
}

export function attachWebSocketServer(httpServer, onClient) {
  const clients = new Set();

  // A phone that leaves the Wi-Fi says nothing. Notice it within seconds, so what it held can be let go.
  setInterval(() => {
    for (const c of clients) {
      if (Date.now() - c.lastSeen > 6000) c.socket.destroy();
      else c.ping();
    }
  }, 1000).unref();

  httpServer.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    socket.on('error', () => socket.destroy());
    if (!key || !allowed(req.headers)) {
      socket.destroy();
      return;
    }
    const accept = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n')
    );

    const peer = new WsPeer(socket);
    clients.add(peer);
    peer.on('close', () => clients.delete(peer));
    onClient(peer, req);
  });

  return {
    clients,
    broadcastJson(obj) {
      const text = JSON.stringify(obj);
      for (const c of clients) c.sendText(text);
    },
    broadcastText(str) {
      for (const c of clients) c.sendText(str);
    },
  };
}
