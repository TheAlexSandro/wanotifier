import { createServer } from "node:http";

export function startHealthServer(port: number) {
  createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("ok");
  }).listen(port, "0.0.0.0", () => {
    console.log(`Health server listen di :${port}`);
  });
}
