import { DomainError } from "./errors";

/** Tiny helper for status state machines: a map of allowed next states per state. */
export function machine<S extends string>(name: string, allowed: Record<S, readonly S[]>, labels: Record<S, string>) {
  return {
    allowed,
    labels,
    can(from: S, to: S) {
      return allowed[from].includes(to);
    },
    assert(from: S, to: S) {
      if (!allowed[from].includes(to)) {
        throw new DomainError(`مش ممكن ${name} تتحول من "${labels[from]}" لـ "${labels[to]}"`, "INVALID_TRANSITION");
      }
    },
  };
}
