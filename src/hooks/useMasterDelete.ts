import { useEffect, useRef } from "react";
import { toast } from "sonner";
import appSwal, { swalButtonClasses } from "@/lib/swal";
import { useMasterLifetime } from "./useMasterLifetime";

export function useMasterDelete(remove: (id: string) => Promise<unknown>) {
  const alive = useMasterLifetime();
  const current = useRef<HTMLElement | null>(null);
  useEffect(() => () => {
    if (current.current && appSwal.getPopup() === current.current) appSwal.close();
    current.current = null;
  }, []);

  return async (row: { id: string; mainName: string }) => {
    let popup: HTMLElement | null = null;
    const ownsPopup = () => alive.current && popup !== null && appSwal.getPopup() === popup;
    const result = await appSwal.fire({
      title: "ยืนยันการลบ", text: `ยืนยันลบข้อมูล "${row.mainName}"?`, icon: "warning",
      willOpen: element => {
        popup = element;
        current.current = element;
        element.setAttribute("role", "alertdialog");
      },
      showCancelButton: true, confirmButtonText: "ลบข้อมูล", cancelButtonText: "ยกเลิก",
      customClass: swalButtonClasses, showLoaderOnConfirm: true,
      allowOutsideClick: () => !appSwal.isLoading(), allowEscapeKey: () => !appSwal.isLoading(),
      preConfirm: async () => {
        if (!ownsPopup()) return false;
        try { await remove(row.id); return ownsPopup(); }
        catch (error) {
          if (ownsPopup()) appSwal.showValidationMessage(error instanceof Error ? error.message : "ลบไม่สำเร็จ");
          return false;
        }
      },
    });
    if (result.isConfirmed && alive.current && current.current === popup) toast.success("ลบข้อมูลสำเร็จ");
  };
}
