import { connect } from "cloudflare:sockets";

const UUID = "7b5a2d3c-1e4f-4b8a-9c0d-1e2f3a4b5c6d";

export default {
  async fetch(request, env, ctx) {
    const upgradeHeader = request.headers.get("Upgrade");
    if (upgradeHeader !== "websocket") {
      return new Response("CloudBreak is Running", { status: 200 });
    }

    const [client, server] = Object.values(new WebSocketPair());
    server.accept();

    let remoteSocket = null;
    let remoteWriter = null;
    let handshaked = false;

    const closeAll = () => {
      try {
        server.close();
      } catch (e) {}
      try {
        if (remoteWriter) remoteWriter.close();
      } catch (e) {}
    };

    server.addEventListener("message", async (event) => {
      try {
        const data = new Uint8Array(event.data);

        if (!handshaked) {
          if (data[0] !== 0) {
            closeAll();
            return;
          }

          const clientUUID = [...data.slice(1, 17)]
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");
          if (clientUUID !== UUID.replace(/-/g, "").toLowerCase()) {
            closeAll();
            return;
          }

          let offset = 17;
          const optLen = data[offset++];
          offset += optLen;
          const command = data[offset++];

          const addrType = data[offset++];
          let address = "";
          let port = 0;

          if (addrType === 1) {
            address = data.slice(offset, offset + 4).join(".");
            offset += 4;
          } else if (addrType === 2) {
            const len = data[offset++];
            address = new TextDecoder().decode(
              data.slice(offset, offset + len)
            );
            offset += len;
          } else if (addrType === 3) {
            address = new TextDecoder().decode(data.slice(offset, offset + 16));
            offset += 16;
          }

          port = (data[offset] << 8) | data[offset + 1];
          offset += 2;

          if (command !== 1) {
            closeAll();
            return;
          }

          remoteSocket = connect({ hostname: address, port: port });
          remoteWriter = remoteSocket.writable.getWriter();
          const remoteReader = remoteSocket.readable.getReader();

          handshaked = true;
          server.send(new Uint8Array([0, 0]).buffer);

          if (offset < data.length) {
            await remoteWriter.write(data.slice(offset));
          }

          (async () => {
            try {
              while (true) {
                const { value, done } = await remoteReader.read();
                if (done) break;
                server.send(value);
              }
            } catch (e) {
              closeAll();
            }
          })();

          return;
        }

        if (remoteWriter) {
          await remoteWriter.write(data);
        }
      } catch (err) {
        closeAll();
      }
    });

    server.addEventListener("close", closeAll);
    server.addEventListener("error", closeAll);

    return new Response(null, { status: 101, webSocket: client });
  },
};
