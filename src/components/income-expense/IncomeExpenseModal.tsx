import type { ComponentProps } from "react";
import { LegacyIncomeExpenseModal } from "./LegacyIncomeExpenseModal";
import { CurrencyIncomeExpenseEntry } from "./CurrencyIncomeExpenseEntry";

export function IncomeExpenseModal(props: ComponentProps<typeof LegacyIncomeExpenseModal>) {
  return props.selectedLocation.kipSettings?.visible || props.transaction?.currencyPayment
    ? <CurrencyIncomeExpenseEntry {...props} />
    : <LegacyIncomeExpenseModal {...props} />;
}
