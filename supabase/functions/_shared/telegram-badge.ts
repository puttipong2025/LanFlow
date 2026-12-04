export type TelegramConfig = {
  enabled: boolean;
  chatId: string;
  startTime: string;
  endTime: string;
  intervalMinutes: number;
  tokenConfigured: boolean;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  updatedAt: string;
  updatedByName: string | null;
};

export type TelegramCashAlert = {
  locationId: string;
  locationName: string;
  currentValue: number;
  minimumValue: number;
  calculatedAt: string;
};

function timeLabel(value: Date) {
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(value);
}

export function formatTelegramCashAlertDigest(
  alerts: TelegramCashAlert[],
  generatedAt = new Date(),
) {
  const visible = alerts.filter((item) =>
    Number.isFinite(item.currentValue) && Number.isFinite(item.minimumValue)
    && item.currentValue < item.minimumValue
    && Number.isFinite(Date.parse(item.calculatedAt))
  ).sort((left, right) =>
    left.locationName.localeCompare(right.locationName, "th")
    || left.locationId.localeCompare(right.locationId)
  );
  if (visible.length === 0) return [];

  const header = `⚠️ LanFlow · รับ–จ่ายสุทธิสะสมต่ำกว่าเกณฑ์\n${timeLabel(generatedAt)}`;
  const messages: string[] = [];
  let current = header;
  for (const item of visible) {
    const section = [
      `📍 ${item.locationName}`,
      `• รับ–จ่ายสุทธิสะสม ${item.currentValue.toLocaleString("th-TH")} บาท`,
      `  เกณฑ์ขั้นต่ำ ${item.minimumValue.toLocaleString("th-TH")} บาท`,
      `  ข้อมูล ณ ${timeLabel(new Date(item.calculatedAt))}`,
    ].join("\n");
    if (`${header}\n\n${section}`.length > 4096) {
      throw new Error("Telegram cash alert contains an oversized section");
    }
    if (`${current}\n\n${section}`.length > 3800 && current !== header) {
      messages.push(current);
      current = header;
    }
    current += `\n\n${section}`;
  }
  messages.push(current);
  return messages;
}
