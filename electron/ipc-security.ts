/** Match the exact local application document, never a URL prefix or hostname alone. */
export function isTrustedDocument(actual: string | undefined, expected: string | undefined): boolean {
  if (!actual || !expected) return false;
  try {
    const url = new URL(actual);
    const trusted = new URL(expected);
    return url.protocol === 'file:' && trusted.protocol === 'file:' && url.href === trusted.href;
  } catch {
    return false;
  }
}

export function validSessionId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && !value.includes('\0');
}

export function validTerminalInput(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 1024 * 1024;
}

export function validTerminalSize(cols: unknown, rows: unknown): boolean {
  return (
    Number.isInteger(cols) &&
    Number.isInteger(rows) &&
    Number(cols) >= 2 &&
    Number(cols) <= 1000 &&
    Number(rows) >= 1 &&
    Number(rows) <= 1000
  );
}
