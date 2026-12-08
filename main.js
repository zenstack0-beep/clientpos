// MAIN PROCESS: window, local data file, automatic daily backup.
const { app, BrowserWindow, ipcMain, dialog, screen, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { spawn } = require('child_process');
const { createUiUpdater } = require('./updater');

// Keep the client release isolated from the developer/test profile so the
// first client launch starts fresh. Later client releases keep this profile.
const productConfig = require('./product.config.json');
const appDataRoot = app.getPath('appData');
const currentUserData = path.join(appDataRoot, productConfig.offline.dataDirectory);
fs.mkdirSync(currentUserData, { recursive: true });
app.setPath('userData', currentUserData);

// Refresh renderer changes and restart the main process while developing.
if (!app.isPackaged) {
  require('electron-reload')(__dirname, {
    electron: path.join(__dirname, 'node_modules', '.bin', 'electron'),
    hardResetMethod: 'exit'
  });
}

// electron-reload starts the replacement process before exiting this one.
// Enforcing the single-instance lock in development makes that replacement
// quit immediately, which can leave the app closed after editing main.js.
// Packaged installs still enforce a single running instance.
if (app.isPackaged && !app.requestSingleInstanceLock()) app.quit();

let win;
let customerWin;
let customerDisplayData = null;
let running = false;
let appIsQuitting = false;
let cfg = { dir: '', time: '02:00', frequency: 'daily', weekday: 1, keep: 30, on: true };

const dataFile = () => path.join(app.getPath('userData'), 'data.json');
const logFile = () => path.join(app.getPath('userData'), 'backup-log.json');
const licenseFile = () => path.join(app.getPath('userData'), 'license.json');
const trialFile = () => path.join(app.getPath('userData'), 'trial.json');
function showOpenDialog(options) {
  const parent = win && !win.isDestroyed() ? win : null;
  return parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options);
}
function showSaveDialog(options) {
  const parent = win && !win.isDestroyed() ? win : null;
  return parent ? dialog.showSaveDialog(parent, options) : dialog.showSaveDialog(options);
}
const productSecurity = require('./product-security');
const LOCAL_TRIAL_MS = 24 * 60 * 60 * 1000;
function readLicense() { try { return JSON.parse(fs.readFileSync(licenseFile(), 'utf8')); } catch (e) { return e.code === 'ENOENT' ? null : { invalidSavedLicense: true }; } }
function writeLicense(data) { fs.mkdirSync(path.dirname(licenseFile()), { recursive: true }); fs.writeFileSync(licenseFile(), JSON.stringify(data), { mode: 0o600 }); }
function readTrial() { try { return JSON.parse(fs.readFileSync(trialFile(), 'utf8')); } catch (e) { return e.code === 'ENOENT' ? null : { invalidTrialRecord: true }; } }
function trialStatus(startIfMissing = false) {
  let trial = readTrial();
  if (!trial && startIfMissing) {
    const startedAt = new Date().toISOString();
    trial = { schemaVersion: 1, productId: productConfig.productId, appId: productConfig.appId, startedAt, expiresAt: new Date(Date.now() + LOCAL_TRIAL_MS).toISOString() };
    fs.mkdirSync(path.dirname(trialFile()), { recursive: true });
    try { fs.writeFileSync(trialFile(), JSON.stringify(trial), { flag: 'wx', mode: 0o600 }); }
    catch (e) { if (e.code !== 'EEXIST') throw e; trial = readTrial(); }
  }
  if (!trial) return { initialized: false, active: false };
  const started = Date.parse(trial.startedAt), expires = Date.parse(trial.expiresAt), now = Date.now();
  if (trial.invalidTrialRecord || trial.schemaVersion !== 1 || trial.productId !== productConfig.productId || trial.appId !== productConfig.appId || !Number.isFinite(started) || !Number.isFinite(expires) || expires <= started || expires - started > LOCAL_TRIAL_MS + 1000 || now < started) {
    return { initialized: true, active: false, type: 'invalid', error: 'The local trial record is invalid.' };
  }
  const active = now < expires;
  return { initialized: true, active, type: 'trial', state: active ? 'active' : 'expired', startedAt: trial.startedAt, expiresAt: trial.expiresAt };
}
function licenseStatus() {
  const l = readLicense();
  if (!l) return trialStatus();
  try { productSecurity.verifyLicense(l); return { initialized: true, active: true, type: 'signed', expiresAt: l.expiresAt || undefined }; }
  catch (e) { return { initialized: true, active: false, type: 'invalid', error: e.message }; }
}
function startLicense() { const current = licenseStatus(); return current.initialized ? current : trialStatus(true); }
ipcMain.handle('license:status', () => licenseStatus());
ipcMain.handle('license:start', () => startLicense());
ipcMain.handle('license:activate', (_e, raw) => { try { const license = JSON.parse(String(raw || '')); productSecurity.verifyLicense(license); writeLicense(license); return { ok: true, status: licenseStatus() }; } catch (e) { return { ok: false, error: e.message }; } });

