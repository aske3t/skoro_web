import type { z } from "zod";
import type { ClientFieldErrorCode, ClientFieldErrors } from "./constants.ts";

const CODES: readonly string[] = ["required", "invalid", "too_long"] satisfies ClientFieldErrorCode[];

/** Первая ошибка по каждому полю, в виде кода. Сообщения схем — уже коды, остальное — `invalid`. */
export function fieldErrorsOf(error: z.ZodError): ClientFieldErrors {
  const errors: ClientFieldErrors = {};
  for (const issue of error.issues) {
    const path = issue.path.join(".");
    errors[path] ??= CODES.includes(issue.message) ? (issue.message as ClientFieldErrorCode) : "invalid";
  }
  return errors;
}

export function prefixErrors(prefix: string, errors: ClientFieldErrors): ClientFieldErrors {
  return Object.fromEntries(Object.entries(errors).map(([path, code]) => [path ? `${prefix}.${path}` : prefix, code]));
}
