import { masterError, masterResult, type MasterWrite } from "@/lib/master-data";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { createSupabaseBrowserClient } from "@/lib/supabase-browser";
import type { Customer } from "@/types";
import { readAllSupabaseRows } from "@/lib/supabase-pages";

export function useCustomers() {
  const queryClient = useQueryClient();
  const supabase = createSupabaseBrowserClient();

  const { data: customers, isLoading, error, isError, isFetching, refetch } = useQuery({
    queryKey: ["customers"],
    queryFn: async () => {
      const data = await readAllSupabaseRows((from, to) => supabase
        .from("customers")
        .select(`
          *,
          customer_contacts (*),
          customer_bank_accounts (*),
          customer_farms (*)
        `)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to));
      
      // Transform Supabase data to our Customer type
      return data.map((row: any) => ({
        id: row.id,
        clientTempId: row.client_temp_id,
        legacyRecId: row.legacy_rec_id,
        legacyMemberId: row.legacy_member_id,
        class: row.class,
        mainName: row.main_name,
        fscStatus: row.fsc_status,
        startingPointsDate: row.starting_points_date,
        defaultLocationId: row.default_location_id,
        createdByUserId: row.created_by_user_id,
        createdByName: row.created_by_name,
        createdByPhone: row.created_by_phone,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        syncStatus: row.sync_status,
        idempotencyKey: row.idempotency_key,
        revisionNo: row.revision_no,
        recordStatus: row.record_status,
        contacts: row.customer_contacts?.map((c: any) => ({
          id: c.id,
          phone: c.phone
        })) || [],
        bankAccounts: row.customer_bank_accounts?.map((b: any) => ({
          id: b.id,
          bankName: b.bank_name,
          accountName: b.account_name,
          accountNumber: b.account_number,
          isPrimary: b.is_primary
        })) || [],
        farms: row.customer_farms?.map((f: any) => ({
          id: f.id,
          ownerName: f.owner_name ?? "",
          address: f.address ?? "",
          cardNumber: f.card_number ?? ""
        })) || []
      })) as Customer[];
    }
  });

  const addCustomer = useMutation({
    mutationFn: async (customer: MasterWrite<Customer>) => {
      const { data, error } = await supabase.rpc("save_customer_master_data", {
        payload: customerWritePayload(customer),
      });

      if (error) throw masterError(error, "บันทึก");
      return masterResult(data);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["customers"] })
  });

  const updateCustomer = useMutation({
    mutationFn: async (customer: MasterWrite<Customer>) => {
      const { data, error } = await supabase.rpc("save_customer_master_data", {
        payload: customerWritePayload(customer, customer.id),
      });

      if (error) throw masterError(error, "บันทึก");
      return masterResult(data, customer.id);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["customers"] })
  });

  const deleteCustomer = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.rpc('delete_master_data', { p_kind: 'customer', p_id: id });
      if (error) throw masterError(error, "ลบ");
      return masterResult(data, id);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["customers"] })
  });

  return {
    customers: customers ?? [],
    isLoading,
    error,
    isError,
    isFetching,
    refetch,
    addCustomer,
    updateCustomer,
    deleteCustomer
  };
}

function customerWritePayload(customer: MasterWrite<Customer>, customerId?: string) {
  return {
    customerId,
    clientTempId: customer.clientTempId,
    legacyRecId: customer.legacyRecId,
    legacyMemberId: customer.legacyMemberId,
    class: customer.class,
    mainName: customer.mainName,
    fscStatus: customer.fscStatus,
    startingPointsDate: customer.startingPointsDate,
    defaultLocationId: customer.defaultLocationId ?? null,
    idempotencyKey: customer.idempotencyKey,
    ...(customerId ? { requestId: customer.requestId, expectedRevisionNo: customer.revisionNo } : {}),
    contacts: (customer.contacts ?? []).map(({ phone }) => ({ phone })),
    bankAccounts: (customer.bankAccounts ?? []).map((account) => ({
      bankName: account.bankName,
      accountNumber: account.accountNumber,
      accountName: account.accountName,
      isPrimary: account.isPrimary,
    })),
    farms: (customer.farms ?? []).map((farm) => ({
      ownerName: farm.ownerName,
      address: farm.address,
      cardNumber: farm.cardNumber,
    })),
  };
}
