-- The calendar reads purchase days across locations. Existing indexes lead on
-- location_id; EXPLAIN on Local scanned 34,175 bills per calendar date.
create index rubber_bills_individual_bonus_date on public.rubber_bills(bill_date,location_id)
  where record_status='active' and source_rubber_export_id is null and net_weight>0;
