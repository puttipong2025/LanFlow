const cache = new Map<string, string>();

/** Embedded faces survive the HTML -> SVG -> canvas conversion, including offline. */
export async function laoReceiptFonts(signal?: AbortSignal) {
  const assets = [
    ["NotoSansLao.ttf", "LanFlowReceiptLao", "100 900"],
    ["NotoSansThai-Regular.ttf", "LanFlowReceiptThai", "400"],
    ["NotoSansThai-Bold.ttf", "LanFlowReceiptThai", "700 900"],
  ];
  const styles = await Promise.all(assets.map(async ([file, family, weight]) => {
    let data = cache.get(file);
    if (!data) {
      const timeout = AbortSignal.timeout(15_000);
      const response = await fetch(`/fonts/${file}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      if (!response.ok) throw new Error("โหลดฟอนต์สำหรับ PDF ภาษาลาวไม่สำเร็จ");
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length < 12 || bytes[0] !== 0 || bytes[1] !== 1 || bytes[2] !== 0 || bytes[3] !== 0) {
        throw new Error("ไฟล์ฟอนต์สำหรับ PDF ภาษาลาวไม่ถูกต้อง");
      }
      // A TTF header alone cannot prove that the browser can decode the face.
      // Cache only a usable font, so a damaged response cannot poison every retry.
      try { await new FontFace(family, bytes, { weight }).load(); }
      catch { throw new Error("ไฟล์ฟอนต์สำหรับ PDF ภาษาลาวไม่ถูกต้อง"); }
      signal?.throwIfAborted();
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      }
      data = btoa(binary);
      cache.set(file, data);
    }
    return `@font-face{font-family:${family};src:url(data:font/ttf;base64,${data}) format('truetype');font-weight:${weight};font-style:normal}`;
  }));
  return `<style>${styles.join("\n")}body{font-family:LanFlowReceiptLao,LanFlowReceiptThai,sans-serif;line-height:1.6}.campaign{font-family:LanFlowReceiptThai,sans-serif;line-height:1.35}</style>`;
}
