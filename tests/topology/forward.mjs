// Forwards 0.0.0.0:<listen> to 127.0.0.1:<target> inside one container. A
// desktop's Switchboard binds loopback only (14 §2), so this is how the
// runner on the compose network reaches it.
import { createServer, connect } from "node:net";

const [listen, target] = process.argv.slice(2).map(Number);
createServer((client) => {
  const upstream = connect(target, "127.0.0.1");
  client.pipe(upstream).pipe(client);
  const close = () => {
    client.destroy();
    upstream.destroy();
  };
  client.on("error", close);
  upstream.on("error", close);
}).listen(listen, "0.0.0.0");
