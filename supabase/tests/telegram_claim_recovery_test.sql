begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
select set_config('request.jwt.claim.role','service_role',true);
-- Fixture state only; no cron tick or network request is invoked.
-- A previous-day slot is intentionally discarded by the production function.
-- Keep this recovery fixture within today even during Bangkok's first 10 minutes.
create temp table recovery_slot as select greatest(now()-interval '10 minutes',
  date_trunc('day',now() at time zone 'Asia/Bangkok') at time zone 'Asia/Bangkok') as slot_at;
update public.telegram_badge_settings
set enabled=true, chat_id='fixture', start_time='00:00', end_time='23:59',
  initial_attempt_at=null, retry_at=null,
  pending_slot_at=(select slot_at from recovery_slot),
  last_completed_slot_at=null,
  claim_token='74000000-0000-4000-8000-000000000001',
  claimed_at=now()-interval '4 minutes';
select extensions.is(public.claim_telegram_badge_dispatch()->>'reason','already_claimed','a live claim cannot be stolen');
update public.telegram_badge_settings set claimed_at=now()-interval '6 minutes';
update public.telegram_badge_settings set retry_at=now()+interval '3 minutes';
select extensions.is(public.claim_telegram_badge_dispatch()->>'reason','not_due','a future recorded retry still waits for its due time');
update public.telegram_badge_settings set retry_at=now()-interval '1 minute';
select extensions.is(public.claim_telegram_badge_dispatch()->>'claimed','true','control: a recorded due retry can recover');
update public.telegram_badge_settings
set retry_at=null, pending_slot_at=(select slot_at from recovery_slot),
  claim_token='74000000-0000-4000-8000-000000000001', claimed_at=now()-interval '6 minutes';
create temp table recovered as select public.claim_telegram_badge_dispatch() as result;
select extensions.is((select result->>'claimed' from recovered),'true','a crashed sender can recover a stale claim without a recorded retry');
select extensions.is((select (result->>'slotAt')::timestamptz from recovered),(select slot_at from recovery_slot),'recovery keeps the pending slot');
select extensions.ok((select claim_token <> '74000000-0000-4000-8000-000000000001'::uuid from public.telegram_badge_settings),'recovery replaces stale claim ownership');
select extensions.is(public.claim_telegram_badge_dispatch()->>'reason','already_claimed','recovered claim is protected from concurrent duplicate dispatch');
select extensions.throws_ok($$select public.complete_telegram_badge_dispatch('74000000-0000-4000-8000-000000000001','sent',null)$$,'P0001','claim ไม่ตรงหรือหมดอายุ','old worker cannot complete the recovered claim');
update public.telegram_badge_settings set enabled=false,claimed_at=now()-interval '6 minutes';
select extensions.is(public.claim_telegram_badge_dispatch()->>'reason','disabled','disabling still prevents stale recovery');
select * from extensions.finish();
rollback;
