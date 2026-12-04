-- Branch-receipt labels derive from the function-scoped product, not HTTP state.
do $$ declare body text; match text[]; begin
  body:=pg_get_functiondef('private.create_branch_rubber_receipt(uuid,uuid,numeric)'::regprocedure);
  for match in select regexp_matches(body,$re$case when private.purchase_product\(\)='cassava' then '([^']*)' else '([^']*)' end$re$,'g') loop
    body:=replace(body,format('case when private.purchase_product()=''cassava'' then %L else %L end',match[1],match[2]),
      format('case when private.purchase_product()=''dried_cassava'' then %L when private.purchase_product()=''cassava'' then %L else %L end',
        replace(match[1],'หัวมัน','มันแห้ง'),match[1],match[2]));
  end loop;
  execute body;
end $$;
