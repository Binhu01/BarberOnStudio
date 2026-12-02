// @vitest-environment node
import {afterEach,describe,it,expect} from 'vitest';
import {createHmac} from 'node:crypto';
import {encryptSecret,decryptSecret} from './secrets';
import {verifyMpSignature} from '../../../supabase/functions/_shared/webhook-signature';
afterEach(()=>{delete process.env.INTEGRATION_ENCRYPTION_KEY;});
describe('Integration encryption',()=>{
 it('encrypts with fresh nonces and authenticates the ciphertext',()=>{process.env.INTEGRATION_ENCRYPTION_KEY=Buffer.alloc(32,7).toString('base64');const a=encryptSecret('integration-test-token'),b=encryptSecret('integration-test-token');expect(a).not.toBe(b);expect(a).not.toContain('integration-test-token');expect(decryptSecret(a)).toBe('integration-test-token');const parts=a.split('.');parts[2]=Buffer.alloc(16).toString('base64url');expect(()=>decryptSecret(parts.join('.'))).toThrow();});
 it('fails closed without a key and rejects plaintext legacy tokens',()=>{expect(()=>encryptSecret('token')).toThrow();expect(()=>decryptSecret('plaintext-token')).toThrow();});
});
describe('Mercado Pago authentication',()=>{
 const secret='local-test-secret',id='ABC123',requestId='local-request',now=Date.now(),ts=String(Math.floor(now/1000));
 const signature='ts='+ts+',v1='+createHmac('sha256',secret).update('id:abc123;request-id:'+requestId+';ts:'+ts+';').digest('hex');
 it('accepts the documented manifest and rejects altered IDs',async()=>{expect(await verifyMpSignature(signature,requestId,id,secret,now)).toBe(true);expect(await verifyMpSignature(signature,requestId,'other',secret,now)).toBe(false);});
 it('rejects missing secrets, malformed signatures and replayed timestamps',async()=>{expect(await verifyMpSignature(signature,requestId,id,'',now)).toBe(false);expect(await verifyMpSignature('not-a-signature',requestId,id,secret,now)).toBe(false);expect(await verifyMpSignature(signature,requestId,id,secret,now+600000)).toBe(false);});
});
