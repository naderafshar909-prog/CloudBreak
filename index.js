import { connect } from 'cloudflare:sockets';

const UUID = '7b5a2d3c-1e4f-4b8a-9c0d-1e2f3a4b5c6d'.replace(/-/g, '').toLowerCase();
const ENABLE_UDP_DNS = true;
const DOH_URL = 'https://cloudflare-dns.com/dns-query';

function parseVless(buf) {
  if (buf.length < 24 || buf[0] !== 0) return null;
  let hex = '';
  for (let k = 1; k < 17; k++) hex += buf[k].toString(16).padStart(2, '0');
  if (hex !== UUID) return null;
  let i = 18 + buf[17];
  if (buf.length < i + 4) return null;
  const cmd = buf[i++];
  const port = (buf[i] << 8) | buf[i + 1]; i += 2;
  const atype = buf[i++];
  let host;
  if (atype === 1) {
    if (buf.length < i + 4) return null;
    host = buf.slice(i, i + 4).join('.'); i += 4;
  } else if (atype === 2) {
    const len = buf[i++];
    if (!len || buf.length < i + len) return null;
    host = new TextDecoder().decode(buf.subarray(i, i + len)); i += len;
  } else if (atype === 3) {
    if (buf.length < i + 16) return null;
    const g = [];
    for (let k = 0; k < 16; k += 2) g.push(((buf[i + k] << 8) | buf[i + k + 1]).toString(16));
    host = g.join(':'); i += 16;
  } else return null;
  return { cmd, port, host, offset: i, version: buf[0] };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/selftest') {
      const k = (url.searchParams.get('k') || '').replace(/-/g, '').toLowerCase();
      if (k !== UUID) return new Response('Not found', { status: 404 });
      const t = (url.searchParams.get('t') || '').split(':');
      try {
        const s = connect({ hostname: t[0], port: Number(t[1]) });
        await s.opened;
        s.close();
        return new Response('OK ' + t.join(':'));
      } catch (e) {
        return new Response('FAIL ' + t.join(':') + ' ' + e, { status: 502 });
      }
    }

    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
      return new Response('Not found', { status: 404 });
    }

    const [client, server] = Object.values(new WebSocketPair());
    server.binaryType = 'arraybuffer';
    server.accept();

    let mode = null;
    let version = 0;
    let remote = null;
    let writer = null;
    let udpBuf = new Uint8Array(0);
    let udpHeaderSent = false;
    let chain = Promise.resolve();

    const closeAll = () => {
      try { server.close(); } catch {}
      try { remote && remote.close(); } catch {}
    };

    const pump = async (header) => {
      const reader = remote.readable.getReader();
      let first = true;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (first) {
            const out = new Uint8Array(header.length + value.length);
            out.set(header);
            out.set(value, header.length);
            server.send(out);
            first = false;
          } else {
            server.send(value);
          }
        }
        if (first) server.send(header);
      } catch (e) {
        console.log('pump error', String(e));
      }
      closeAll();
    };

    const udpFeed = async (chunk) => {
      const merged = new Uint8Array(udpBuf.length + chunk.length);
      merged.set(udpBuf);
      merged.set(chunk, udpBuf.length);
      let pos = 0;
      while (merged.length - pos >= 2) {
        const len = (merged[pos] << 8) | merged[pos + 1];
        if (merged.length - pos - 2 < len) break;
        const q = merged.slice(pos + 2, pos + 2 + len);
        pos += 2 + len;
        const r = await fetch(DOH_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/dns-message', accept: 'application/dns-message' },
          body: q,
        });
        const a = new Uint8Array(await r.arrayBuffer());
        const hdr = udpHeaderSent ? 0 : 2;
        const out = new Uint8Array(hdr + 2 + a.length);
        if (hdr) { out[0] = version; out[1] = 0; udpHeaderSent = true; }
        out[hdr] = a.length >> 8;
        out[hdr + 1] = a.length & 255;
        out.set(a, hdr + 2);
        server.send(out);
      }
      udpBuf = merged.slice(pos);
    };

    server.addEventListener('message', (event) => {
      chain = chain.then(async () => {
        const data = new Uint8Array(event.data);

        if (mode === null) {
          const h = parseVless(data);
          if (!h) { closeAll(); return; }
          version = h.version;
          const rest = data.subarray(h.offset);

          if (h.cmd === 1) {
            mode = 'tcp';
            remote = connect({ hostname: h.host, port: h.port });
            remote.opened.catch((e) => {
              console.log('connect failed', h.host, h.port, String(e));
              closeAll();
            });
            writer = remote.writable.getWriter();
            pump(new Uint8Array([version, 0]));
            if (rest.length) await writer.write(rest);
            return;
          }

          if (h.cmd === 2 && h.port === 53 && ENABLE_UDP_DNS) {
            mode = 'udp';
            if (rest.length) await udpFeed(rest);
            return;
          }

          console.log('unsupported cmd/port', h.cmd, h.port);
          closeAll();
          return;
        }

        if (mode === 'tcp') await writer.write(data);
        else await udpFeed(data);
      }).catch((e) => {
        console.log('error', String(e));
        closeAll();
      });
    });

    server.addEventListener('close', closeAll);
    server.addEventListener('error', closeAll);

    return new Response(null, { status: 101, webSocket: client });
  },
};
