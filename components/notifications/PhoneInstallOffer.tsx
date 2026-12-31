import React from 'react';
import { useInstallOffer } from '../../hooks/useInstallOffer';
import { recordInstallation } from '../../services/hrisInstallation';
import PhoneNotificationSetup from './PhoneNotificationSetup';

export default function PhoneInstallOffer() {
    const visible = useInstallOffer();
    if (!visible) return null;
    return <div>
        <PhoneNotificationSetup />
        <button type="button" className="mb-3 min-h-11 text-sm text-violet-700 underline dark:text-violet-300"
            onClick={() => recordInstallation(true)}>Already installed? Hide this on this phone</button>
    </div>;
}