// Updates are published as a JSON manifest and platform installers on the
// configured HTTPS deployment. Download to a temporary folder, verify the
// digest, then let the platform installer replace the app and relaunch it.
const UPDATE_TIMEOUT_MS = 15000;
function httpsRequest(url, { timeout = UPDATE_TIMEOUT_MS, onResponse } = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try { parsed = new URL(url); } catch { reject(new Error('Invalid update URL')); return; }
    if (parsed.protocol !== 'https:') { reject(new Error('Updates require a secure HTTPS address')); return; }
    const req = https.get(parsed, { headers: { 'User-Agent': `ZenStackCustomerPOS/${app.getVersion()}` } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        const redirected = new URL(res.headers.location, parsed);
        // Static hosts often redirect artifact URLs to a CDN or object store.
        // Permit HTTPS redirects across hosts, while never following a redirect
        // to plaintext HTTP. The installer digest is verified after download.
        if (redirected.protocol !== 'https:') { reject(new Error('Update redirect must remain on a secure HTTPS server')); return; }
        httpsRequest(redirected.toString(), { timeout, onResponse }).then(resolve, reject); return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`Update server returned HTTP ${res.statusCode}`)); return; }
      onResponse ? onResponse(res, resolve, reject) : resolve(res);
    });
    req.setTimeout(timeout, () => req.destroy(new Error('Update server timed out')));
    req.on('error', reject);
  });
}
function compareVersions(a, b) {
  const parts = v => String(v).replace(/^v/, '').split(/[.+-]/).slice(0, 3).map(x => Number.parseInt(x, 10) || 0);
  const av = parts(a), bv = parts(b);
  for (let i = 0; i < 3; i++) if (av[i] !== bv[i]) return av[i] > bv[i] ? 1 : -1;
  return 0;
}
function updatePlatform() {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  if (process.platform === 'win32') return `win32-${arch}`;
  if (process.platform === 'darwin') return `darwin-${arch}`;
  return `${process.platform}-${arch}`;
}
function findUpdateRelease(platforms, platform) {
  if (!platforms || typeof platforms !== 'object') return null;
  const aliases = {
    'win32-x64': ['win32-x64', 'windows-x64', 'win-x64', 'win32', 'windows', 'win'],
    'darwin-x64': ['darwin-x64', 'macos-x64', 'mac-x64', 'darwin', 'macos', 'mac'],
    'darwin-arm64': ['darwin-arm64', 'macos-arm64', 'mac-arm64', 'darwin', 'macos', 'mac']
  };
  for (const key of aliases[platform] || [platform]) {
    const release = platforms[key];
    if (release && typeof release === 'object' && typeof release.url === 'string' && /^[a-f0-9]{64}$/i.test(release.sha256 || '')) return release;
  }
  return null;
}
// ---------------------------------------------------------------------------
// Two update channels share one manifest (public/updates/latest.json):
//  1. LIVE UI UPDATE  : small, verified download of the changed screens (renderer/ files).
//                       No installer, applies in seconds. Used for the daily updates.
//  2. INSTALLER UPDATE: full installer for the new desktop shell (main.js, Electron...).
//                       Only needed when main.js / preload.js / Electron itself changes.
// ---------------------------------------------------------------------------
const resolveManifestUrl = url => productSecurity.resolveManifestUrl(url);
const uiUpdater = createUiUpdater({
  stateDir: path.join(app.getPath('userData'), 'ui-updates'),
  bundledDir: path.join(__dirname, 'renderer'),
  shellVersion: app.getVersion(),
  packaged: app.isPackaged,
  request: httpsRequest,
  compareVersions
});
const rendererFile = name => path.join(uiUpdater.resolveRendererDir().dir, name);

async function fetchManifest(manifestUrl) {
  const target = new URL(resolveManifestUrl(manifestUrl));
  target.searchParams.set('t', Date.now()); // never let a proxy serve an old manifest
  const res = await httpsRequest(target.toString());
  const chunks = [];
  for await (const chunk of res) chunks.push(chunk);
  const manifest = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  productSecurity.verifyManifest(manifest);
  return manifest;
}
function reloadWindows() {
  if (win && !win.isDestroyed()) win.loadFile(rendererFile('index.html'));
  if (customerWin && !customerWin.isDestroyed()) customerWin.loadFile(rendererFile('customer-display.html'));
}

