import { hash, verify } from "@node-rs/argon2";

const OPTS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(plain: string) {
  return hash(plain, OPTS);
}

export async function verifyPassword(hashed: string, plain: string) {
  try {
    return await verify(hashed, plain);
  } catch {
    return false;
  }
}

/** Minimum password policy, Arabic message. */
export function passwordProblem(p: string): string | null {
  if (p.length < 8) return "الباسورد لازم يكون 8 حروف على الأقل";
  if (!/\d/.test(p) || !/[A-Za-z؀-ۿ]/.test(p)) return "الباسورد لازم يكون فيه حروف وأرقام";
  return null;
}
