-- During expand, old clients retain their old contract. A v1 client must wait for
-- cutover rather than unexpectedly recognizing an immediate expense.
do $$ declare body text;
begin
  body := pg_get_functiondef('public.verify_rubber_export_atomic(uuid,numeric,numeric,numeric,text,integer)'::regprocedure);
  body := replace(body, 'if not enabled or e.status=''verified'' then',
    'if not enabled and e.status<>''verified'' and p_client_contract_version=1 then
       raise exception ''REX_REFRESH_REQUIRED: ระบบกำลังเปิดใช้งานการยืนยันจ่าย กรุณาโหลดใหม่แล้วลองอีกครั้ง'';
     end if;
     if not enabled or e.status=''verified'' then');
  execute body;
end $$;
notify pgrst,'reload schema';
