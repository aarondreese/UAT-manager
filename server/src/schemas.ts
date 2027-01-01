export const name = { type: 'string', minLength: 1, maxLength: 200, pattern: '\\S' } as const;
export const text = { type: 'string', maxLength: 20000 } as const;

export const idParams = {
  type: 'object',
  properties: { id: { type: 'integer', minimum: 1, maximum: 2147483647 } },
  required: ['id'],
} as const;

export function object(properties: Record<string, unknown>, required: string[] = []) {
  return { type: 'object', properties, required, additionalProperties: false };
}

export const orderBody = object({ ids: { type: 'array', items: { type: 'integer' }, maxItems: 5000 } }, ['ids']);
