// Detay Alüminyum masaüstü uygulaması (Mac + Windows).
// İnce kabuk: paneli (panel.hasdetayaluminyum.com) kendi penceresinde açar. Ekranlar sunucudan
// geldiği için panel güncellenince uygulama da güncellenmiş olur; kabuğun kendisi electron-updater
// ile arka planda güncellenir.
// Panel tarayıcıları dışarıda tutar, yalnız bu uygulamayı içeri alır: tanıma işareti kullanıcı
// aracısının sonundaki "DetayMasaustu/<sürüm>" (Detay panel deposunda apps/panel/src/lib/desktop.ts ile aynı olmalı).

const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, session, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const PANEL_URL = process.env.DETAY_PANEL_URL || "https://panel.hasdetayaluminyum.com";
const PANEL_ORIGIN = new URL(PANEL_URL).origin;
const UA_MARK = `DetayMasaustu/${app.getVersion()}`;
const UPDATE_EVERY_MS = 4 * 60 * 60 * 1000;
const PRELOAD = path.join(__dirname, "preload.cjs");

// Fiş kâğıtları: A5 yatay (A4'ün yarısı, 210 × 148 mm) ya da A4 dikey
const PAPERS = {
  a5: { pageSize: "A5", landscape: true, label: "A5 fişler (yarım kâğıt)" },
  a4: { pageSize: "A4", landscape: false, label: "A4 fişler" },
};

// Windows'un yazdır penceresi uygulamanın istediği kâğıdı yok sayıp yazıcının varsayılanını (A4)
// seçer; A5 fiş A4 gibi çıkar. Windows'ta fiş pencere açılmadan, seçilmiş yazıcıya istenen kâğıtla
// basılır. Her kâğıdın yazıcısı ilk baskıda bir kez sorulur, hatırlanır (Dosya › Fiş yazıcılarını değiştir).
const DIRECT_PRINT = process.platform === "win32";

/** @type {BrowserWindow | null} */
let mainWindow = null;

// Tek kopya: ikinci kez açılırsa mevcut pencere öne gelir
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  app.whenReady().then(start);
}

function start() {
  const ses = session.defaultSession;
  ses.setUserAgent(`${ses.getUserAgent()} ${UA_MARK}`);

  // Panel yalnız pano, bildirim ve tam ekran ister; kamera, mikrofon, konum kapalı
  const allowed = new Set(["clipboard-read", "clipboard-sanitized-write", "notifications", "fullscreen"]);
  ses.setPermissionRequestHandler((wc, permission, callback) => {
    callback(isPanelUrl(wc.getURL()) && allowed.has(permission));
  });

  ipcMain.handle("detay:print", (event, opts) => printPage(event, opts));

  Menu.setApplicationMenu(buildMenu());
  createWindow();
  setupUpdates();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else mainWindow?.show();
  });
}

// Mac'te pencere kapansa da uygulama Dock'ta açık kalır (Slack gibi)
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// --- Pencere ---------------------------------------------------------------

function createWindow() {
  const bounds = readBounds();
  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: "Detay Alüminyum",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0D0D0F" : "#F2F2F4",
    autoHideMenuBar: process.platform !== "darwin",
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      preload: PRELOAD,
    },
  });
  if (bounds.maximized) mainWindow.maximize();

  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("close", () => saveBounds(mainWindow));
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  guardNavigation(mainWindow.webContents);
  mainWindow.webContents.on("did-fail-load", (_e, code, description, url, isMainFrame) => {
    // -3: kullanıcı başka sayfaya geçti (iptal), hata değil
    if (!isMainFrame || code === -3) return;
    showOffline(description, url);
  });

  mainWindow.loadURL(PANEL_URL);
}

/** Panel dışına giden bağlantılar (WhatsApp, harita, e-posta) varsayılan tarayıcıda açılır */
function guardNavigation(contents) {
  contents.on("will-navigate", (event, url) => {
    if (isPanelUrl(url) || url.startsWith("file:")) return;
    event.preventDefault();
    openExternal(url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    // Panelin kendi yeni sekmeleri (yazdırma, fiş, PDF) uygulama içinde ayrı pencerede açılır
    if (isPanelUrl(url)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          autoHideMenuBar: process.platform !== "darwin",
          webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: PRELOAD },
        },
      };
    }
    openExternal(url);
    return { action: "deny" };
  });
  contents.on("did-create-window", (child) => guardNavigation(child.webContents));
}

// --- Yazdırma ---------------------------------------------------------------

/** Paneldeki "Çıktı al": Mac'te yazdır penceresi seçilen kâğıt ve yönle açılır; Windows'ta fiş
 * pencere açılmadan o kâğıdın yazıcısına basılır */
