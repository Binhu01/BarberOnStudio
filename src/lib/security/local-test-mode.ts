import 'server-only';

export function isLocalFunctionalTest(): boolean {
  return process.env.NODE_ENV === 'development' && process.env.BARBER_LOCAL_TEST_MODE === '1';
}

export function requireExternalServices() {
  if (isLocalFunctionalTest()) {
    throw new Error('Integrações externas desativadas no ambiente local de testes.');
  }
}
