export function weakPasswordMessage(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error) || error.code !== "weak_password") return null;
  return "รหัสผ่านนี้ไม่ปลอดภัย กรุณาใช้รหัสผ่านอื่นที่คาดเดายากขึ้น";
}