async function printPage(event, opts) {
  const key = opts && PAPERS[opts.paper] ? opts.paper : "a5";
  const paper = PAPERS[key];
  const contents = event.sender;
  if (!isPanelUrl(event.senderFrame?.url || contents.getURL())) return { ok: false, reason: "origin" };
  /** @type {Electron.WebContentsPrintOptions} */
  const options = {
    silent: false,
    printBackground: true,
    pageSize: paper.pageSize,
    landscape: paper.landscape,
    margins: { marginType: "none" },
  };
  if (DIRECT_PRINT) {
    const deviceName = await printerFor(key, contents);
    if (!deviceName) return { ok: false, reason: "cancelled" };
    options.silent = true;
    options.deviceName = deviceName;
  }
  return new Promise((resolve) => {
    contents.print(options, (ok, reason) => resolve({ ok, reason: reason || undefined }));
  });
}

const printersFile = () => path.join(app.getPath("userData"), "yazicilar.json");

/** Kâğıt → yazıcı adı ({ a5: "...", a4: "..." }) */
function readPrinters() {
  try {
    return JSON.parse(fs.readFileSync(printersFile(), "utf8")) || {};
  } catch {
    return {};
  }
}

function savePrinters(map) {
  try {
    fs.writeFileSync(printersFile(), JSON.stringify(map));
  } catch {
    // yazılamazsa bir sonraki baskıda yine sorulur
  }
}

/** Kâğıdın kayıtlı yazıcısı (hâlâ kuruluysa); yoksa kullanıcıya sorulur */
async function printerFor(key, contents) {
  const printers = await contents.getPrintersAsync();
  const saved = readPrinters()[key];
  if (saved && printers.some((p) => p.name === saved)) return saved;
  const win = BrowserWindow.fromWebContents(contents) || undefined;
  if (printers.length === 0) {
    await dialog.showMessageBox(win, {
      type: "warning",
      message: "Yazıcı bulunamadı",
      detail: "Bilgisayara kurulu yazıcı yok. Yazıcıyı Windows ayarlarından ekleyip yeniden deneyin.",
    });
    return null;
  }
  const list = printers.slice(0, 10);
  const { response } = await dialog.showMessageBox(win, {
    type: "question",
    title: "Fiş yazıcısı",
    message: `${PAPERS[key].label} hangi yazıcıdan çıksın?`,
    detail:
      "Seçim hatırlanır: fiş her seferinde bu yazıcıya, doğru kâğıtla, pencere açılmadan basılır. " +
      "Değiştirmek için: Dosya › Fiş yazıcılarını değiştir.",
    buttons: [...list.map((p) => p.displayName || p.name), "Vazgeç"],
    cancelId: list.length,
  });
  if (response >= list.length) return null;
  const name = list[response].name;
  savePrinters({ ...readPrinters(), [key]: name });
  return name;
}

/** Menü: kayıtlı fiş yazıcılarını unutur; sonraki baskıda yeniden sorulur */
function resetPrinters() {
  savePrinters({});
  dialog.showMessageBox(mainWindow || undefined, {
    type: "info",
    message: "Fiş yazıcıları sıfırlandı",
    detail: "Bir sonraki A4 ve A5 baskısında yazıcı yeniden sorulacak.",
  });
}

function isPanelUrl(url) {
  try {
    return new URL(url).origin === PANEL_ORIGIN;
  } catch {
    return false;
  }
}

function openExternal(url) {
  try {
    const { protocol } = new URL(url);
    if (["https:", "http:", "mailto:", "tel:"].includes(protocol)) shell.openExternal(url);
  } catch {
    // geçersiz adres: yok say
  }
}

function showOffline(description, url) {
  if (!mainWindow) return;
  const target = isPanelUrl(url) ? url : PANEL_URL;
  mainWindow.loadFile(path.join(__dirname, "offline.html"), {
    query: { u: target, e: description || "" },
  });
}

// Pencere boyutu ve yeri bir sonraki açılışta aynı kalsın
const boundsFile = () => path.join(app.getPath("userData"), "pencere.json");

function readBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(boundsFile(), "utf8"));
    if (b.width >= 1024 && b.height >= 640) return b;
  } catch {
    // ilk açılış
  }
  return { width: 1440, height: 900 };
}

function saveBounds(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const maximized = win.isMaximized();
    const b = maximized ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(boundsFile(), JSON.stringify({ ...b, maximized }));
  } catch {
    // yazılamazsa önemli değil
  }
}

// --- Menü ------------------------------------------------------------------

