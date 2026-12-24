-- Retain the original unique partial index while removing its duplicate.
set local lock_timeout = '3s';
do $$
begin
  if not exists (select 1 from pg_index where indexrelid='public.idx_customer_bank_accounts_primary'::regclass
    and indisunique and indisvalid and indpred is not null) then
    raise exception 'Primary bank account uniqueness index must remain valid';
  end if;
  if not exists (
    select 1 from pg_index kept join pg_index duplicate on duplicate.indrelid=kept.indrelid
    where kept.indexrelid='public.idx_customer_bank_accounts_primary'::regclass
      and duplicate.indexrelid='public.customer_bank_accounts_only_one_primary'::regclass
      and kept.indkey=duplicate.indkey and kept.indclass=duplicate.indclass
      and kept.indcollation=duplicate.indcollation and kept.indoption=duplicate.indoption
      and kept.indpred::text=duplicate.indpred::text and duplicate.indisunique
      and duplicate.indisvalid
      and not exists(select 1 from pg_constraint where conindid=duplicate.indexrelid)
  ) then
    raise exception 'Duplicate primary bank index definition or dependencies changed';
  end if;
end $$;
drop index public.customer_bank_accounts_only_one_primary;
