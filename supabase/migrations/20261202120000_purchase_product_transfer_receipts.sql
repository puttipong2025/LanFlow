-- Shared transfer receipts retain the product of each original purchase.
do $$ declare body text; begin
  body:=pg_get_functiondef('public.get_money_transfer_receipt_source_details(uuid)'::regprocedure);
  if position($s$'sourceType', 'rubber_bill',$s$ in body)=0 then raise exception 'Transfer receipt source seam changed'; end if;
  body:=replace(body,$s$'sourceType', 'rubber_bill',$s$,$s$'sourceType', 'rubber_bill','productType',rb.product_type,$s$);
  execute body;
end $$;
notify pgrst,'reload schema';
