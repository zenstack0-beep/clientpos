import { createHash, timingSafeEqual } from 'node:crypto';
import { usernameSchema } from '@/lib/validation/auth';

export type EnvironmentOwnerCredentials = { username: string; password: string; name: string };

export function readEnvironmentOwnerCredentials(env: NodeJS.ProcessEnv = process.env): EnvironmentOwnerCredentials | null {
  const parsedUsername = usernameSchema.safeParse(env.BW_INITIAL_ADMIN_USERNAME);
  const password = env.BW_INITIAL_ADMIN_PASSWORD;
  if (!parsedUsername.success || !password || password.length < 12 || password.length > 256) return null;
  if (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32) return null;
  const name = (env.BW_INITIAL_ADMIN_NAME || 'Super Admin').trim();
  if (name.length < 2 || name.length > 120) return null;
  return { username: parsedUsername.data, password, name };
}

export function matchesEnvironmentOwnerCredentials(
  submitted: { username: string; password: string },
  configured: EnvironmentOwnerCredentials
) {
  if (submitted.username !== configured.username) return false;
  const submittedDigest = createHash('sha256').update(submitted.password).digest();
  const configuredDigest = createHash('sha256').update(configured.password).digest();
  return timingSafeEqual(submittedDigest, configuredDigest);
}
