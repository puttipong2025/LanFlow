export type PhoneCountry = "TH" | "LA";

export function getPhoneCountry(input: string): PhoneCountry {
  // Local prefixes overlap. Persisted Lao profiles carry an explicit country code.
  return /^\+?856/.test(input.trim()) ? "LA" : "TH";
}

/** Explicit international prefixes take precedence over the selected country. */
export function normalizePhoneToE164(input: string, country: PhoneCountry = "TH"): string {
  const compact = input.trim().replace(/[\s().-]/g, "");
  let phone: string;
  if (/^\+[1-9]\d{9,14}$/.test(compact)) {
    phone = compact;
  } else if (/^(?:66\d{9}|856[1-9]\d{7,9})$/.test(compact)) {
    phone = `+${compact}`;
  } else if (country === "TH" && /^0\d{9}$/.test(compact)) {
    phone = `+66${compact.slice(1)}`;
  } else if (country === "LA" && /^0?(?:20\d{8}|30\d{7,8})$/.test(compact)) {
    phone = `+856${compact.replace(/^0/, "")}`;
  } else {
    throw new Error("กรุณากรอกเบอร์โทรศัพท์ให้ถูกต้อง และเลือกประเทศให้ตรงกับเบอร์");
  }
  if ((phone.startsWith("+66") && !/^\+66\d{9}$/.test(phone))
    || (phone.startsWith("+856") && !/^\+856[1-9]\d{7,9}$/.test(phone))) {
    throw new Error("กรุณากรอกเบอร์โทรศัพท์ให้ถูกต้อง");
  }
  return phone;
}

export function isSupportedMobilePhone(phone: string): boolean {
  return /^\+(?:66[689]\d{8}|856(?:20\d{8}|30\d{7,8}))$/.test(phone);
}

/** Preserve Thai profile identifiers; international profiles retain their country code. */
export function formatProfilePhone(phoneE164: string): string {
  return /^\+66\d{9}$/.test(phoneE164) ? `0${phoneE164.slice(3)}` : phoneE164;
}

