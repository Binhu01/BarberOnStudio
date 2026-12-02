/** Supabase embeds may be represented as an object or a one-element array. */
export function firstRelation<T>(value:T|T[]|null|undefined):T|null { return Array.isArray(value)?value[0]??null:value??null; }
