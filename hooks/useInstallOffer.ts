import { useEffect, useState } from 'react';
import { detectInstalledApp, hasInstallation, installKey, isPhoneBrowser } from '../services/hrisInstallation';

// Keep the offer hidden while the browser checks for an existing installation.
export function useInstallOffer() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!isPhoneBrowser()) return;
    let active = true;
    const update = () => { if (active) setVisible(!hasInstallation()); };
    const check = () => { void detectInstalledApp().then(update); };
    const storage = (event: StorageEvent) => { if (event.key === installKey) update(); };
    const mode = window.matchMedia('(display-mode: standalone)');
    check();
    window.addEventListener('hris-install-change', update);
    window.addEventListener('storage', storage);
    window.addEventListener('pageshow', check);
    window.addEventListener('focus', check);
    mode.addEventListener?.('change', update);
    return () => {
      active = false;
      window.removeEventListener('hris-install-change', update);
      window.removeEventListener('storage', storage);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('focus', check);
      mode.removeEventListener?.('change', update);
    };
  }, []);
  return visible;
}
