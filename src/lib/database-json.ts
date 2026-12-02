import { z } from 'zod';
import type { Json } from '@/types/database.generated';

/** Validate flexible JSON fields at the database boundary. */
export function databaseJson(value: unknown): Json {
  return z.json().parse(value);
}
