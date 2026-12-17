import { useQuery } from "@tanstack/react-query";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Location } from "@/types";
import { locationPurchaseUi } from "@/lib/lanflow/purchase-ui";
import { locationKipSettings } from "@/lib/currency/settings";
import { locationFscSettings } from "@/lib/rubber-bills/fsc-settings";

type LocationRow = {
  id: string;
  name: string;
  code: string | null;
  is_active: boolean;
  show_rubber_ui?: boolean;
  show_cassava_ui?: boolean;
  show_dried_cassava_ui?: boolean;
  purchase_ui_revision?: number;
  show_kip_ui?: boolean; kip_exchange_rate?: number | null; kip_ui_revision?: number;
  show_fsc_coupon?: boolean; fsc_coupon_revision?: number;
};

export function mapLocationRow(row: LocationRow): Location {
  return {
    id: row.id,
    name: row.name,
    code: row.code ?? "",
    active: row.is_active,
    purchaseUi: locationPurchaseUi(row),
    kipSettings: locationKipSettings(row),
    fscSettings: locationFscSettings(row),
  };
}

export function useLocations() {
  const supabase = createSupabaseBrowserClient();

  const query = useQuery({
    queryKey: ["locations"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("locations")
        .select("id,name,code,is_active,show_rubber_ui,show_cassava_ui,show_dried_cassava_ui,purchase_ui_revision,show_kip_ui,kip_exchange_rate,kip_ui_revision,show_fsc_coupon,fsc_coupon_revision,rubber_bill_mode,fsc_rate,fsc_notice")
        .order("name", { ascending: true });

      if (error) throw new Error(error.message || JSON.stringify(error));

      return (data || []).map(mapLocationRow);
    },
  });

  return {
    locations: query.data || [],
    isLoading: query.isLoading,
    error: query.error,
  };
}
