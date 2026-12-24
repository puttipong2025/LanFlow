-- Preserve each command's original permissive OR and all restrictive policies.
set local lock_timeout = '3s';
set local search_path = public, pg_catalog;
DROP POLICY "customer_bank_accounts_parent_scope" ON public."customer_bank_accounts";
CREATE POLICY "customer_bank_accounts_preserved_insert" ON public."customer_bank_accounts" FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_bank_accounts.customer_id) AND private.can_access_optional_location(c.default_location_id)))));
CREATE POLICY "customer_bank_accounts_preserved_update" ON public."customer_bank_accounts" FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_bank_accounts.customer_id) AND private.can_access_optional_location(c.default_location_id))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_bank_accounts.customer_id) AND private.can_access_optional_location(c.default_location_id)))));
CREATE POLICY "customer_bank_accounts_preserved_delete" ON public."customer_bank_accounts" FOR DELETE TO authenticated USING ((EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_bank_accounts.customer_id) AND private.can_access_optional_location(c.default_location_id)))));
DROP POLICY "customer_bank_accounts_select_legacy_global" ON public."customer_bank_accounts";
CREATE POLICY "customer_bank_accounts_combined_select" ON public."customer_bank_accounts" FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_bank_accounts.customer_id) AND private.can_access_optional_location(c.default_location_id))))) OR ((private.can_access_business_modules() AND (EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_bank_accounts.customer_id) AND (c.default_location_id IS NULL)))))));

DROP POLICY "customer_contacts_parent_scope" ON public."customer_contacts";
CREATE POLICY "customer_contacts_preserved_insert" ON public."customer_contacts" FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_contacts.customer_id) AND private.can_access_optional_location(c.default_location_id)))));
CREATE POLICY "customer_contacts_preserved_update" ON public."customer_contacts" FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_contacts.customer_id) AND private.can_access_optional_location(c.default_location_id))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_contacts.customer_id) AND private.can_access_optional_location(c.default_location_id)))));
CREATE POLICY "customer_contacts_preserved_delete" ON public."customer_contacts" FOR DELETE TO authenticated USING ((EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_contacts.customer_id) AND private.can_access_optional_location(c.default_location_id)))));
DROP POLICY "customer_contacts_select_legacy_global" ON public."customer_contacts";
CREATE POLICY "customer_contacts_combined_select" ON public."customer_contacts" FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_contacts.customer_id) AND private.can_access_optional_location(c.default_location_id))))) OR ((private.can_access_business_modules() AND (EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_contacts.customer_id) AND (c.default_location_id IS NULL)))))));

DROP POLICY "customer_farms_parent_scope" ON public."customer_farms";
CREATE POLICY "customer_farms_preserved_insert" ON public."customer_farms" FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_farms.customer_id) AND private.can_access_optional_location(c.default_location_id)))));
CREATE POLICY "customer_farms_preserved_update" ON public."customer_farms" FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_farms.customer_id) AND private.can_access_optional_location(c.default_location_id))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_farms.customer_id) AND private.can_access_optional_location(c.default_location_id)))));
CREATE POLICY "customer_farms_preserved_delete" ON public."customer_farms" FOR DELETE TO authenticated USING ((EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_farms.customer_id) AND private.can_access_optional_location(c.default_location_id)))));
DROP POLICY "customer_farms_select_legacy_global" ON public."customer_farms";
CREATE POLICY "customer_farms_combined_select" ON public."customer_farms" FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_farms.customer_id) AND private.can_access_optional_location(c.default_location_id))))) OR ((private.can_access_business_modules() AND (EXISTS ( SELECT 1
   FROM customers c
  WHERE ((c.id = customer_farms.customer_id) AND (c.default_location_id IS NULL)))))));

DROP POLICY "customers_select_legacy_global" ON public."customers";
DROP POLICY "customers_select_location" ON public."customers";
CREATE POLICY "customers_combined_select" ON public."customers" FOR SELECT TO authenticated USING ((((default_location_id IS NULL) AND private.can_access_business_modules())) OR (private.can_access_optional_location(default_location_id)));

DROP POLICY "income_expense_approval_keywords_manager_read" ON public."income_expense_approval_keywords";
DROP POLICY "income_expense_approval_keywords_read" ON public."income_expense_approval_keywords";
CREATE POLICY "income_expense_approval_keywords_combined_select" ON public."income_expense_approval_keywords" FOR SELECT TO authenticated USING ((can_access_super_admin_features()) OR (((is_active = true) AND private.can_access_business_modules())));

DROP POLICY "Allow all authenticated users to read active items" ON public."income_sale_items";
DROP POLICY "Allow system managers to read all items" ON public."income_sale_items";
CREATE POLICY "income_sale_items_combined_select" ON public."income_sale_items" FOR SELECT TO authenticated USING ((((is_active = true) AND private.can_access_business_modules())) OR (can_access_super_admin_features()));

