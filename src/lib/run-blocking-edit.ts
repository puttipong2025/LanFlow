/** Native modal keeps loading above existing dialogs and makes the page inert. */
export async function runBlockingEdit<T>(action: (signal: AbortSignal) => Promise<T>, title = "กำลังโหลดข้อมูลเพื่อแก้ไข..."): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const dialog = document.createElement("dialog");
  dialog.className = "fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-transparent p-0";
  dialog.setAttribute("aria-label", title);
  dialog.setAttribute("aria-busy", "true");
  dialog.tabIndex = -1;
  dialog.innerHTML = `<div class="fixed inset-0 flex items-center justify-center bg-ink/50 p-4">
    <div class="flex w-full max-w-sm flex-col items-center gap-4 rounded-xl bg-white p-6 text-center text-ink shadow-2xl">
      <span aria-hidden="true" class="size-10 rounded-full border-4 border-mint border-t-river motion-safe:animate-spin"></span>
      <p role="status" class="text-pretty text-lg font-semibold"></p>
    </div>
  </div>`;
  dialog.querySelector("p")!.textContent = title;
  dialog.addEventListener("cancel", event => { event.preventDefault(); event.stopPropagation(); });
  dialog.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); }
  });
  try {
    document.body.append(dialog);
    dialog.showModal();
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const error = new Error("หมดเวลาโหลดข้อมูลเพื่อแก้ไข กรุณาลองใหม่");
        // Settle the deadline first: abort listeners may settle the read synchronously.
        reject(error);
        controller.abort(error);
      }, 30_000);
    });
    return await Promise.race([action(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
    controller.abort();
    dialog.close();
    dialog.remove();
  }
}
