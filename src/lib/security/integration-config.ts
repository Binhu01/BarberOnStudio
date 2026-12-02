import 'server-only';
import { z } from 'zod';
import { decryptSecret, encryptSecret } from './secrets';
const configuration = z.record(z.string(), z.json());

export function encryptIntegrationConfig(value: unknown): string {
  return encryptSecret(JSON.stringify(configuration.parse(value)));
}
export function decryptIntegrationConfig(value: unknown) {
  if (typeof value !== 'string') throw new Error('Salve novamente a configuração para criptografar os segredos');
  return configuration.parse(JSON.parse(decryptSecret(value)));
}
