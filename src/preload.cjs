// Panele açılan tek köprü: fişi seçilen kâğıtla yazdırmak (window.detayDesktop.print).
// Sistemin yazdır penceresi CSS'teki @page boyunu yok sayıp yazıcının varsayılan kâğıdını (A4)
// seçer; köprü pencereyi panelin istediği kâğıt ve yönle açtırır (panel: apps/panel/src/lib/print-paper.ts).

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("detayDesktop", {
  /** @param {{ paper: "a4" | "a5" }} opts */
  print: (opts) => ipcRenderer.invoke("detay:print", { paper: opts && opts.paper }),
});
