begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();

-- Pin scheduling boundary checks to Bangkok, independently of the host clock.
select extensions.is(private.telegram_badge_latest_slot('2026-12-04 01:10:00+00','08:10','20:00',20),'2026-12-04 01:10:00+00'::timestamptz,'window start is inclusive in Bangkok');
select extensions.is(private.telegram_badge_latest_slot('2026-12-04 01:35:00+00','08:10','20:00',20),'2026-12-04 01:30:00+00'::timestamptz,'slots align from configured start');
select extensions.is(private.telegram_badge_latest_slot('2026-12-04 01:09:59+00','08:10','20:00',20),null::timestamptz,'before start has no slot');
select extensions.is(private.telegram_badge_latest_slot('2026-12-04 13:00:01+00','08:10','20:00',20),null::timestamptz,'after end has no slot');

insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features)
values('75000000-0000-4000-8000-000000000001','0897500001','Telegram state fixture','admin',true,true);
select set_config('request.jwt.claim.sub','75000000-0000-4000-8000-000000000001',true);
select public.save_telegram_badge_config('{"enabled":true,"chatId":"fixture","botToken":"local-placeholder","startTime":"00:00","endTime":"23:59","intervalMinutes":60}') is not null;

update public.telegram_badge_settings set
  initial_attempt_at=null, retry_at=now()+interval '10 minutes',
  pending_slot_at=now(), claim_token='75000000-0000-4000-8000-000000000002', claimed_at=now();
select public.save_telegram_badge_config('{"intervalMinutes":30}') is not null;
select extensions.ok((select claim_token is null and claimed_at is null and pending_slot_at is null and retry_at is null from public.telegram_badge_settings),'schedule change cancels pending claim and retry atomically');
select extensions.ok((select last_completed_slot_at is not distinct from private.telegram_badge_latest_slot(now(),'00:00','23:59',30) from public.telegram_badge_settings),'schedule change anchors to the new current slot');
select set_config('request.jwt.claim.role','service_role',true);
select extensions.throws_ok($$select public.complete_telegram_badge_dispatch('75000000-0000-4000-8000-000000000002','sent',null)$$,'P0001','claim ไม่ตรงหรือหมดอายุ','worker using old schedule cannot complete');

update public.telegram_badge_settings set
  pending_slot_at=now(), retry_at=null,
  claim_token='75000000-0000-4000-8000-000000000003', claimed_at=now()-interval '5 minutes';
select extensions.is(public.claim_telegram_badge_dispatch()->>'claimed','true','a claim expires exactly at five minutes');
select extensions.is(public.claim_telegram_badge_dispatch()->>'reason','already_claimed','new owner is protected immediately');
select public.save_telegram_badge_config('{"enabled":false}') is not null;
select extensions.ok((select not enabled and claim_token is null and claimed_at is null and pending_slot_at is null and retry_at is null from public.telegram_badge_settings),'disable cancels active sending state');
select extensions.is(public.claim_telegram_badge_dispatch()->>'reason','disabled','disabled scheduler cannot claim');
select extensions.throws_ok($$select public.complete_telegram_badge_dispatch('75000000-0000-4000-8000-000000000003','failed','fixture')$$,'P0001','claim ไม่ตรงหรือหมดอายุ','old worker cannot recreate retry after disable');
select extensions.ok((select retry_at is null and claim_token is null and not enabled from public.telegram_badge_settings),'late completion leaves disabled state unchanged');
select * from extensions.finish();
rollback;
