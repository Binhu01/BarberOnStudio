import http from 'node:http';
import https from 'node:https';

const api = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://invalid');
if (process.env.BARBER_LOCAL_TEST_MODE !== '1' || api.protocol !== 'http:' ||
    !['localhost','127.0.0.1'].includes(api.hostname) || api.port !== '54321')
  throw new Error('O bloqueio local exige Supabase de testes em loopback:54321.');

function assertLocal(url) {
  const parsed = url instanceof URL ? url : new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol) ||
      !['127.0.0.1','localhost','[::1]'].includes(parsed.hostname))
    throw new Error('Requisição externa bloqueada no ambiente local de testes.');
}
const fetch = globalThis.fetch;
globalThis.fetch = function(input, options) {
  assertLocal(input instanceof Request ? input.url : input);
  return fetch(input, options);
};
for (const transport of [http,https]) {
  const request = transport.request;
  transport.request = function(input, ...args) {
    if (typeof input === 'string' || input instanceof URL) assertLocal(input);
    else {
      if (input.socketPath) throw new Error('Socket externo bloqueado no teste local.');
      const hostname = input.hostname ?? input.host ?? 'localhost';
      if (!['127.0.0.1','localhost','::1','[::1]'].includes(hostname))
        throw new Error('Requisição externa bloqueada no ambiente local de testes.');
    }
    return request.call(this,input,...args);
  };
  transport.get = function(...args) { const req = transport.request(...args); req.end(); return req; };
}
