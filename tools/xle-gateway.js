'use strict';

// Run only on a separate gateway host, behind an HTTPS reverse proxy.
const { createGateway } = require('../src/xle/gateway');
if (require.main === module) {
  try {
    const port = Number(process.env.XLE_GATEWAY_PORT || 3210);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port');
    const server = createGateway().listen(port, '127.0.0.1', () => {
      console.log('XLE gateway listening on loopback');
    });
    server.requestTimeout = 30000;
    server.headersTimeout = 10000;
    server.on('error', () => { console.error('XLE gateway failed to listen'); process.exitCode = 1; });
  } catch {
    console.error('XLE gateway configuration invalid');
    process.exitCode = 1;
  }
}
