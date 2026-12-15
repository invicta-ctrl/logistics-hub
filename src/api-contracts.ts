import { InputError } from "./inventory";

export function asRecord(value: unknown, message = "Expected a JSON object."): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new InputError(400, message);
  }
  return value as Record<string, unknown>;
}

export async function readJsonObject(request: Request, message = "Invalid JSON request body."): Promise<Record<string, unknown>> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new InputError(400, message);
  }
  return asRecord(raw, message);
}

export function readOptionalString(record: Record<string, unknown>, key: string): string | undefined {
  const val = record[key];
  if (val === undefined || val === null) return undefined;
  if (typeof val !== "string") throw new InputError(400, `Field '${key}' must be a string.`);
  return val;
}
