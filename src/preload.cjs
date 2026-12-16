// Panele açılan tek köprü: fişi seçilen kâğıtla yazdırmak (window.detayDesktop.print).
// Mac: yazdır penceresi panelin istediği kâğıt ve yönle açılır. Windows: pencere CSS @page boyunu ve
// istenen kâğıdı yok sayar; fiş seçilmiş yazıcıya doğrudan basılır (main.cjs, panel: apps/panel/src/lib/print-paper.ts).

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("detayDesktop", {
  /** @param {{ paper: "a4" | "a5" }} opts */
  print: (opts) => ipcRenderer.invoke("detay:print", { paper: opts && opts.paper }),
});