ipcMain.handle('update:check', async (_event, manifestUrl) => {
  try {
    const manifest = await fetchManifest(manifestUrl);
    const newer = compareVersions(manifest.version, app.getVersion()) > 0;
    const release = findUpdateRelease(manifest.platforms, updatePlatform());
    let ui = { supported: false, available: false };
    try { ui = uiUpdater.evaluate(manifest.ui); } catch (e) { ui = { supported: false, available: false, error: e.message }; }
    // A published-but-unbuilt installer must not block the live UI update.
    const installerError = newer && !release ? `No valid installer is published for ${updatePlatform()} yet.` : '';
    return {
      ok: true, currentVersion: app.getVersion(), version: manifest.version, available: newer && !!release,
      installerError, notes: String(manifest.notes || ''), release: newer ? release : null, ui,
      uiRevision: uiUpdater.currentRevision()
    };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('update:status', () => ({
  shellVersion: app.getVersion(), platform: updatePlatform(),
  uiRevision: uiUpdater.currentRevision(), uiSource: uiUpdater.resolveRendererDir().source,
  uiHistory: uiUpdater.history()
}));
ipcMain.handle('update:ui:download', async (_event, manifestUrl) => {
  try {
    const manifest = await fetchManifest(manifestUrl);
    return { ok: true, ...(await uiUpdater.download(resolveManifestUrl(manifestUrl), manifest.ui)) };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('update:ui:apply', () => {
  try {
    const r = uiUpdater.apply();
    if (r.source !== 'live') throw new Error('The downloaded screens could not be activated');
    // On Windows/macOS app.relaunch() may start the replacement before this
    // process releases the single-instance lock. Start a tiny detached
    // handoff instead: it waits for this PID to exit, then launches the app.
    // The new process promotes pending.json during its normal startup path.
    if (process.platform === 'win32') {
      const script = path.join(app.getPath('temp'), `ZenStackCustomerPOS-relaunch-${process.pid}.cmd`);
      fs.writeFileSync(script, `@echo off\r\n:wait\r\ntasklist /FI "PID eq ${process.pid}" 2>NUL | find "${process.pid}" >NUL\r\nif not errorlevel 1 (timeout /t 1 /nobreak >NUL & goto wait)\r\nstart "" "${process.execPath}"\r\ndel "%~f0"\r\n`);
      spawn('cmd.exe', ['/d', '/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else {
      const script = path.join(app.getPath('temp'), `ZenStackCustomerPOS-relaunch-${process.pid}.sh`);
      fs.writeFileSync(script, `#!/bin/sh\nwhile kill -0 ${process.pid} 2>/dev/null; do sleep 1; done\nexec ${shQuote(process.execPath)}\n`, { mode: 0o700 });
      spawn('/bin/sh', [script], { detached: true, stdio: 'ignore' }).unref();
    }
    app.quit();
    return { ok: true, revision: r.revision, restarting: true };
  }
  catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('update:ui:ok', () => { uiUpdater.confirmBoot(); return true; });

// Installer scripts. They run detached after this app quits, replace the app,
// and ALWAYS reopen the POS (the old version if the update failed).
const psQuote = value => `'${String(value).replace(/'/g, "''")}'`;
const shQuote = value => `'${String(value).replace(/'/g, "'\\''")}'`;
const MAC_INSTALL_SCRIPT = [
  '#!/bin/sh',
  'LOG="$HOME/Library/Logs/ZenStackCustomerPOS-update.log"',
  'exec >>"$LOG" 2>&1',
  'echo "== update started $(date)"',
  'ARCHIVE=@@ARCHIVE@@',
  'TARGET=@@TARGET@@',
  'WORK=@@WORK@@',
  'MODE="${1:-}"',
  'MOUNT=""',
  'detach() { [ -z "$MOUNT" ] || /usr/bin/hdiutil detach "$MOUNT" -force >/dev/null 2>&1; MOUNT=""; }',
  'if [ "$MODE" = "--elevated" ]; then',
  '  SRC="$2"; TARGET="$3"; WORK="$4"',
  'else',
  '  /bin/mkdir -p "$WORK"',
  '  i=0; while /usr/bin/pgrep -f "$TARGET/Contents/MacOS" >/dev/null 2>&1 && [ $i -lt 120 ]; do /bin/sleep 1; i=$((i+1)); done',
  '  if /usr/bin/pgrep -f "$TARGET/Contents/MacOS" >/dev/null 2>&1; then echo "POS did not exit before update timeout"; exit 1; fi',
  '  case "$ARCHIVE" in',
  '    *.dmg)',
  '      MOUNT="$WORK/mnt"; /bin/mkdir -p "$MOUNT"',
  '      /usr/bin/hdiutil attach "$ARCHIVE" -nobrowse -readonly -noautoopen -mountpoint "$MOUNT" || { echo "attach failed"; MOUNT=""; /usr/bin/open "$TARGET"; exit 1; }',
  '      SRC="$(/usr/bin/find "$MOUNT" -maxdepth 2 -name "*.app" -print -quit)" ;;',
  '    *)',
  '      /usr/bin/ditto -x -k "$ARCHIVE" "$WORK/x" || { echo "unzip failed"; /usr/bin/open "$TARGET"; exit 1; }',
  '      SRC="$(/usr/bin/find "$WORK/x" -maxdepth 3 -name "*.app" -print -quit)" ;;',
  '  esac',
  'fi',
  '[ -n "$SRC" ] && [ -d "$SRC" ] || { echo "no .app in archive"; detach; [ "$MODE" = "--elevated" ] || /usr/bin/open "$TARGET"; exit 1; }',
  'OK=0',
  'PARENT="$(/usr/bin/dirname "$TARGET")"',
  'BACKUP="$TARGET.update-backup"',
  'STAGE="$PARENT/.ZenStackCustomerPOS-update-stage-$$"',
  'if [ ! -w "$PARENT" ] && [ "$MODE" != "--elevated" ]; then',
  "  /usr/bin/osascript -e 'on run argv",
  ' set installerScript to item 1 of argv',
  ' set sourceApp to item 2 of argv',
  ' set targetApp to item 3 of argv',
  ' set workDir to item 4 of argv',
  ' set shellCommand to "/bin/sh " & quoted form of installerScript & " --elevated " & quoted form of sourceApp & " " & quoted form of targetApp & " " & quoted form of workDir',
  ' do shell script shellCommand with administrator privileges',
  "end run' \"$0\" \"$SRC\" \"$TARGET\" \"$WORK\" && OK=1",
  'else',
  '  /bin/rm -rf "$STAGE"',
  '  if /usr/bin/ditto "$SRC" "$STAGE"; then',
  '    /bin/rm -rf "$BACKUP"',
  '    if [ ! -e "$TARGET" ] || /bin/mv "$TARGET" "$BACKUP"; then',
  '      if /bin/mv "$STAGE" "$TARGET"; then OK=1; /bin/rm -rf "$BACKUP"',
  '      else echo "replacement failed; restoring previous app"; /bin/rm -rf "$TARGET"; [ ! -e "$BACKUP" ] || /bin/mv "$BACKUP" "$TARGET"; fi',
  '    else echo "could not preserve previous app"; fi',
  '  else echo "staging the new app failed; existing app was not changed"; fi',
  '  /bin/rm -rf "$STAGE"',
  'fi',
  'detach',
  'if [ "$MODE" = "--elevated" ]; then [ "$OK" = 1 ] && exit 0 || exit 1; fi',
  'if [ "$OK" = 1 ]; then /usr/bin/xattr -dr com.apple.quarantine "$TARGET" >/dev/null 2>&1; else /usr/bin/osascript -e \'display dialog "The update could not be installed. Your previous app was kept. Check available disk space and app-folder permissions, then try again." buttons {"OK"} default button 1\' >/dev/null 2>&1; fi',
  '/usr/bin/open "$TARGET"',
  '/bin/rm -rf "$WORK"',
  'echo "== update finished ok=$OK"',
  ''
].join('\n');
const WIN_INSTALL_SCRIPT = [
  "$ErrorActionPreference = 'Continue'",
  "$log = Join-Path $env:TEMP 'ZenStackCustomerPOS-update.log'",
  "Start-Transcript -Path $log -Force | Out-Null",
  '$appPath = @@APP@@',
  '$installerPath = @@INSTALLER@@',
  '$installError = $null',
  '$installerExit = 1',
  '$deadline = (Get-Date).AddSeconds(120)',
  'while ((Get-Process -Id @@PID@@ -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 1 }',
  'if (Get-Process -Id @@PID@@ -ErrorAction SilentlyContinue) { $installError = "The POS did not close before the update timeout." }',
  'if (-not $installError) {',
  "  try { $p = Start-Process -FilePath $installerPath -ArgumentList '/S' -PassThru -Wait -ErrorAction Stop; $installerExit = $p.ExitCode } catch { $installError = $_.Exception.Message }",
  '  if ($installerExit -ne 0) {',
  "    Write-Output ('Installer returned ' + $installerExit + '; retrying with Windows elevation.')",
  "    try { $p = Start-Process -FilePath $installerPath -ArgumentList '/S' -Verb RunAs -PassThru -Wait -ErrorAction Stop; $installerExit = $p.ExitCode; $installError = $null } catch { $installError = $_.Exception.Message }",
  '  }',
  '}',
  "Write-Output ('Installer exit code ' + $installerExit)",
  'if ($installerExit -eq 0 -and -not $installError) {',
  '  try { Start-Process -FilePath $appPath -ErrorAction Stop } catch { $installError = $_.Exception.Message }',
  '}',
  'if ($installError -or $installerExit -ne 0) {',
  "  $message = 'Windows could not finish installing the update. The previous app is still available. ' + [string]$installError + ' Check the update log at ' + $log + ' and try again.'",
  "  try { Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show($message, 'Customer POS update') | Out-Null } catch { Write-Output $message }",
  '  try { Start-Process -FilePath $appPath -ErrorAction SilentlyContinue } catch {}',
  '}',
  'Stop-Transcript | Out-Null',
  ''
].join('\r\n');

ipcMain.handle('update:download', async (_event, manifestUrl, release) => {
  try {
    if (!release || typeof release.url !== 'string' || !/^[a-f0-9]{64}$/i.test(release.sha256 || '')) throw new Error('Invalid release information');
    const base = new URL(resolveManifestUrl(manifestUrl));
    const downloadUrl = new URL(release.url, base);
    productSecurity.assertTrustedDownload(downloadUrl);
    if (base.protocol !== 'https:' || downloadUrl.protocol !== 'https:') throw new Error('Installer and manifest must use secure HTTPS addresses');
    const filename = path.basename(decodeURIComponent(downloadUrl.pathname)).replace(/[^A-Za-z0-9._-]+/g, '-');
    if (!filename || filename === '.' || filename === '/') throw new Error('Invalid installer filename');
    if (process.platform === 'win32' && !/\.exe$/i.test(filename)) throw new Error('Windows updates require an .exe installer');
    if (process.platform === 'darwin' && !/\.(dmg|zip)$/i.test(filename)) throw new Error('macOS updates require a .dmg or .zip installer');
    if (process.platform !== 'win32' && process.platform !== 'darwin') throw new Error('Installer updates are supported on Windows and macOS only');

    const updateDir = path.join(app.getPath('temp'), 'ZenStackCustomerPOS-Updates');
    fs.mkdirSync(updateDir, { recursive: true });
    // Remove leftovers from earlier updates (older than a day).
    for (const old of fs.readdirSync(updateDir)) {
      try { const p = path.join(updateDir, old); if (Date.now() - fs.statSync(p).mtimeMs > 86400000) fs.rmSync(p, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    const stamp = Date.now();
    const dest = path.join(updateDir, `ZenStackCustomerPOS-${stamp}-${filename}`);
    const hash = crypto.createHash('sha256');
    let downloadStarted = false;
    try { await httpsRequest(downloadUrl.toString(), { timeout: 180000, onResponse: (res, resolve, reject) => {
      downloadStarted = true;
      const out = fs.createWriteStream(dest, { flags: 'wx' });
      res.on('data', chunk => hash.update(chunk));
      res.pipe(out);
      out.on('finish', () => {
        out.close(() => {
          if (hash.digest('hex').toLowerCase() !== release.sha256.toLowerCase()) { fs.rmSync(dest, { force: true }); reject(new Error('Installer checksum did not match; download removed')); return; }
          resolve(dest);
        });
      });
      out.on('error', e => { fs.rmSync(dest, { force: true }); reject(e); });
      res.on('error', e => { fs.rmSync(dest, { force: true }); reject(e); });
    }}); }
    catch (e) { if (downloadStarted) fs.rmSync(dest, { force: true }); throw e; }

    let runner, args;
    if (process.platform === 'win32') {
      const ps1 = path.join(updateDir, `install-${stamp}.ps1`);
      fs.writeFileSync(ps1, WIN_INSTALL_SCRIPT.replace('@@PID@@', String(process.pid)).replace('@@INSTALLER@@', psQuote(dest)).split('@@APP@@').join(psQuote(process.execPath)));
      runner = 'powershell.exe'; args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', ps1];
    } else {
      // process.execPath is <Name>.app/Contents/MacOS/<Name>; the app bundle is what gets replaced.
      const m = process.execPath.match(/^(.*?\.app)\//);
      const target = m ? m[1] : '/Applications/Customer POS.app';
      const sh = path.join(updateDir, `install-${stamp}.sh`);
      fs.writeFileSync(sh, MAC_INSTALL_SCRIPT.replace('@@ARCHIVE@@', () => shQuote(dest)).replace('@@TARGET@@', () => shQuote(target)).replace('@@WORK@@', () => shQuote(path.join(updateDir, `work-${stamp}`))), { mode: 0o700 });
      fs.chmodSync(sh, 0o700);
      runner = '/bin/sh'; args = [sh];
    }
    const child = spawn(runner, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    app.quit();
    return { ok: true, path: dest, restarting: true };
  } catch (e) { return { ok: false, error: e.message }; }
});
const backupDir = () => cfg.dir || path.join(app.getPath('documents'), 'ZenStackCustomerPOS-Backups');
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const stamp = d => `${ymd(d)}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

function readLog() { try { return JSON.parse(fs.readFileSync(logFile(), 'utf8')); } catch { return []; } }
function writeLog(entry) {
  const l = readLog(); l.unshift(entry);
  fs.writeFileSync(logFile(), JSON.stringify(l.slice(0, 200), null, 1));
}

function createWindow() {
  if (win && !win.isDestroyed()) return win;
  const mainWindow = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 700,
    title: 'POS', backgroundColor: '#f4f5f7',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win = mainWindow;
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(rendererFile('index.html'));
  let bundledRecoveryAttempted = false;
  // A live UI bundle must never leave the shop without a working POS: if it fails to
  // load or crashes, drop it and fall back to the UI bundled with the installer.
  const fallbackToBundled = () => {
    if (uiUpdater.resolveRendererDir().source !== 'live') return;
    uiUpdater.discardActive();
    if (!mainWindow.isDestroyed()) mainWindow.loadFile(rendererFile('index.html'));
  };
  mainWindow.webContents.on('did-fail-load', (_e, code, _desc, _url, isMainFrame) => { if (isMainFrame && code !== -3) fallbackToBundled(); });
  mainWindow.webContents.on('render-process-gone', () => {
    if (uiUpdater.resolveRendererDir().source === 'live') { fallbackToBundled(); return; }
    // A renderer crash should not leave the local POS permanently unusable.
    // Retry the bundled screen once; avoid an endless reload loop on low-memory PCs.
    if (appIsQuitting || bundledRecoveryAttempted || mainWindow.isDestroyed()) return;
    bundledRecoveryAttempted = true;
    setTimeout(() => {
      if (appIsQuitting || mainWindow.isDestroyed()) return;
      try { mainWindow.reload(); }
      catch (e) { console.error('Could not restart the POS screen:', e.message); }
    }, 500);
  });
  mainWindow.on('closed', () => { if (win === mainWindow) win = null; });
  return mainWindow;
}

function openCustomerDisplay() {
  if (customerWin && !customerWin.isDestroyed()) { customerWin.show(); customerWin.focus(); return; }
  const displays = screen.getAllDisplays();
  const secondary = displays.find(d => d.id !== screen.getPrimaryDisplay().id);
  const bounds = secondary ? { x: secondary.bounds.x, y: secondary.bounds.y, width: secondary.bounds.width, height: secondary.bounds.height } : { width: 900, height: 650 };
  const displayWindow = new BrowserWindow({ ...bounds, title: 'Customer Display', backgroundColor: '#0b1220', webPreferences: { preload: path.join(__dirname, 'customer-preload.js'), contextIsolation: true, nodeIntegration: false } });
  customerWin = displayWindow;
  displayWindow.setMenuBarVisibility(false);
  displayWindow.loadFile(rendererFile('customer-display.html'));
  displayWindow.webContents.on('did-finish-load', () => {
    if (customerDisplayData && !displayWindow.isDestroyed() && !displayWindow.webContents.isDestroyed()) displayWindow.webContents.send('customer-display:data', customerDisplayData);
  });
  displayWindow.on('closed', () => { if (customerWin === displayWindow) customerWin = null; });
}
ipcMain.handle('customer-display:open', () => { openCustomerDisplay(); return true; });
ipcMain.handle('customer-display:close', () => { if (customerWin && !customerWin.isDestroyed()) customerWin.close(); return true; });
ipcMain.handle('customer-display:update', (_e, data) => {
  customerDisplayData = { ...(customerDisplayData || {}), ...data };
  if (customerWin && !customerWin.isDestroyed()) customerWin.webContents.send('customer-display:data', customerDisplayData);
  return true;
});
ipcMain.on('customer-display:phone-input', (_e, phone) => {
  if (win && !win.isDestroyed()) win.webContents.send('customer-display:phone-input', String(phone || '').replace(/\D/g, '').slice(0, 20));
});
ipcMain.on('customer-display:phone-submit', () => {
  if (win && !win.isDestroyed()) win.webContents.send('customer-display:phone-submit');
});
ipcMain.handle('branding:pick-logo', async () => {
  const { canceled, filePaths } = await showOpenDialog({ title: 'Choose business logo', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
  if (canceled || !filePaths[0]) return '';
  const file = filePaths[0], ext = path.extname(file).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
});

// ---- data load/save (atomic write, keeps the last valid copy) ----
function validDatabase(data) {
  return !!data && typeof data === 'object' && !Array.isArray(data) && !!data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings) && Array.isArray(data.products);
}
function preserveValidDatabase(file) {
  if (!fs.existsSync(file)) return;
  // A corrupt primary may be the reason db:load fell back to .prev. Never
  // replace that recovery copy with the corrupt primary during the next save.
  try {
    const current = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!validDatabase(current)) return;
  } catch (_) { return; }
  const previous = `${file}.prev`;
  const staged = `${previous}.tmp`;
  try {
    fs.copyFileSync(file, staged);
    if (!validDatabase(JSON.parse(fs.readFileSync(staged, 'utf8')))) throw new Error('Previous database copy failed validation');
    fs.renameSync(staged, previous);
  } catch (e) {
    try { fs.rmSync(staged, { force: true }); } catch (_) {}
    throw e;
  }
}
function writeDatabase(file, data) {
  if (!validDatabase(data)) throw new Error('Refusing to save invalid database data');
  const tmp = `${file}.tmp`;
  const serialized = JSON.stringify(data);
  const check = JSON.parse(serialized);
  if (!validDatabase(check)) throw new Error('Database validation failed; existing data was preserved');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(tmp, serialized);
    preserveValidDatabase(file);
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch (_) {}
    throw e;
  }
}
ipcMain.handle('auth:recover-password', (_event, recoveryKey, username, newPassword) => {
  if (app.isPackaged && !win?.webContents?.getURL().startsWith('file://')) return { ok: false, error: 'Password recovery is available only in the offline application' };
  const normalizedKey = String(recoveryKey || '').trim().toUpperCase();
  const keyHash = crypto.createHash('sha256').update(normalizedKey).digest('hex');
  if (keyHash !== 'be868dddf83b37b1add033877eed4cb9bb8ebc2356f4aa8a71cac5354fd59c31') return { ok: false, error: 'Invalid recovery key' };
  const userName = String(username || '').trim().toLowerCase();
  const password = String(newPassword || '');
  if (!userName || password.length < 8 || password.length > 256) return { ok: false, error: 'Enter a username and a password with at least 8 characters' };
  const f = dataFile();
  // Match db:load recovery behavior: if the current profile file is missing or
  // damaged, accounts may still be available in the last atomic-write backup.
  let data;
  try { data = JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (primaryError) {
    try { data = JSON.parse(fs.readFileSync(f + '.prev', 'utf8')); }
    catch (previousError) {
      if (primaryError.code === 'ENOENT' && previousError.code === 'ENOENT') return { ok: false, error: 'No local account was found' };
      throw new Error('Local account data could not be read. No data was changed.');
    }
  }
  if (!data || !Array.isArray(data.users)) return { ok: false, error: 'No local account was found' };
  const user = data.users.find(item => item && item.username === userName && item.active);
  if (!user) return { ok: false, error: 'Active username not found' };
  user.hash = crypto.createHash('sha256').update(user.username + ':' + password).digest('hex');
  try {
    // If recovery came from .prev, writeDatabase leaves that known-good copy
    // intact while repairing the primary file.
    writeDatabase(f, data);
  } catch (e) {
    try { fs.rmSync(f + '.tmp', { force: true }); } catch (_) {}
    throw new Error(`Password reset could not be saved. No data was changed. ${e.message}`);
  }
  return { ok: true };
});
ipcMain.handle('db:load', () => {
  const primary = dataFile();
  let primaryError, previousError;
  try {
    const data = JSON.parse(fs.readFileSync(primary, 'utf8'));
    if (!validDatabase(data)) throw new Error('The primary database has an invalid structure');
    return data;
  } catch (e) { primaryError = e; }
  try {
    const data = JSON.parse(fs.readFileSync(primary + '.prev', 'utf8'));
    if (!validDatabase(data)) throw new Error('The previous database copy has an invalid structure');
    console.warn('The primary shop database could not be opened; using the last valid recovery copy.');
    try { writeDatabase(primary, data); }
    catch (e) { console.error('Could not repair the primary shop database; the recovery copy remains available:', e.message); }
    return data;
  } catch (e) { previousError = e; }
  if (primaryError.code === 'ENOENT' && previousError.code === 'ENOENT') return null;
  // Do not let the renderer interpret a damaged existing database as a first
  // launch: that would create a new file over the user's data.
  throw new Error(`The local database could not be read. Original file: ${primaryError.message}. Previous copy: ${previousError.message}. No data was changed.`);
});
ipcMain.handle('db:save', (_e, data) => {
  writeDatabase(dataFile(), data);
  return true;
});
ipcMain.handle('db:path', () => dataFile());

// Use the operating system print dialog so the user can select any installed
// printer. If no printer is installed, generate a PDF and ask where to save it.
ipcMain.handle('print:html', async (_event, job) => {
  if (!job || typeof job.body !== 'string' || typeof job.css !== 'string') throw new Error('Invalid print job');
  const printOwner = win;
  if (!printOwner || printOwner.isDestroyed() || printOwner.webContents.isDestroyed()) throw new Error('The POS window is closing. Reopen it and try printing again.');
  const mm = job.pageSizeMm;
  const customPageMm = mm && Number.isFinite(Number(mm.width)) && Number.isFinite(Number(mm.height)) && Number(mm.width) > 1 && Number(mm.height) > 1 && Number(mm.width) <= 2000 && Number(mm.height) <= 2000
    ? { width: Number(mm.width), height: Number(mm.height) }
    : null;
  const standardPaper = ['A3', 'A4', 'A5', 'Legal', 'Letter', 'Tabloid'].includes(job.paperSize) ? job.paperSize : null;
  const printPageSize = customPageMm ? { width: Math.round(customPageMm.width * 1000), height: Math.round(customPageMm.height * 1000) } : standardPaper;
  const printers = await printOwner.webContents.getPrintersAsync().catch(() => []);
  const printWindow = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true } });
  const title = String(job.title || 'Print').replace(/[<>]/g, '');
  let body = job.body;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>html,body{font-family:Arial,sans-serif;margin:0;color:#000;-webkit-print-color-adjust:exact;print-color-adjust:exact}${job.css}</style></head><body>${body}</body></html>`;
  try {
    await printWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    if (printers.length) {
      return await new Promise((resolve, reject) => {
        const options = { silent: false, printBackground: true };
        if (printPageSize) options.pageSize = printPageSize;
        printWindow.webContents.print(options, (success, reason) => {
          if (success) resolve({ ok: true, mode: 'print' });
          else if (/cancel/i.test(reason || '')) resolve({ ok: false, cancelled: true });
          else reject(new Error(reason || 'The print dialog could not start'));
        });
      });
    }
    const pdfOptions = { printBackground: true, preferCSSPageSize: true, margins: { marginType: 'none' } };
    if (customPageMm) pdfOptions.pageSize = { width: customPageMm.width / 25.4, height: customPageMm.height / 25.4 };
    else if (standardPaper) pdfOptions.pageSize = standardPaper;
    const pdf = await printWindow.webContents.printToPDF(pdfOptions);
    const { canceled, filePath } = await showSaveDialog({
      title: 'Save print job as PDF', defaultPath: `${title || 'Print'}.pdf`, filters: [{ name: 'PDF document', extensions: ['pdf'] }]
    });
    if (canceled || !filePath) return { ok: false, cancelled: true };
    fs.writeFileSync(filePath, pdf);
    return { ok: true, mode: 'pdf', filePath };
  } finally {
    if (!printWindow.isDestroyed()) printWindow.close();
  }
});

// ---- backup ----
function runBackup(kind) {
  if (running) return { ok: false, error: 'A backup is already running' };
  running = true;
  const started = new Date();
  try {
    const dir = backupDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    if (!fs.existsSync(dataFile())) throw new Error('No data to back up yet');
    JSON.parse(fs.readFileSync(dataFile(), 'utf8'));            // source must be valid
    const name = `ZenStackCustomerPOS_Backup_${stamp(started)}.json`;
    const dest = path.join(dir, name);
    fs.copyFileSync(dataFile(), dest, fs.constants.COPYFILE_EXCL); // never overwrite
    const check = JSON.parse(fs.readFileSync(dest, 'utf8'));       // verify what was written
    if (!Array.isArray(check.products) || !check.settings) throw new Error('Backup verification failed');
    // retention: delete old, but always keep newest 3
    const files = fs.readdirSync(dir).filter(f => /^ZenStackCustomerPOS_Backup_.*\.json$/.test(f))
      .map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    const limit = Date.now() - cfg.keep * 86400000;
    files.slice(3).filter(x => x.t < limit).forEach(x => { try { fs.unlinkSync(path.join(dir, x.f)); } catch {} });
    const entry = { ok: true, kind, at: started.toISOString(), file: dest, size: fs.statSync(dest).size };
    writeLog(entry);
    return entry;
  } catch (e) {
    const entry = { ok: false, kind, at: started.toISOString(), error: e.message };
    try { writeLog(entry); } catch {}
    if (win && !win.isDestroyed()) win.webContents.send('backup:error', e.message);
    return entry;
  } finally { running = false; }
}

function tick() {
  if (appIsQuitting || !cfg.on || running) return;
  const now = new Date(), [h, m] = /^(\d{2}):(\d{2})$/.test(cfg.time) ? cfg.time.split(':').map(Number) : [2, 0];
  const offset = cfg.frequency === 'weekly' ? (now.getDay() - Number(cfg.weekday) + 7) % 7 : 0;
  const scheduledDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
  const due = new Date(scheduledDate.getFullYear(), scheduledDate.getMonth(), scheduledDate.getDate(), h, m);
  if (now < due) return;
  // Only a successful automatic run satisfies the schedule. Manual backups must
  // not suppress the scheduled restore point for the day/week.
  const last = readLog().find(x => x.ok && x.kind === 'auto');
  if (last) {
    const lastAt = new Date(last.at);
    if (lastAt >= due) return;
  }
  runBackup('auto'); // startup catch-up when the scheduled time was missed
}

ipcMain.handle('backup:config', (_e, c) => {
  if (!c || typeof c !== 'object') throw new Error('Invalid backup settings');
  const next = { ...cfg, ...c };
  if (typeof next.dir !== 'string' || !/^\d{2}:\d{2}$/.test(next.time) || !['daily', 'weekly'].includes(next.frequency) || !Number.isInteger(Number(next.weekday)) || Number(next.weekday) < 0 || Number(next.weekday) > 6 || !Number.isFinite(Number(next.keep)) || Number(next.keep) < 1) throw new Error('Invalid backup settings');
  const dir = next.dir || path.join(app.getPath('documents'), 'ZenStackCustomerPOS-Backups');
  try { fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); }
  catch (e) { throw new Error(`Backup folder is not writable: ${e.message}`); }
  cfg = next;
  setTimeout(tick, 500); return backupDir();
});
ipcMain.handle('backup:run', () => runBackup('manual'));
ipcMain.handle('backup:list', () => ({ dir: backupDir(), log: readLog().slice(0, 30) }));
ipcMain.handle('dialog:folder', async () => {
  const r = await showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('backup:restore', async () => {
  const r = await showOpenDialog({
    defaultPath: fs.existsSync(backupDir()) ? backupDir() : undefined,
    filters: [{ name: 'Backup', extensions: ['json'] }], properties: ['openFile']
  });
  if (r.canceled) return { cancelled: true };
  try {
    const data = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
    if (!Array.isArray(data.products) || !data.settings) throw new Error('Not a valid Customer POS backup');
    if (fs.existsSync(dataFile())) {   // safety copy of current data first
      fs.mkdirSync(backupDir(), { recursive: true });
      fs.copyFileSync(dataFile(), path.join(backupDir(), `PreRestore_${stamp(new Date())}.json`));
    }
    const target = dataFile(), tmp = target + '.restore.tmp';
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(data));
    JSON.parse(fs.readFileSync(tmp, 'utf8'));
    fs.renameSync(tmp, target);
    return { data };
  } catch (e) { return { error: e.message }; }
});

app.whenReady().then(() => {
  createWindow();
  setInterval(tick, 60000);
  setTimeout(tick, 4000);
});
function focusMainWindow() {
  if (appIsQuitting) return;
  if (!win || win.isDestroyed()) { createWindow(); return; }
  const mainWindow = win;
  try {
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  } catch (e) {
    // A window can be destroyed between the check and a native window call.
    if (mainWindow.isDestroyed()) {
      if (win === mainWindow) win = null;
      if (!appIsQuitting) createWindow();
      return;
    }
    console.error('Could not focus the POS window:', e.message);
  }
}
app.on('second-instance', () => { app.whenReady().then(focusMainWindow).catch(e => console.error('Could not restore the POS window:', e.message)); });
app.on('before-quit', () => { appIsQuitting = true; });
app.on('window-all-closed', () => app.quit());
