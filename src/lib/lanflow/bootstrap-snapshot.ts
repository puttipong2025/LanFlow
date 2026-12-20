const memoryGenerations = new Map<string, string>();
export const BOOTSTRAP_CACHE_PREFIX = "lanflow_bootstrap_cache:";

export function bootstrapCacheKey(userId: string) {
  return BOOTSTRAP_CACHE_PREFIX + userId;
}

function bootstrapGenerationKey(userId: string) {
  return `lanflow:bootstrap-generation:${userId}`;
}

export function readBootstrapCacheGeneration(userId: string): string | null {
  try {
    return memoryGenerations.get(userId) ?? localStorage.getItem(bootstrapGenerationKey(userId));
  } catch {
    return memoryGenerations.get(userId) ?? null;
  }
}

export function invalidateBootstrapSnapshot(userId: string) {
  const generation = crypto.randomUUID();
  try {
    localStorage.setItem(bootstrapGenerationKey(userId), generation);
    memoryGenerations.delete(userId);
  } catch {
    memoryGenerations.set(userId, generation);
  }
  try {
    localStorage.removeItem(bootstrapCacheKey(userId));
  } catch { /* The generation check prevents restoring the old snapshot. */ }
}
