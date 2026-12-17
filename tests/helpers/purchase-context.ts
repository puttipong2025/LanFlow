import { purchaseProductHeaders, purchaseProductText, type PurchaseProduct } from "../../src/lib/purchase-product";

// Hook-unit harnesses already replace React/Query. Provide their product-context boundary explicitly.
export function purchaseContextDependencies(dependencies: Record<string, any>, product: PurchaseProduct = "rubber") {
  const fetcher = dependencies["@/lib/auth-fetch"]?.authFetch;
  return { "@/hooks/usePurchaseQueueRealtime": { usePurchaseQueueRealtime: () => false },
    ...dependencies, "@/lib/purchase-product-context": {
    usePurchaseProduct: () => product,
    usePurchaseCopy: () => (text: string) => purchaseProductText(text, product),
    usePurchaseFetch: () => (url: string, init?: RequestInit, options?: unknown) => fetcher(url,
      product === "rubber" ? init : { ...init, headers: purchaseProductHeaders(product, init?.headers) }, options),
  } };
}
