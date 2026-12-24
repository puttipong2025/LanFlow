-- Report evidence is authenticated and guarded by can_manage_reports.
set local lock_timeout = '3s';
revoke execute on function public.get_purchase_report_transfer_evidence(uuid) from public, anon;
grant execute on function public.get_purchase_report_transfer_evidence(uuid) to authenticated, service_role;
-- Existing bodies qualify table references; built-ins resolve from pg_catalog.
alter function public.prevent_location_change() set search_path = '';
alter function public.get_stock_balance(uuid, uuid) set search_path = '';
alter function public.calculate_time_segment_paid_days(timestamptz, timestamptz) set search_path = '';