function buildMenu() {
  const mac = process.platform === "darwin";
  const goHome = () => mainWindow?.loadURL(PANEL_URL);
  /** @type {import("electron").MenuItemConstructorOptions[]} */
  const template = [];
  if (mac) {
    template.push({
      label: "Detay",
      submenu: [
        { role: "about", label: "Detay hakkında" },
        { label: "Güncellemeleri denetle…", click: () => checkUpdatesManually() },
        { type: "separator" },
        { role: "hide", label: "Detay'ı gizle" },
        { role: "hideOthers", label: "Diğerlerini gizle" },
        { role: "unhide", label: "Tümünü göster" },
        { type: "separator" },
        { role: "quit", label: "Detay'dan çık" },
      ],
    });
  } else {
    template.push({
      label: "Dosya",
      submenu: [
        { label: "Fiş yazıcılarını değiştir…", click: () => resetPrinters() },
        { label: "Güncellemeleri denetle…", click: () => checkUpdatesManually() },
        { type: "separator" },
        { role: "quit", label: "Çıkış" },
      ],
    });
  }
  template.push(
    {
      label: "Düzen",
      submenu: [
        { role: "undo", label: "Geri al" },
        { role: "redo", label: "Yinele" },
        { type: "separator" },
        { role: "cut", label: "Kes" },
        { role: "copy", label: "Kopyala" },
        { role: "paste", label: "Yapıştır" },
        { role: "selectAll", label: "Tümünü seç" },
      ],
    },
    {
      label: "Görünüm",
      submenu: [
        { role: "reload", label: "Yenile" },
        { type: "separator" },
        { role: "zoomIn", label: "Yakınlaştır" },
        { role: "zoomOut", label: "Uzaklaştır" },
        { role: "resetZoom", label: "Gerçek boyut" },
        { type: "separator" },
        { role: "togglefullscreen", label: "Tam ekran" },
      ],
    },
    {
      label: "Git",
      submenu: [
        { label: "Ana sayfa", accelerator: "CmdOrCtrl+Shift+H", click: goHome },
        {
          label: "Geri",
          accelerator: mac ? "Cmd+[" : "Alt+Left",
          click: () => mainWindow?.webContents.navigationHistory.goBack(),
        },
        {
          label: "İleri",
          accelerator: mac ? "Cmd+]" : "Alt+Right",
          click: () => mainWindow?.webContents.navigationHistory.goForward(),
        },
      ],
    },
    {
      role: "window",
      label: "Pencere",
      submenu: mac
        ? [
            { role: "minimize", label: "Küçült" },
            { role: "zoom", label: "Büyüt" },
            { type: "separator" },
            { role: "front", label: "Tümünü öne getir" },
          ]
        : [
            { role: "minimize", label: "Küçült" },
            { role: "close", label: "Kapat" },
          ],
    },
  );
  return Menu.buildFromTemplate(template);
}

// --- Güncelleme ------------------------------------------------------------

let updater = null;
let manualCheck = false;

function setupUpdates() {
  if (!app.isPackaged) return;
  try {
    updater = require("electron-updater").autoUpdater;
  } catch {
    return;
  }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;

  updater.on("update-downloaded", async (info) => {
    manualCheck = false;
    const { response } = await dialog.showMessageBox({
      type: "info",
      buttons: ["Şimdi yeniden başlat", "Sonra"],
      defaultId: 0,
      cancelId: 1,
      message: `Detay Alüminyum ${info.version} hazır`,
      detail: "Yeni sürüm indirildi. Şimdi yeniden başlatabilir ya da uygulamayı kapattığınızda kurulmasını bekleyebilirsiniz.",
    });
    if (response === 0) updater.quitAndInstall();
  });
  updater.on("update-not-available", () => {
    if (!manualCheck) return;
    manualCheck = false;
    dialog.showMessageBox({ type: "info", message: "Detay Alüminyum güncel", detail: `Sürüm ${app.getVersion()}` });
  });
  updater.on("error", (err) => {
    if (!manualCheck) return;
    manualCheck = false;
    dialog.showMessageBox({
      type: "warning",
      message: "Güncelleme denetlenemedi",
      detail: String(err?.message || err),
    });
  });

  const check = () => updater.checkForUpdates().catch(() => {});
  check();
  setInterval(check, UPDATE_EVERY_MS);
}

function checkUpdatesManually() {
  if (!updater) {
    dialog.showMessageBox({ type: "info", message: "Geliştirme sürümünde güncelleme denetlenmez" });
    return;
  }
  manualCheck = true;
  updater.checkForUpdates().catch(() => {});
}
