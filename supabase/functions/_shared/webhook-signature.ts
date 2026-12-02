/** Mercado Pago signature manifest. Shared by Node and Deno. */
export async function verifyMpSignature(signature: string, requestId: string, dataId: string, secret: string, now=Date.now()): Promise<boolean> {
  if(!secret||!signature||!requestId||!dataId) return false;
  const fields = Object.fromEntries(signature.split(',').map(part=>part.trim().split('='))) as Record<string,string>;
  const ts=fields.ts, hash=fields.v1;
  if(!/^\d+$/.test(ts??'')||!/^[a-f0-9]{64}$/i.test(hash??'')) return false;
  const millis=Number(ts)*(ts.length<=10?1000:1);
  if(!Number.isFinite(millis)||Math.abs(now-millis)>5*60*1000) return false;
  const manifest='id:'+dataId.toLowerCase()+';request-id:'+requestId+';ts:'+ts+';';
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const bytes=Uint8Array.from(hash.match(/../g)!,byte=>parseInt(byte,16));
  return crypto.subtle.verify('HMAC',key,bytes,new TextEncoder().encode(manifest));
}
