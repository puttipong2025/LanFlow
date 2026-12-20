import { billPayment, isCurrencyPayment } from "@/lib/currency/payment";
import { isJsonObject } from "@/lib/validation/primitives";

const invalidPayment = "ยอดจ่ายกีบไม่ตรงกับยอดบิล กรุณาตรวจและยืนยันวิธีจ่ายใหม่";

export function purchaseKipPaymentIssue(payload: Record<string, unknown>) {
  if (payload.operation !== "create" && payload.operation !== "update") return null;
  const payment = payload.currencyPayment;
  // Unmarked commands can still be in an offline queue from an older client.
  if (!isJsonObject(payment) || !Object.hasOwn(payment, "kipRoundingStep")) return null;
  if (!isCurrencyPayment(payment) || payment.rateRevision === undefined || typeof payload.netTotal !== "number") {
    return invalidPayment;
  }
  try {
    const expected = billPayment(payment.mode, payload.netTotal, payment.baht, payment.rate, 5000);
    return payment.kip === expected.kip
      && Math.abs(payment.kipBeforeRounding - expected.kipBeforeRounding) <= 0.0002
      && Math.abs(payment.roundingDifference - expected.roundingDifference) <= 0.0002
      ? null : invalidPayment;
  } catch {
    return invalidPayment;
  }
}
