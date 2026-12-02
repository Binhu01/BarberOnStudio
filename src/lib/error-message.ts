export function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : error && typeof error==='object' && 'message' in error ? String(error.message) : 'Erro inesperado';
}
