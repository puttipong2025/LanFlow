-- Existing sync/approval cores execute as postgres. Keep the helper private
-- while allowing those cores to call a function created by a migration role.
grant execute on function private.has_zero_reference_currency(jsonb) to postgres;
