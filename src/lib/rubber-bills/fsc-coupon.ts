import { escapeReceiptValue } from "@/lib/currency/receipt-payment";
import { FSC_QR_DATA } from "./fsc-qr-data";

const FSC_COUPON_CSS = `.campaign{font-size:15px;margin-top:12px;border-top:2px dashed #000;padding-top:7px;padding-bottom:2px;break-inside:avoid}
.campaign h2{font-size:15px;line-height:1.5;text-align:center;margin:3px 0 0;font-weight:800}
.campaign .intro{text-align:center;margin:0 0 5px;font-weight:700;font-size:15px}
.campaign .docs{font-size:15px;line-height:1.65;margin:5px 0}
.campaign .docs p{margin:1px 0}
.campaign .deadline{border:2px solid #000;text-align:center;padding:4px;margin:6px 0;font-size:15px;font-weight:800}
.campaign .apply{text-align:center;font-size:15px;margin:6px 0 12px;line-height:1.65}
.campaign .line-qr{display:block;width:34mm;height:34mm;margin:4px auto;background:#fff;filter:grayscale(1) brightness(0.7) contrast(10)}
.campaign .line-id{font-size:15px;font-weight:800;line-height:1.5}
.campaign .apply p{margin:2px 0}
.coupons{border:1.5px dashed #000;position:relative;width:100%}
.coupon{position:relative;padding:12px 10px;text-align:center;min-width:0}
.coupon+.coupon{border-top:1.5px dashed #000}
.coupon h3{font-size:15px;margin:0;font-weight:800}
.coupon .rate{font-size:15px;margin:2px 0 0;overflow-wrap:anywhere}
.coupon .extra{font-size:30px;font-weight:800;line-height:1.5;white-space:nowrap;margin-top:5px}
.coupon .extra-wide{font-size:20px}
.coupon .unit{font-size:15px;font-weight:700}
.coupon .redeem{font-size:15px;line-height:1.65;margin:6px 0 0}
.coupon .recipient{text-align:left;font-size:15px;line-height:2.2;margin:8px 0 4px}
.coupon .recipient > div{display:flex;align-items:baseline;gap:6px}
.coupon .write-line{flex:1;border-bottom:1px dotted #000}
.scissors{position:absolute;left:50%;top:-12px;transform:translateX(-50%);background:#fff;font-size:15px;line-height:22px;padding:0 5px;white-space:nowrap}
`;

export function fscBonus(weight: number, rate: 1 | 1.5) {
  if (!Number.isFinite(weight) || weight < 0 || weight > 1e9) throw new Error("น้ำหนักคูปองไม่ถูกต้อง");
  return Math.round(Math.round(weight * 100) * (rate === 1 ? 100 : 150) / 100) / 100;
}

export function renderFscCoupon(model: { netWeight: number; referenceNo: string }) {
  const amount = (rate: 1 | 1.5) => {
    const value = fscBonus(model.netWeight, rate).toLocaleString("th-TH", { maximumFractionDigits: 2 });
    return `<div class="extra${value.length > 10 ? " extra-wide" : ""}">+${value} <span class="unit">บาท</span></div>`;
  };
  return `<style>${FSC_COUPON_CSS}</style><section class="campaign">
  <h2>สมัครสมาชิกโครงการ<br>ยางมาตรฐาน FSC</h2>
  <p class="intro">เตรียมเอกสาร รับสิทธิ์เงินเพิ่ม</p>
  <div class="docs">
    <p><b>1.</b> สำเนาบัตรประชาชน</p>
    <p><b>2.</b> สำเนาสมุดเกษตรกร (1 อย่าง)<br>สมุดเขียว / สมุดเหลือง</p>
    <p><b>3.</b> สำเนาเอกสารสิทธิ์ที่ดิน (1 อย่าง)<br>โฉนด / น.ส.3 / ส.ป.ก. / ภ.บ.ท.5</p>
    <p><b>4.</b> พิกัด X, Y ของแปลงสวนยาง</p>
    <p><b>5.</b> รูปถ่ายแปลงสวนยาง</p>
  </div>
  <p style="font-size:15px;font-weight:800;margin:5px 0">เอกสารยังไม่ครบ? ยื่นข้อ 1–2 ก่อนได้</p>
  <div class="deadline">หมดเขต 20 ธันวาคม 2569</div>
  <div class="apply"><p><b>สแกน QR หรือแอด LINE</b></p>
    <img class="line-qr" src="data:image/png;base64,${FSC_QR_DATA}" alt="QR สำหรับเพิ่มเพื่อน LINE" width="129" height="129">
    <div class="line-id">@607skegi</div>
    <p>เพื่อสมัครและส่งเอกสาร</p>
    <p><b>หรือสมัครที่ลานสาขาใกล้บ้าน</b></p>
  </div>
  <div class="coupons">
    <article class="coupon"><div><h3>คูปองรับเงิน<br>เอกสารครบ</h3><div class="rate">เพิ่ม 1.50 บาท/กก. ${escapeReceiptValue(model.referenceNo)}</div></div>${amount(1.5)}<p class="redeem">รับเงินที่ลานใกล้บ้าน<br>หรือส่งเลขบัญชีธนาคาร<br>มาทาง LINE @607skegi</p><div class="recipient"><div>ชื่อ–นามสกุลผู้รับ <span class="write-line"></span></div><div>เบอร์โทร <span class="write-line"></span></div></div><p class="redeem"><b>สมุดเกษตรกร 1 เล่ม รวมคูปองวันเดียวกันได้ (ชั่งหลายรอบ) • 1 บิลรับสิทธิ์ได้ครั้งเดียว</b></p></article>
    <article class="coupon"><span class="scissors">✂ ตัดตามรอยประ</span><div><h3>คูปองรับเงิน<br>ยื่นเอกสารข้อ 1–2</h3><div class="rate">เพิ่ม 1 บาท/กก. ${escapeReceiptValue(model.referenceNo)}</div></div>${amount(1)}<p class="redeem">รับเงินที่ลานใกล้บ้าน<br>หรือส่งเลขบัญชีธนาคาร<br>มาทาง LINE @607skegi</p><div class="recipient"><div>ชื่อ–นามสกุลผู้รับ <span class="write-line"></span></div><div>เบอร์โทร <span class="write-line"></span></div></div><p class="redeem"><b>สมุดเกษตรกร 1 เล่ม รวมคูปองวันเดียวกันได้ (ชั่งหลายรอบ) • 1 บิลรับสิทธิ์ได้ครั้งเดียว</b></p></article>
  </div>
  </section>`;
}
