'use strict';
const { X509Certificate } = require('node:crypto');

function localVoiceSocket({ address, secure, certificate, botToken }) {
  if (!address || typeof address === 'string') throw new Error('Voice server unavailable');
  const host = ['::', '0.0.0.0'].includes(address.address) ? '127.0.0.1' : address.address;
  const options = { autoConnect: false, reconnection: false, transports: ['websocket'],
    timeout: 8000, auth: { botToken } };
  if (secure) {
    const pinned = new X509Certificate(certificate).raw;
    options.ca = certificate;
    // Validate the chain and pin this server's exact certificate. No global TLS bypass.
    options.checkServerIdentity = (_host, peer) => peer.raw?.equals(pinned)
      ? undefined : new Error('Local voice certificate does not match');
  }
  return require('socket.io-client').io(`${secure ? 'https' : 'http'}://${host.includes(':') ? `[${host}]` : host}:${address.port}`, options);
}

module.exports = { localVoiceSocket };
