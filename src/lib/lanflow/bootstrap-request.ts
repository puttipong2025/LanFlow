import type { Location, Profile } from "@/types";
import { assertApiResponse, authFetch } from "@/lib/auth-fetch";
import { invalidateBootstrapSnapshot } from "@/lib/lanflow/bootstrap-cache";
import { profileAccessKey } from "@/lib/permissions";

export const bootstrapAccessChanged = new Error("LanFlow bootstrap access changed");

type BootstrapRequest = {
  ownerId: string;
  access: string | null;
  signal: AbortSignal;
  refreshProfile: () => Promise<boolean>;
};

async function rejectBootstrapAccess({ ownerId, refreshProfile }: BootstrapRequest): Promise<never> {
  invalidateBootstrapSnapshot(ownerId);
  await refreshProfile().catch(() => false);
  throw bootstrapAccessChanged;
}

export async function fetchBootstrap(request: BootstrapRequest) {
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]);
  const response = await authFetch("/api/lanflow", { cache: "no-store", signal });
  signal.throwIfAborted();
  if (response.status === 401 || response.status === 403) {
    void response.body?.cancel().catch(() => {});
    return rejectBootstrapAccess(request);
  }

  await assertApiResponse(response);
  const data = await response.json() as {
    locations: Location[];
    profile: Profile;
    confirmationMinutes: number | null;
    rubberWeightAlertConfig: unknown;
    receiptSpacing?: unknown;
  };
  signal.throwIfAborted();
  if (!Array.isArray(data?.locations) || !data.profile?.id || !Array.isArray(data.profile.locationIds)) {
    throw new Error("Invalid LanFlow bootstrap response");
  }
  if (profileAccessKey(data.profile) !== request.access) return rejectBootstrapAccess(request);
  if (data.receiptSpacing) {
    try {
      const { rememberReceiptSpacing } = await import("@/lib/rubber-bills/receipt-spacing-client");
      signal.throwIfAborted();
      rememberReceiptSpacing(request.ownerId, data.receiptSpacing);
    } catch { signal.throwIfAborted(); }
  }
  signal.throwIfAborted();
  return data;
}
