import { connect } from 'cloudflare:sockets';

const UUID = '7b5a2d3c-1e4f-4b8a-9c0d-1e2f3a4b5c6d';

export default {
  async fetch(request) {
    const upgrade = (request.headers.get('Upgrade') || '').toLowerCase();
    if (upgrade !== 'websocket') {
      return new Response('CloudBreak is running', { status: 200 });
    }

    const [client, server] = Object.values(new WebSocketPair());
    server.accept();

    let writer = null;
    let reader = null;
    let handshaked = false;

    const closeAll = () => {
      try { server.close(); } catch (e) {}
      try { if (writer) writer.close(); } catch (e) {}
    };

    server.addEventListener('message', async (event) => {
      try {
        const data = new Uint8Array(event.data);

        if (!handshaked) {
          if (data[0] !== 0) { closeAll(); return; }

          const id = [...data.slice(1, 17)].map(b => b.toString(16).padStart(2, '0')).join('');
          if (id !== UUID.replace(/-/g, '').toLowerCase()) { closeAll(); return; }

          let i = 17;
          const optLen = data[i++];
          i += optLen;
          const cmd = data[i++];
          const port = (data[i] << 8) | data[i + 1];
          i += 2;
          const atype = data[i++];

          let host = '';
          if (atype === 1) {
            host = [...data.slice(i, i + 4)].join('.');
            i += 4;
          } else if (atype === 2) {
            host = [...data.slice(i, i + 16)].map(b => b.toString(16).padStart(2, '0')).join(':');
            i += 16;
          } else if (atype === 3) {
            const len = data[i++];
            host = new TextDecoder().decode(data.slice(i, i + len));
            i += len;
          } else { closeAll(); return; }

          handshaked = true;

          server.send(new Uint8Array([0, 0]).buffer);

          if (cmd !== 1) { closeAll(); return; }

          const remote = connect({ hostname: host, port: port });
          writer = remote.writable.getWriter();
          reader = remote.readable.getReader();

          const rest = data.slice(i);
          if (rest.length) await writer.write(rest);

          (async () => {
            try {
              while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                server.send(value);
              }
            } catch (e) {}
            closeAll();
          })();

          return;
        }

        if (writer) await writer.write(data);
      } catch (e) {
        closeAll();
      }
    });

    server.addEventListener('close', closeAll);
    server.addEventListener('error', closeAll);

    return new Response(null, { status: 101, webSocket: client });
  }
};
