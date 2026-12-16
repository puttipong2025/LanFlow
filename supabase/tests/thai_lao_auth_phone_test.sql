begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(26);

insert into auth.users(id,phone,encrypted_password,aud,role)
values ('a1380000-0000-4000-8000-000000000001','66819991381','unchanged-phone-password','authenticated','authenticated'),
       ('a1380000-0000-4000-8000-000000000002','66819991382','other-password','authenticated','authenticated');
insert into public.profiles(id,phone,name,role,is_active)
values ('a1380000-0000-4000-8000-000000000001','0819991381','Phone country test','user',true),
       ('a1380000-0000-4000-8000-000000000002','0819991382','Other phone test','admin',true);
insert into private.sms_account_security(user_id,required,generation)
values ('a1380000-0000-4000-8000-000000000001',true,0);
insert into auth.sessions(id,user_id,created_at)
values ('a1380000-0000-4000-8000-000000000003','a1380000-0000-4000-8000-000000000001',now()-interval '1 hour');
insert into private.browser_approvals(id,user_id,secret_hash,generation,state,label)
values ('a1380000-0000-4000-8000-000000000004','a1380000-0000-4000-8000-000000000001',repeat('a',64),0,'approved','Phone test');
insert into private.browser_session_approvals(session_id,browser_id,generation)
values ('a1380000-0000-4000-8000-000000000003','a1380000-0000-4000-8000-000000000004',0);
select set_config('test.phone_actor',(select id::text from public.profiles where role='super_admin' and is_active limit 1),true);

select extensions.ok(not has_function_privilege('anon','public.prepare_sms_phone_change(uuid,uuid,text)','execute'),'Anonymous cannot prepare changes');
select extensions.ok(not has_function_privilege('authenticated','public.prepare_sms_phone_change(uuid,uuid,text)','execute'),'Authenticated cannot call service-only preparation');
select extensions.ok(has_function_privilege('service_role','public.prepare_sms_phone_change(uuid,uuid,text)','execute'),'Service retains preparation access');
select extensions.throws_ok($$select public.prepare_sms_phone_change('a1380000-0000-4000-8000-000000000002','a1380000-0000-4000-8000-000000000001','8562023123456')$$,'P0001','FORBIDDEN','Plain Admin cannot change phones');
select extensions.throws_ok($$select public.prepare_sms_phone_change(current_setting('test.phone_actor')::uuid,'a1380000-0000-4000-8000-000000000001',null)$$,'P0001','INVALID_PHONE','Null phone rejected');
select extensions.throws_ok($$select public.prepare_sms_phone_change(current_setting('test.phone_actor')::uuid,'a1380000-0000-4000-8000-000000000001','13334445555')$$,'P0001','INVALID_PHONE','Phone changes limited to Thai and Lao mobile numbers');
select extensions.throws_ok($$select public.prepare_sms_phone_change(current_setting('test.phone_actor')::uuid,'a1380000-0000-4000-8000-000000000001','85620123')$$,'P0001','INVALID_PHONE','Malformed Lao phone rejected');
select extensions.throws_ok($$update auth.users set phone='8562023123456' where id='a1380000-0000-4000-8000-000000000001'$$,'P0001','PHONE_CHANGE_REQUIRES_SUPER_ADMIN','Direct Auth update requires preparation');
select extensions.lives_ok($$select public.prepare_sms_phone_change(current_setting('test.phone_actor')::uuid,'a1380000-0000-4000-8000-000000000001','8562023123456')$$,'Super Admin can prepare Lao phone');
select extensions.lives_ok($$update auth.users set phone='8562023123456' where id='a1380000-0000-4000-8000-000000000001'$$,'Prepared Lao change succeeds');
select extensions.is((select phone from public.profiles where id='a1380000-0000-4000-8000-000000000001'),'+8562023123456','Profile retains Lao country code');
select extensions.is((select phone::text from auth.users where id='a1380000-0000-4000-8000-000000000001'),'8562023123456','Auth retains international digits');
select extensions.is((select encrypted_password::text from auth.users where id='a1380000-0000-4000-8000-000000000001'),'unchanged-phone-password','Phone change preserves password');
select extensions.is((select generation from private.sms_account_security where user_id='a1380000-0000-4000-8000-000000000001'),1::bigint,'Phone change advances browser generation');
select set_config('request.jwt.claims','{"sub":"a1380000-0000-4000-8000-000000000001","session_id":"a1380000-0000-4000-8000-000000000003","amr":[{"method":"password"}]}',true);
select extensions.is(private.sms_session_status(),'SESSION_REVOKED','Old approved browser/session cannot keep access');
select extensions.ok(exists(select 1 from private.sms_security_audit where target_id='a1380000-0000-4000-8000-000000000001' and action='phone_change' and old_value='66819991381' and new_value='8562023123456'),'Country change is audited');
select extensions.is((select count(*) from private.sms_phone_changes where user_id='a1380000-0000-4000-8000-000000000001'),0::bigint,'Preparation consumed atomically');
select extensions.throws_ok($$select public.prepare_sms_phone_change(current_setting('test.phone_actor')::uuid,'a1380000-0000-4000-8000-000000000002','8562023123456')$$,'P0001','INVALID_PHONE','Another account cannot claim the same Lao phone');
select extensions.throws_ok($$update auth.users set phone=null where id='a1380000-0000-4000-8000-000000000001'$$,'P0001','PHONE_CHANGE_REQUIRES_SUPER_ADMIN','Cannot bypass the guard with null');
select extensions.lives_ok($$select public.prepare_sms_phone_change(current_setting('test.phone_actor')::uuid,'a1380000-0000-4000-8000-000000000001','66819991381')$$,'Can prepare a return to Thai');
select extensions.lives_ok($$update auth.users set phone='66819991381' where id='a1380000-0000-4000-8000-000000000001'$$,'Can change back to Thai');
select extensions.is((select phone from public.profiles where id='a1380000-0000-4000-8000-000000000001'),'0819991381','Thai profile representation remains compatible');
select extensions.is((select generation from private.sms_account_security where user_id='a1380000-0000-4000-8000-000000000001'),2::bigint,'Thai return invalidates old trust again');
select extensions.is((select role::text from public.profiles where id='a1380000-0000-4000-8000-000000000001'),'user','Original account and permissions are preserved');
select public.prepare_sms_phone_change(current_setting('test.phone_actor')::uuid,'a1380000-0000-4000-8000-000000000001','856302123456');
update private.sms_phone_changes set expires_at=now()-interval '1 minute' where user_id='a1380000-0000-4000-8000-000000000001';
select extensions.throws_ok($$update auth.users set phone='856302123456' where id='a1380000-0000-4000-8000-000000000001'$$,'P0001','PHONE_CHANGE_REQUIRES_SUPER_ADMIN','Expired preparation cannot change phone');
-- Simulate a transaction that started before expiry, then waited on a row lock.
select public.prepare_sms_phone_change(current_setting('test.phone_actor')::uuid,'a1380000-0000-4000-8000-000000000001','856302123456');
update private.sms_phone_changes set expires_at=clock_timestamp() where user_id='a1380000-0000-4000-8000-000000000001';
select pg_sleep(0.01);
select extensions.throws_ok($$update auth.users set phone='856302123456' where id='a1380000-0000-4000-8000-000000000001'$$,'P0001','PHONE_CHANGE_REQUIRES_SUPER_ADMIN','Preparation expires by wall clock even inside an older transaction');
select * from extensions.finish();
rollback;
