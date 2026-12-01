do $$ declare body text;
begin
  body:=pg_get_functiondef('public.verify_rubber_export_atomic(uuid,numeric,numeric,numeric,text,integer)'::regprocedure);
  body:=replace(body,'destination:=case when round(',
    'if p_expense_destination=''off_system'' then raise exception ''REX_INVALID: เลิกใช้จ่ายนอกระบบสำหรับรายการใหม่แล้ว''; end if;
     destination:=case when round(');
  execute body;
end $$;
notify pgrst,'reload schema';
