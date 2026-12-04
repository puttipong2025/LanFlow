-- Old branch-bonus evaluations must not silently consume a third product at a rubber rate.
do $$ declare body text; begin
  body:=pg_get_functiondef('private.branch_bonus_calculate(uuid,jsonb,timestamptz)'::regprocedure);
  if position('product_type=''cassava''' in body)=0 then raise exception 'DRIED_LEGACY_BONUS_SEAM'; end if;
  execute replace(replace(body,'product_type=''cassava''','product_type<>''rubber'''),'มันสำปะหลัง','หัวมันและมันแห้ง');
end $$;
