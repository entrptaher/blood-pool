import { createHash } from 'node:crypto';

/** JSON text for a `jsonb` parameter. `undefined` has no JSON form and is stored as null. */
export function jsonText(value: unknown): string {
  return JSON.stringify(value) ?? 'null';
}

/** JSON text with object keys sorted at every level, so equal values always digest equally. */
export function canonicalJson(value: unknown): string {
  return render(JSON.parse(jsonText(value)));
}

function render(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => render(item)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const members = Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, member]) => `${JSON.stringify(key)}:${render(member)}`);
    return `{${members.join(',')}}`;
  }
  return JSON.stringify(value);
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/*
 * Postgres cannot store U+0000 or an unpaired surrogate. Payloads, outputs and requests are kept
 * exactly or rejected. In receipts, errors and reasons the character is replaced instead: evidence
 * must never block the state change it describes, or one odd byte in a response body would turn a
 * confirmed effect back into one nobody recorded.
 */

export function evidenceJson(value: unknown): string {
  // Consuming `\\` as a pair keeps an escaped backslash followed by "u0000" intact.
  return jsonText(value).replace(/\\(?:\\|u0000|ud[89a-f][0-9a-f]{2})/g, (escape) =>
    escape === '\\\\' ? escape : '\\ufffd',
  );
}

export function evidenceText(value: string): string {
  return value.replaceAll('\u0000', '\ufffd');
}
