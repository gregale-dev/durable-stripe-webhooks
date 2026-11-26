import { createServer } from './app.js';

const server = createServer();
const port = Number.parseInt(process.env.PORT || '8080', 10);

server.listen(port, '0.0.0.0', () => {
  console.log(`durable-stripe-webhooks listening on :${port}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
