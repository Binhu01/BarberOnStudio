import 'server-only';

export function isLocalFunctionalTest(): boolean {
  return process.env.BARBER_LOCAL_TEST_MODE === '1' && (
    process.env.NODE_ENV === 'development' ||
    ['http://127.0.0.1:54321', 'http://localhost:54321'].includes(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '')
  );
}

export function requireExternalServices() {
  if (isLocalFunctionalTest()) {
    throw new Error('Integrações externas desativadas no ambiente local de testes.');
  }
}
