"use client";

import { createContext, useCallback, useContext } from "react";
import { authFetch } from "@/lib/auth-fetch";
import { purchaseProductHeaders, purchaseProductText, purchaseProductPath, type PurchaseProduct } from "./purchase-product";

const ProductContext = createContext<PurchaseProduct>("rubber");

export function PurchaseProductProvider({ product, children }: { product: PurchaseProduct; children: React.ReactNode }) {
  return <ProductContext.Provider value={product}>{children}</ProductContext.Provider>;
}

export function usePurchaseProduct() {
  return useContext(ProductContext);
}

export function usePurchaseCopy() {
  const product = usePurchaseProduct();
  return useCallback((text: string) => purchaseProductText(text, product), [product]);
}

export function usePurchaseFetch() {
  const product = usePurchaseProduct();
  return useCallback((url: string, init?: RequestInit, options?: { background?: boolean }) => authFetch(product !== "rubber" ? url.replace("/api/lanflow/rubber-bills", `/api/lanflow/${purchaseProductPath(product)}-bills`).replace("/api/lanflow/rubber-exports", `/api/lanflow/${purchaseProductPath(product)}-exports`) : url,
    product === "rubber" ? init : { ...init, headers: purchaseProductHeaders(product, init?.headers) }, options), [product]);
}
