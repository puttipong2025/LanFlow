import { purchaseProductPath, readPurchaseProduct } from "@/lib/purchase-product";
import { assertApiResponse, authFetch } from "@/lib/auth-fetch";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { RubberExportDetails } from "@/types/rubber-exports";

/** A shared payment workspace derives product from its authorized source, not the active tab. */
export async function loadMoneyTransferExportDetails(exportId: string, signal?: AbortSignal): Promise<RubberExportDetails> {
  const request = createSupabaseBrowserClient().from("rubber_exports").select("product_type").eq("id", exportId);
  const { data, error } = await (signal ? request.abortSignal(signal) : request).maybeSingle();
  if (error || !data || !["rubber", "cassava", "dried_cassava"].includes(data.product_type)) throw new Error("ไม่พบรายการส่งออกต้นทางของค่าทำงานนี้");
  const path = `${purchaseProductPath(readPurchaseProduct(data.product_type))}-exports`;
  const response = await authFetch(`/api/lanflow/${path}/${exportId}`, { cache: "no-store", signal });
  await assertApiResponse(response);
  return response.json();
}