DROP POLICY "locations_manage_super_admin" ON public."locations";
CREATE POLICY "locations_preserved_insert" ON public."locations" FOR INSERT TO authenticated WITH CHECK (private.is_super_admin());
CREATE POLICY "locations_preserved_update" ON public."locations" FOR UPDATE TO authenticated USING (private.is_super_admin()) WITH CHECK (private.is_super_admin());
CREATE POLICY "locations_preserved_delete" ON public."locations" FOR DELETE TO authenticated USING (private.is_super_admin());
DROP POLICY "locations_select_active_for_branch_transfer" ON public."locations";
DROP POLICY "locations_select_assigned" ON public."locations";
CREATE POLICY "locations_combined_select" ON public."locations" FOR SELECT TO authenticated USING ((private.is_super_admin()) OR (((is_active = true) AND private.can_access_business_modules())) OR (private.can_access_location(id)));

DROP POLICY "money_transfers_branch_target_select_scope" ON public."money_transfers";
DROP POLICY "money_transfers_cash_target_select_scope" ON public."money_transfers";
DROP POLICY "money_transfers_select_location_scope" ON public."money_transfers";
CREATE POLICY "money_transfers_combined_select" ON public."money_transfers" FOR SELECT TO authenticated USING ((((transfer_type = 'branch'::text) AND (target_location_id IS NOT NULL) AND private.can_access_location(target_location_id))) OR (((transfer_type = 'cash'::text) AND (target_location_id IS NOT NULL) AND private.can_access_location(target_location_id))) OR (private.can_access_location(location_id)));

DROP POLICY "acid_products_active_read" ON public."stock_products";
DROP POLICY "acid_products_system_manager_read" ON public."stock_products";
CREATE POLICY "stock_products_combined_select" ON public."stock_products" FOR SELECT TO authenticated USING ((((is_active = true) AND private.can_access_business_modules())) OR (can_access_super_admin_features()));

DROP POLICY "transport_staff_bank_accounts_parent_scope" ON public."transport_staff_bank_accounts";
CREATE POLICY "transport_staff_bank_accounts_preserved_insert" ON public."transport_staff_bank_accounts" FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_bank_accounts.staff_id) AND private.can_access_optional_location(s.default_location_id)))));
CREATE POLICY "transport_staff_bank_accounts_preserved_update" ON public."transport_staff_bank_accounts" FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_bank_accounts.staff_id) AND private.can_access_optional_location(s.default_location_id))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_bank_accounts.staff_id) AND private.can_access_optional_location(s.default_location_id)))));
CREATE POLICY "transport_staff_bank_accounts_preserved_delete" ON public."transport_staff_bank_accounts" FOR DELETE TO authenticated USING ((EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_bank_accounts.staff_id) AND private.can_access_optional_location(s.default_location_id)))));
DROP POLICY "transport_staff_bank_accounts_select_legacy_global" ON public."transport_staff_bank_accounts";
CREATE POLICY "transport_staff_bank_accounts_combined_select" ON public."transport_staff_bank_accounts" FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_bank_accounts.staff_id) AND private.can_access_optional_location(s.default_location_id))))) OR ((private.can_access_business_modules() AND (EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_bank_accounts.staff_id) AND (s.default_location_id IS NULL)))))));

DROP POLICY "transport_staff_contacts_parent_scope" ON public."transport_staff_contacts";
CREATE POLICY "transport_staff_contacts_preserved_insert" ON public."transport_staff_contacts" FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_contacts.staff_id) AND private.can_access_optional_location(s.default_location_id)))));
CREATE POLICY "transport_staff_contacts_preserved_update" ON public."transport_staff_contacts" FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_contacts.staff_id) AND private.can_access_optional_location(s.default_location_id))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_contacts.staff_id) AND private.can_access_optional_location(s.default_location_id)))));
CREATE POLICY "transport_staff_contacts_preserved_delete" ON public."transport_staff_contacts" FOR DELETE TO authenticated USING ((EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_contacts.staff_id) AND private.can_access_optional_location(s.default_location_id)))));
DROP POLICY "transport_staff_contacts_select_legacy_global" ON public."transport_staff_contacts";
CREATE POLICY "transport_staff_contacts_combined_select" ON public."transport_staff_contacts" FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_contacts.staff_id) AND private.can_access_optional_location(s.default_location_id))))) OR ((private.can_access_business_modules() AND (EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_contacts.staff_id) AND (s.default_location_id IS NULL)))))));

