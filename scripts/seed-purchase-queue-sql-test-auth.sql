-- Disposable Local SQL test project only, after migration replay without seed.sql.
-- Tests create their own sessions. Do not run browser password setup here.
insert into auth.users(id,aud,role)
select id,'authenticated','authenticated' from public.profiles
where role='super_admin' on conflict(id) do nothing;
