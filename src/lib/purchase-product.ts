export const PURCHASE_PRODUCTS = ["rubber", "cassava", "dried_cassava"] as const;
export type PurchaseProduct = (typeof PURCHASE_PRODUCTS)[number];
export const PURCHASE_PRODUCT_LABELS: Record<PurchaseProduct, string> = { rubber: "ยางพารา", cassava: "หัวมัน", dried_cassava: "มันแห้ง" };

export function readPurchaseProduct(value: unknown): PurchaseProduct {
  if (value === undefined) return "rubber";
  if (!isPurchaseProduct(value)) throw new Error("PURCHASE_PRODUCT_INVALID");
  return value;
}

export function purchaseProductLabel(value?: PurchaseProduct) {
  return PURCHASE_PRODUCT_LABELS[readPurchaseProduct(value)];
}

export function purchaseProductPath(product: PurchaseProduct) {
  return product === "dried_cassava" ? "dried-cassava" : product;
}

export function isPurchaseProduct(value: unknown): value is PurchaseProduct {
  return value === "rubber" || value === "cassava" || value === "dried_cassava";
}

export function requestPurchaseProduct(request: { headers?: Pick<Headers, "get"> }): PurchaseProduct {
  return readPurchaseProduct(request.headers?.get("X-Lanflow-Product") ?? undefined);
}

export function purchaseProduct(value: { productType?: PurchaseProduct }): PurchaseProduct {
  return readPurchaseProduct(value.productType);
}

export function purchaseProductHeaders(product: PurchaseProduct, headers?: HeadersInit) {
  const result = new Headers(headers);
  if (product !== "rubber") result.set("X-Lanflow-Product", product);
  else result.delete("X-Lanflow-Product");
  return result;
}

export function purchaseProductText(text: string, product: PurchaseProduct) {
  return product === "rubber" ? text : text.replaceAll("ยางพารา", purchaseProductLabel(product)).replaceAll("ยาง", purchaseProductLabel(product));
}

export function isPurchasePayloadProduct(value: unknown, product: PurchaseProduct) {
  return (value === undefined ? "rubber" : value) === product;
}

export function purchaseProductIssue(message: string) {
  const issues: Record<string, string> = {
    PURCHASE_PRODUCT_INVALID: "ชนิดสินค้าไม่ถูกต้อง",
    PURCHASE_PRODUCT_MISMATCH: "สินค้าไม่ตรงกับรายการต้นทาง กรุณาเปิดหน้าสินค้าที่ถูกต้อง",
    PURCHASE_PRODUCT_IMMUTABLE: "บิลที่บันทึกแล้วเปลี่ยนชนิดสินค้าไม่ได้",
    PURCHASE_PRODUCT_NOT_READY: "กรุณาตั้งค่าราคาสินค้าก่อนสร้างบิล",
    PURCHASE_OCR_NOT_SUPPORTED: "สินค้านี้รองรับการกรอกบิลด้วยตนเอง",
  };
  const code = message.split(":", 1)[0];
  return issues[code] ? { code, message: issues[code] } : null;
}
