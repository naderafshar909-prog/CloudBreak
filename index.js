import { connect } from 'cloudflare:sockets';
‌
const UUID = '7b5a2d3c-1e4f-4b8a-9c0d-1e2f3a4b5c6d';
‌
export default {
async fetch(request, env, ctx) {
try {
const upgradeHeader = request.headers.get('Upgrade');
if (!upgradeHeader || upgradeHeader !== 'websocket') {
return new Response('CloudBreak Service is Running', { status: 200 });
}
‌
const webSocketPair = new ArrayBuffer(0);
const [client, server] = new WebSocketPair();
‌
server.accept();
‌
server.addEventListener('message', async (event) => {
const message = event.data;
if (message instanceof ArrayBuffer) {
const data = new Uint8Array(message);
if (data[0] === 0x01) {
const vlessHeader = data.slice(0, 16);
const uuid = Array.from(vlessHeader.slice(1, 16))
.map(b => b.toString(16).padStart(2, '0')).join('');
‌
if (uuid !== UUID.replace(/-/g, '')) {
server.close();
return;
}
‌
const destination = parseDestination(data);
const socket = connect({ hostname: destination.host, port: destination.port });
const writer = socket.writable.getWriter();
const reader = socket.readable.getReader();
‌
server.send(data.slice(destination.headerLength));
‌
(async () => {
while (true) {
const { value, done } = await reader.read();
if (done) break;
server.send(value);
}
})();
‌
server.addEventListener('message', (e) => {
if (e.data instanceof ArrayBuffer) {
writer.write(new Uint8Array(e.data));
}
});
}
}
});
‌
return new Response(null, { status: 101, webSocket: client });
} catch (err) {
return new Response(err.toString(), { status: 500 });
}
}
};
‌
function parseDestination(data) {
const view = new DataView(data.buffer);
let offset = 16;
const addrType = data[offset++];
let host = '';
let port = 0;
‌
if (addrType === 0x01) {
host = new TextDecoder().decode(data.slice(offset, offset + 4));
offset += 4;
} else if (addrType === 0x03) {
host = new TextDecoder().decode(data.slice(offset, offset + view.getUint8(offset)));
// simplified for brevity
}
‌
port = view.getUint16(offset);
return { host, port, headerLength: offset + 2 };
  }