DROP POLICY "transport_staff_plates_parent_scope" ON public."transport_staff_plates";
CREATE POLICY "transport_staff_plates_preserved_insert" ON public."transport_staff_plates" FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_plates.staff_id) AND private.can_access_optional_location(s.default_location_id)))));
CREATE POLICY "transport_staff_plates_preserved_update" ON public."transport_staff_plates" FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_plates.staff_id) AND private.can_access_optional_location(s.default_location_id))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_plates.staff_id) AND private.can_access_optional_location(s.default_location_id)))));
CREATE POLICY "transport_staff_plates_preserved_delete" ON public."transport_staff_plates" FOR DELETE TO authenticated USING ((EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_plates.staff_id) AND private.can_access_optional_location(s.default_location_id)))));
DROP POLICY "transport_staff_plates_select_legacy_global" ON public."transport_staff_plates";
CREATE POLICY "transport_staff_plates_combined_select" ON public."transport_staff_plates" FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_plates.staff_id) AND private.can_access_optional_location(s.default_location_id))))) OR ((private.can_access_business_modules() AND (EXISTS ( SELECT 1
   FROM transport_staffs s
  WHERE ((s.id = transport_staff_plates.staff_id) AND (s.default_location_id IS NULL)))))));

DROP POLICY "transport_staffs_location_scope" ON public."transport_staffs";
CREATE POLICY "transport_staffs_preserved_insert" ON public."transport_staffs" FOR INSERT TO authenticated WITH CHECK (private.can_access_optional_location(default_location_id));
CREATE POLICY "transport_staffs_preserved_update" ON public."transport_staffs" FOR UPDATE TO authenticated USING (private.can_access_optional_location(default_location_id)) WITH CHECK (private.can_access_optional_location(default_location_id));
CREATE POLICY "transport_staffs_preserved_delete" ON public."transport_staffs" FOR DELETE TO authenticated USING (private.can_access_optional_location(default_location_id));
DROP POLICY "transport_staffs_select_legacy_global" ON public."transport_staffs";
CREATE POLICY "transport_staffs_combined_select" ON public."transport_staffs" FOR SELECT TO authenticated USING ((private.can_access_optional_location(default_location_id)) OR (((default_location_id IS NULL) AND private.can_access_business_modules())));

ALTER POLICY "time_tracking_resume_schedules_read_self_or_manager" ON public."time_tracking_resume_schedules" USING (((profile_id = (select auth.uid())) OR private.can_manage_time_payroll_profile(profile_id)));
ALTER POLICY "branch transfer delete requests read" ON public."branch_transfer_delete_requests" USING (((private.can_access_super_admin_features() OR (requested_by_user_id = (select auth.uid()))) AND private.history_terminal_row_visible(request_status, COALESCE(decided_at, updated_at))));
ALTER POLICY "time_payroll_attendance_exceptions_read_self_or_manager" ON public."time_payroll_attendance_exceptions" USING (((profile_id = (select auth.uid())) OR private.can_manage_time_payroll_profile(profile_id)));
ALTER POLICY "time_payroll_active_periods_read_self_or_manager" ON public."time_payroll_active_periods" USING (((profile_id = (select auth.uid())) OR private.can_manage_time_payroll_profile(profile_id)));
ALTER POLICY "user_locations_select_authorized" ON public."user_locations" USING ((private.is_active_user() AND ((user_id = (select auth.uid())) OR private.can_view_profile(user_id))));
ALTER POLICY "time_segments_read_self_or_manager" ON public."time_segments" USING (((profile_id = (select auth.uid())) OR private.can_manage_time_payroll_profile(profile_id)));
ALTER POLICY "financial_transactions_read_self_or_manager" ON public."financial_transactions" USING (((profile_id = (select auth.uid())) OR private.can_manage_time_payroll_profile(profile_id)));
ALTER POLICY "payroll_slips_read_self_or_manager" ON public."payroll_slips" USING (((profile_id = (select auth.uid())) OR private.can_manage_time_payroll_profile(profile_id)));
ALTER POLICY "income_expense_approval_requests_read" ON public."income_expense_approval_requests" USING ((private.can_access_business_modules() AND (can_access_super_admin_features() OR (requested_by_user_id = (select auth.uid())) OR can_access_location(location_id)) AND private.history_terminal_row_visible(request_status, COALESCE(decided_at, updated_at))));
ALTER POLICY "stock_entry_approval_requests_read" ON public."stock_entry_approval_requests" USING ((private.can_access_business_modules() AND (can_access_super_admin_features() OR (requested_by_user_id = (select auth.uid())) OR can_access_location(location_id) OR ((target_location_id IS NOT NULL) AND can_access_location(target_location_id))) AND private.history_terminal_row_visible(request_status, COALESCE(decided_at, updated_at))));
ALTER POLICY "stock_product_approval_requests_read" ON public."stock_product_approval_requests" USING ((private.can_access_business_modules() AND (can_access_super_admin_features() OR (requested_by_user_id = (select auth.uid()))) AND private.history_terminal_row_visible(request_status, COALESCE(decided_at, updated_at))));
ALTER POLICY "cash transfer delete requests read" ON public."cash_transfer_delete_requests" USING ((private.can_access_business_modules() AND (private.can_access_super_admin_features() OR (requested_by_user_id = (select auth.uid())) OR private.can_access_location(source_location_id)) AND private.history_terminal_row_visible(request_status, COALESCE(decided_at, updated_at))));
