import { parseSaleDetail } from "./contracts";
import { isJsonObject } from "@/lib/validation/primitives";

/** Validate the wire response using the same bill/line contract as the GET route. */
export function parseSaleDetailResponse(value: unknown, transaction: { id: string; locationId: string }) {
  if (!isJsonObject(value) || !Array.isArray(value.saleLines)
    || value.saleLineCount !== value.saleLines.length || !value.saleLines.every(isJsonObject)) return null;
  return parseSaleDetail({
    id: transaction.id,
    location_id: transaction.locationId,
    bill_option: "บิลขาย",
    title: value.title,
    cost: value.cost,
    server_bill_no: value.serverBillNo,
    tx_date: value.txDate,
    created_by_name: value.createdByName,
    revision_no: value.revisionNo,
    report_lock_no: value.reportLockNo,
    currency_payment: value.currencyPayment,
  }, value.saleLines.map(line => ({
    id: line.id,
    income_sale_item_id: line.incomeSaleItemId,
    stock_product_id: line.stockProductId,
    title: line.title,
    quantity: line.quantity,
    unit_price: line.unitPrice,
    line_total: line.lineTotal,
    sequence_no: line.sequenceNo,
  })));
}
