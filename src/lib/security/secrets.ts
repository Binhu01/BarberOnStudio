import 'server-only';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
function encryptionKey() {
  const value=process.env.INTEGRATION_ENCRYPTION_KEY;
  if(!value) throw new Error('INTEGRATION_ENCRYPTION_KEY não configurada');
  const key=Buffer.from(value,/^[a-f0-9]{64}$/i.test(value)?'hex':'base64');
  if(key.length!==32) throw new Error('A chave de integração deve conter 32 bytes');
  return key;
}
export function encryptSecret(value: string): string {
  const iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',encryptionKey(),iv);
  const encrypted=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
  return ['v1',iv.toString('base64url'),cipher.getAuthTag().toString('base64url'),encrypted.toString('base64url')].join('.');
}
export function decryptSecret(value: string): string {
  const [version,iv,tag,body,...extra]=value.split('.');
  if(version!=='v1'||!iv||!tag||!body||extra.length) throw new Error('Token legado: salve novamente a integração para criptografar');
  const decipher=createDecipheriv('aes-256-gcm',encryptionKey(),Buffer.from(iv,'base64url'));
  decipher.setAuthTag(Buffer.from(tag,'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(body,'base64url')),decipher.final()]).toString('utf8');
}
