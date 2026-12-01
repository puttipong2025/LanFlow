-- Apply after a compatible web/API release; old clients receive refresh-required.
update private.rubber_export_payment_control set enabled=true where id;
notify pgrst,'reload schema';
