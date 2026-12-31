// Installation guidance is public and does not depend on sign-in or push support.
export const isIosDevice = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandaloneApp = () => window.matchMedia('(display-mode: standalone)').matches
  || (navigator as Navigator & {standalone?: boolean}).standalone === true;
export const isIosEmbeddedBrowser = () => isIosDevice() && !isStandaloneApp()
  && (/Gmail|GSA\/|FBAN|FBAV|Instagram|Line\/|Outlook|Teams|WhatsApp/i.test(navigator.userAgent)
    || (!/Safari\//.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(navigator.userAgent)));
export const hrisInstallUrl = () => `${window.location.origin}/`;

export const installKey = 'hris.phone.installed';
let installedHere = false;

export function recordInstallation(installed: boolean) {
  installedHere = installed;
  try {
    if (installed) localStorage.setItem(installKey, '1');
    else localStorage.removeItem(installKey);
  } catch { /* Use the current page's installation state. */ }
  window.dispatchEvent(new Event('hris-install-change'));
}

export function hasInstallation() {
  if (isStandaloneApp() || installedHere) return true;
  try { return localStorage.getItem(installKey) === '1'; }
  catch { return false; }
}

export function isPhoneBrowser() {
  return /iPhone|iPod|Android.+Mobile|Windows Phone/i.test(navigator.userAgent);
}

export async function detectInstalledApp() {
  const browser = navigator as Navigator & {
    getInstalledRelatedApps?: () => Promise<{platform: string; url?: string}[]>
  };
  if (!browser.getInstalledRelatedApps || hasInstallation()) return;
  try {
    const apps = await browser.getInstalledRelatedApps();
    if (apps.some(app => app.platform === 'webapp' && app.url &&
        new URL(app.url, location.origin).href === location.origin + '/manifest.webmanifest')) {
      recordInstallation(true);
    }
  } catch { /* Not available in every browser or browsing mode. */ }
}
