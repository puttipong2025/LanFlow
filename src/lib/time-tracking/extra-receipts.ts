import { isJsonObject, isNonNegativePostgresInteger, isUuid, sameUuid } from "@/lib/validation/primitives";
import { isPayrollMoney } from "./validation";
import { matchesPayrollPayout } from "./payment-allocation";

export function isExtraCreationReceipt(data: unknown, amount: number, net: number) {
  return isJsonObject(data) && isUuid(data.id) && data.status === "approved"
    && isPayrollMoney(data.net) && data.net === net && isPayrollMoney(data.deducted)
    && Math.round((data.net + data.deducted) * 100) === Math.round(amount * 100);
}

export function isExtraDeletionReceipt(data: unknown, id: string) {
  return isJsonObject(data) && sameUuid(data.id, id) && data.status === "deleted" && isPayrollMoney(data.after);
}

export function isExtraReversalPreview(data: unknown, id: string) {
  if (!isJsonObject(data) || !sameUuid(data.id, id)) return false;
  const { version, gross, restore, net, balance, allocated, after, channel, transfer } = data;
  return typeof version === "string" && /^[a-f0-9]{32}$/.test(version)
    && isNonNegativePostgresInteger(data.paymentRevision)
    && isPayrollMoney(gross) && gross > 0 && isPayrollMoney(restore) && isPayrollMoney(net)
    && isPayrollMoney(balance) && isPayrollMoney(after) && isPayrollMoney(allocated)
    && Math.round((net + restore) * 100) === Math.round(gross * 100)
    && Math.round((balance + restore - allocated) * 100) === Math.round(after * 100)
    && matchesPayrollPayout(net, channel, data.location, transfer, data.currency);
}
