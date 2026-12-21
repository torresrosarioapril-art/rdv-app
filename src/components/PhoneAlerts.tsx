import { useEffect, useState } from 'react';
import { BellRing, Share, PlusSquare, X, Smartphone } from 'lucide-react';
import { Button, Card, useToast } from './ui';
import { disablePush, enablePush, isInstalled, isIOS, pushState, type PushState } from '@/lib/push';

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let deferredInstall: InstallEvent | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e as InstallEvent; });
}

const DISMISS_KEY = 'rdv-setup-dismissed';
const dismissedRecently = () => {
  try { const t = Number(localStorage.getItem(DISMISS_KEY) || 0); return Date.now() - t < 3 * 24 * 3600 * 1000; } catch { return false; }
};

/** Steps for adding RDV to the home screen on iPhone. */
function IOSSteps() {
  return (
    <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1 list-decimal pl-4">
      <li>Open this page in <b>Safari</b>.</li>
      <li>Tap <Share className="inline w-3.5 h-3.5 -mt-0.5 text-gold" /> <b>Share</b> at the bottom of the screen.</li>
      <li>Tap <PlusSquare className="inline w-3.5 h-3.5 -mt-0.5 text-gold" /> <b>Add to Home Screen</b>, then <b>Add</b>.</li>
      <li>Open RDV from your home screen and turn on alerts.</li>
    </ol>
  );
}

function useSetup() {
  const toast = useToast();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { pushState().then(setState).catch(() => setState('unsupported')); }, []);
  const turnOn = async () => {
    setBusy(true);
    try {
      const s = await enablePush();
      setState(s);
      if (s === 'on') toast('Phone alerts are on');
      else if (s === 'blocked') toast('Alerts are blocked. Allow notifications for RDV in your phone settings.', 'err');
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not turn on alerts', 'err'); }
    setBusy(false);
  };
  const turnOff = async () => {
    setBusy(true);
    try { await disablePush(); setState('off'); toast('Phone alerts are off on this device'); } catch { /* ignore */ }
    setBusy(false);
  };
  const install = async () => {
    if (!deferredInstall) return;
    await deferredInstall.prompt();
    deferredInstall = null;
  };
  return { state, busy, turnOn, turnOff, install };
}

/** Banner at the top of the app: add RDV to the home screen, then turn on alerts. */
export function AppSetupBanner() {
  const { state, busy, turnOn, install } = useSetup();
  const [hidden, setHidden] = useState(dismissedRecently());
  if (hidden || !state || state === 'on' || state === 'unsupported' || state === 'blocked') return null;
  const dismiss = () => { try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* ignore */ } setHidden(true); };
  const needsInstall = state === 'needs-install' || (!isInstalled() && (isIOS() || !!deferredInstall));
  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-4 pt-3">
      <Card className="relative !p-3.5 border-gold/40">
        <button onClick={dismiss} aria-label="Not now" className="absolute top-2 right-2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"><X className="w-4 h-4" /></button>
        <div className="flex gap-3 pr-6">
          <span className="w-9 h-9 rounded-full icon-disc flex items-center justify-center shrink-0">
            {needsInstall ? <Smartphone className="w-4 h-4" /> : <BellRing className="w-4 h-4" />}
          </span>
          <div className="space-y-2 min-w-0">
            {needsInstall ? (
              <>
                <p className="text-sm font-medium">Add RDV to your home screen</p>
                <p className="text-xs text-slate-500">It opens like an app, and you'll get alerts for matches, messages, date invites and matches near you.</p>
                {isIOS() ? <IOSSteps /> : deferredInstall
                  ? <Button className="!py-2" onClick={install}>Add to home screen</Button>
                  : <p className="text-xs text-slate-500">Open your browser menu (⋮) and tap <b>Add to Home screen</b> or <b>Install app</b>.</p>}
                {!isIOS() && state === 'off' && <Button variant="outline" className="!py-2" busy={busy} onClick={turnOn}>Turn on alerts</Button>}
              </>
            ) : (
              <>
                <p className="text-sm font-medium">Turn on phone alerts</p>
                <p className="text-xs text-slate-500">Get told about new matches, messages, date invites and when a match is near you, even when RDV is closed.</p>
                <Button className="!py-2" busy={busy} onClick={turnOn}>Turn on alerts</Button>
              </>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}

/** Settings card: phone alerts for this device. */
export function PhoneAlertsCard() {
  const { state, busy, turnOn, turnOff, install } = useSetup();
  if (!state) return null;
  return (
    <Card className="space-y-2">
      <div className="flex items-center gap-2"><BellRing className="w-4 h-4 text-gold" /><span className="text-sm font-medium">Phone alerts on this device</span></div>
      {state === 'on' && (<>
        <p className="text-xs text-slate-500">On. You'll get alerts even when RDV is closed.</p>
        <Button variant="outline" className="!py-2" busy={busy} onClick={turnOff}>Turn off on this device</Button>
      </>)}
      {state === 'off' && (<>
        <p className="text-xs text-slate-500">Get alerts for matches, messages, date invites and matches near you, even when RDV is closed.</p>
        <Button className="!py-2" busy={busy} onClick={turnOn}>Turn on alerts</Button>
      </>)}
      {state === 'needs-install' && (<>
        <p className="text-xs text-slate-500">On iPhone, alerts work once RDV is on your home screen (iOS 16.4 or later).</p>
        <IOSSteps />
      </>)}
      {state === 'blocked' && <p className="text-xs text-slate-500">Alerts are blocked for RDV. Allow notifications for RDV in your phone or browser settings, then come back here.</p>}
      {state === 'unsupported' && (<>
        <p className="text-xs text-slate-500">This browser can't show alerts. Add RDV to your home screen, or open it in Safari (iPhone) or Chrome (Android).</p>
        {deferredInstall && <Button variant="outline" className="!py-2" onClick={install}>Add to home screen</Button>}
      </>)}
    </Card>
  );
}
