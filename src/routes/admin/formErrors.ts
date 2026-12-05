import { z } from "zod";
import postgres from "postgres";
import { DrizzleQueryError } from "drizzle-orm";

export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const SLUG_MESSAGE = "sólo admite minúsculas, números y guiones (sin espacios, tildes ni mayúsculas)";
export const REQUIRED_MESSAGE = "no puede quedar vacío";
export const PICK_MESSAGE = "elegí una opción válida";

export const slugField = z.string().min(1, REQUIRED_MESSAGE).regex(SLUG_PATTERN, SLUG_MESSAGE);

// Lo que ve la persona en el recuadro rojo: un renglón por campo, con el
// nombre que figura en el formulario y no el nombre interno del campo.
export function formErrorMessage(error: z.ZodError, labels: Record<string, string>): string {
  return error.issues
    .map((issue) => {
      const key = issue.path[0];
      const label = typeof key === "string" ? labels[key] : undefined;
      return label ? `${label}: ${issue.message}` : issue.message;
    })
    .join(" · ");
}

const formBodySchema = z.record(z.string(), z.unknown());

// Para volver a mostrar el formulario rechazado con lo que se había escrito,
// en vez de obligar a tipear todo de nuevo.
export function submittedText(body: unknown): Record<string, string> {
  const parsed = formBodySchema.safeParse(body);
  if (!parsed.success) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(parsed.data).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

export function validUuidOrNull(value: string | undefined): string | null {
  const parsed = z.uuid().safeParse(value);
  return parsed.success ? parsed.data : null;
}

const UNIQUE_VIOLATION = "23505";

// Drizzle envuelve el error del driver en DrizzleQueryError y deja el
// original en `cause`: mirar sólo el error de arriba nunca detectaba nada.
export function isUniqueViolation(error: unknown): boolean {
  const original = error instanceof DrizzleQueryError ? error.cause : error;
  return original instanceof postgres.PostgresError && original.code === UNIQUE_VIOLATION;
}
