// Export-only validation. Reads an existing dependency installation; never installs or links it.
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';
const dependencies = process.env.LUNA_VALIDATION_DEPENDENCIES;
if (!dependencies || !fs.existsSync(path.join(dependencies,'tsx'))) throw Error('Set LUNA_VALIDATION_DEPENDENCIES to an existing node_modules directory');
const parentURL=pathToFileURL(path.join(dependencies,'../package.json')).href;
registerHooks({ resolve(specifier, context, nextResolve) {
  try { return nextResolve(specifier, context); } catch(error) {
    if (specifier.startsWith('.') || specifier.startsWith('/') || /^[a-z]+:/i.test(specifier)) throw error;
    return nextResolve(specifier, { ...context, parentURL });
  }
}});
const loopback = host => ['127.0.0.1','localhost','::1','[::1]'].includes(host);
const originalConnect=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args){
  const a=args[0]; const host=typeof a==='object'&&!Array.isArray(a)?a.host:typeof args[1]==='string'?args[1]:undefined;
  if(host && !loopback(host)) throw Error('External network disabled during export validation');
  return originalConnect.apply(this,args);
};
const originalFetch=globalThis.fetch; globalThis.fetch=(input,init)=>{const u=new URL(typeof input==='string'||input instanceof URL?input:input.url);if(!loopback(u.hostname))throw Error('Live provider access disabled during export validation');return originalFetch(input,init);};
await import(pathToFileURL(path.join(dependencies,'tsx/dist/loader.mjs')).href);
