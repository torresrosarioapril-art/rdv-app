import { useEffect, useState } from 'react';
import { Navigation, MapPin, EyeOff } from 'lucide-react';
import { getMatchShare, setMatchShare, type MatchShare } from '@/lib/api';
import { Button, Modal, cx, useToast } from '@/components/ui';

const until = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');

/** Small header button in a chat: shows whether you share your location with this match. */
export function LocationShareButton({ matchId, name }: { matchId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [s, setS] = useState<MatchShare | null>(null);
  useEffect(() => { getMatchShare(matchId).then(setS).catch(() => setS(null)); }, [matchId, open]);
  const on = !!s?.mine;
  return (
    <>
      <button onClick={() => setOpen(true)} aria-label="Location sharing"
        className={cx('shrink-0 w-9 h-9 rounded-full flex items-center justify-center cursor-pointer border',
          on ? 'border-emerald-400/60 text-emerald-600 dark:text-emerald-300' : 'border-gold/40 text-gold-deep dark:text-gold')}>
        <MapPin className="w-4 h-4" />
      </button>
      <LocationShareModal open={open} onClose={() => setOpen(false)} matchId={matchId} name={name} share={s} onChange={setS} />
    </>
  );
}

function LocationShareModal({ open, onClose, matchId, name, share, onChange }: {
  open: boolean; onClose: () => void; matchId: string; name: string; share: MatchShare | null; onChange: (s: MatchShare) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [hours, setHours] = useState(2);
  const mine = share?.mine?.mode ?? 'off';
  const theirs = share?.theirs;
  const set = async (mode: 'off' | 'approx' | 'exact') => {
    setBusy(true);
    try {
      const r = await setMatchShare(matchId, mode, hours);
      onChange(r);
      toast(mode === 'off' ? `${name} can no longer see you on the map` : mode === 'approx'
        ? `${name} can see you on the map, to the nearest 300 m` : `Meet-up sharing on for ${hours} h`);
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not change', 'err'); }
    finally { setBusy(false); }
  };
  const opt = (id: 'off' | 'approx' | 'exact', icon: React.ReactNode, title: string, hint: string) => (
    <button key={id} disabled={busy} onClick={() => set(id)}
      className={cx('w-full rounded-xl border p-3 text-left cursor-pointer', mine === id ? 'border-gold bg-gold/10' : 'border-slate-200 dark:border-white/10')}>
      <div className="flex items-center gap-2 text-sm font-semibold">{icon}{title}</div>
      <div className="text-[11px] leading-snug text-slate-500 dark:text-slate-400 mt-1">{hint}</div>
    </button>
  );
  return (
    <Modal open={open} onClose={onClose} title={`Share your location with ${name}`}>
      <div className="space-y-2.5">
        <p className="text-xs text-slate-500">Only {name} sees this, and only while you're on the radar (not in Ghost or a Safe Zone). Strangers never see where you are.</p>
        {opt('off', <EyeOff className="w-4 h-4 text-gold" />, 'Not shared', `${name} doesn't see you on the map.`)}
        {opt('approx', <MapPin className="w-4 h-4 text-gold" />, 'On the map, about 300 m', `${name} sees your pin, never your exact spot. Stays on until you turn it off.`)}
        {opt('exact', <Navigation className="w-4 h-4 text-gold" />, 'Meet-up: exact location',
          `For finding each other on the day. Exact only if ${name} turns it on too, otherwise about 300 m. Switches off by itself${mine === 'exact' && share?.mine?.until ? ` at ${until(share.mine.until)}` : ''}.`)}
        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-500">Meet-up for</span>
          {[1, 2, 3].map((h) => (
            <button key={h} onClick={() => setHours(h)} className={cx('px-2.5 py-1 rounded-full border cursor-pointer', hours === h ? 'bg-gold-soft text-ink border-gold' : 'border-slate-300 dark:border-white/15')}>{h} h</button>
          ))}
        </div>
        <div className="rounded-xl bg-black/[0.03] dark:bg-white/[0.04] p-3 text-xs">
          {theirs
            ? theirs.mode === 'exact'
              ? <>{name} shares an exact meet-up location with you until {until(theirs.until)}{mine === 'exact' ? '.' : '. Turn on meet-up too to see it exactly.'}</>
              : <>{name} shares their location with you (about 300 m). See them on your radar map.</>
            : <>{name} isn't sharing their location with you.</>}
        </div>
        <div className="flex justify-end"><Button variant="ghost" onClick={onClose}>Done</Button></div>
      </div>
    </Modal>
  );
}
