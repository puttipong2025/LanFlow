alter table public.income_expense_approval_requests drop constraint income_expense_approval_requests_matched_reasons_check;
alter table public.income_expense_approval_requests add constraint income_expense_approval_requests_matched_reasons_check
 check(cardinality(matched_reasons)>0 and matched_reasons <@ array['keyword','amount_threshold','non_current_date','currency_correction']::text[]);
alter table public.rubber_bill_approval_requests drop constraint rubber_bill_approval_requests_matched_reasons_check;
alter table public.rubber_bill_approval_requests add constraint rubber_bill_approval_requests_matched_reasons_check
 check(cardinality(matched_reasons)>0 and matched_reasons <@ array['price','time','non_current_date','currency_correction']::text[]);
