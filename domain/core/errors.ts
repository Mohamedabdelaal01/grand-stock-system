/** A business-rule violation. `message` is Arabic and safe to show to the user. */
export class DomainError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(message: string, code = "DOMAIN", status = 400) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.status = status;
  }
}

export class ForbiddenError extends DomainError {
  constructor(message = "مش مسموحلك تعمل ده") {
    super(message, "FORBIDDEN", 403);
    this.name = "ForbiddenError";
  }
}

export class NotFoundError extends DomainError {
  constructor(message = "مش لاقيين الحاجة دي") {
    super(message, "NOT_FOUND", 404);
    this.name = "NotFoundError";
  }
}

export function isDomainError(e: unknown): e is DomainError {
  return e instanceof DomainError;
}
