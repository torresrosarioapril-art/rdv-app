import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { EyeOff, Heart, MapPin, MessageCircle, Radar as RadarIcon, ShieldCheck, X } from 'lucide-react';
import {
  giveConsent, radar, startCheckout, radarConnect, radarPass, setPrivacy, updateMyLocation, type MemberCard, type Privacy, type RadarArea, type Status,
} from '@/lib/api';
import { DUBAI_AREAS, RADAR, VISIBILITY } from '@/config/app';
import { Badge, Button, Card, Empty, Modal, Photo, Select, Toggle, cx, useToast, RadarRings } from '@/components/ui';
import { getNearbyAlert, saveNearbyAlert, type NearbyAlert } from '@/lib/api';
import { BellRing, ChevronDown } from 'lucide-react';
import { SafeZones } from '@/screens/ProfileTab';
import { ProfileView } from '@/components/ProfileView';
import { SafetyMenu } from '@/components/SafetyMenu';

const RadarMap = lazy(() => import('@/components/RadarMap'));

type Pos = { lat: number; lng: number };

function bearingKm(from: Pos, to: Pos) {
  const R = 6371, toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(to.lat - from.lat), dLng = toRad(to.lng - from.lng);
  const y = Math.sin(dLng) * Math.cos(toRad(to.lat));
  const x = Math.cos(toRad(from.lat)) * Math.sin(toRad(to.lat)) - Math.sin(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.cos(dLng);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.sin(dLng / 2) ** 2;
  return { bearing: Math.atan2(y, x), km: 2 * R * Math.asin(Math.sqrt(a)) };
}

/** The nearest named area to an (already approximate) position, if one is within 3 km. */
function nearestArea(p: Pos): string | null {
  let best: { name: string; km: number } | null = null;
  for (const a of DUBAI_AREAS) {
    const { km } = bearingKm(p, a);
    if (!best || km < best.km) best = { name: a.name, km };
  }
  return best && best.km <= 3 ? best.name : null;
}

function activeAgo(min?: number) {
  if (min == null) return null;
  if (min < 2) return 'active now';
  if (min < 60) return `active ${min} min ago`;
  return `active ${Math.floor(min / 60)} h ago`;
}

export default function RadarTab({ status, refreshStatus, onOpenChat, onOpenPlan }: {
  status: Status; refreshStatus: () => Promise<void>; onOpenChat: (id: string) => void; onOpenPlan?: () => void;
}) {
  const toast = useToast();
  const [consented, setConsented] = useState(!!status.consents.location);
  const [pos, setPos] = useState<Pos | null>(null);
  const [geoErr, setGeoErr] = useState('');
  const norm = (p?: string | null): Privacy => (p === 'ghost' ? 'ghost' : p === 'map' ? 'map' : 'blur');
  const [privacy, setPriv] = useState<Privacy>(norm(status.privacy));
  useEffect(() => { setPriv(norm(status.privacy)); }, [status.privacy]);
  const [mapConsent, setMapConsent] = useState(false);
  const [zonesOpen, setZonesOpen] = useState(false);
  const [inZone, setInZone] = useState(false);
  const [radius, setRadius] = useState(RADAR.defaultRadiusKm);
  const [minScore, setMinScore] = useState(0);
  const [items, setItems] = useState<MemberCard[]>([]);
  const [areas, setAreas] = useState<RadarArea[]>([]);
  const [pins, setPins] = useState<MemberCard[]>([]);
  const [cap, setCap] = useState<number | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [hidden, setHidden] = useState({ total: 0, strong: 0, min: 75 });
  const [unlockUntil, setUnlockUntil] = useState<string | null>(null);
  const [unlockPrice, setUnlockPrice] = useState<number | null>(null);
  const [unlockHours, setUnlockHours] = useState(24);
  const [selected, setSelected] = useState<MemberCard | null>(null);
  const [stack, setStack] = useState<{ area: string | null; focus?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const lastSent = useRef(0);

  // Track location while the tab is open
  useEffect(() => {
    if (!consented || !navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition(
      async (p) => {
        const next = { lat: p.coords.latitude, lng: p.coords.longitude };
        setPos(next); setGeoErr('');
        if (Date.now() - lastSent.current > 30_000) {
          lastSent.current = Date.now();
          try { setInZone((await updateMyLocation(next.lat, next.lng)).in_safe_zone); } catch (e) { toast(e instanceof Error ? e.message : 'Location error', 'err'); }
        }
      },
      () => setGeoErr('Location is blocked. Allow location access for Rendez-vous in your browser settings to use the radar.'),
      { enableHighAccuracy: true, maximumAge: 30_000, timeout: 20_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [consented, toast]);

  const stackOpen = useRef(false);
  stackOpen.current = !!stack;
  const scan = useCallback(async () => {
    if (!pos || stackOpen.current) return; // don't reshuffle the cards while someone is deciding
    try {
      const r = await radar(radius, minScore);
      setItems(r.items); setAreas(r.areas ?? []); setPins(r.pins ?? []); setCap(r.cap); setRemaining(r.remaining ?? null);
      setHidden({ total: r.hidden ?? 0, strong: r.hidden_strong ?? 0, min: r.strong_min ?? 75 });
      setUnlockUntil(r.unlock_until ?? null); setUnlockPrice(r.unlock_price_aed ?? null); setUnlockHours(r.unlock_hours ?? 24);
    } catch (e) { toast(e instanceof Error ? e.message : 'Radar unavailable', 'err'); }
  }, [pos, radius, minScore, toast]);

  useEffect(() => {
    if (!pos) return;
    const t = setTimeout(scan, 600);
    const i = setInterval(scan, RADAR.refreshSeconds * 1000);
    return () => { clearTimeout(t); clearInterval(i); };
  }, [scan, pos]);

  const changePrivacy = async (p: Privacy, confirmed = false) => {
    if (p === 'map' && !confirmed) { setMapConsent(true); return; }
    const before = privacy;
    setPriv(p);
    try {
      await setPrivacy(p);
      toast(p === 'ghost' ? "You're hidden from the radar" : p === 'map' ? 'Compatible members can now see your pin, to about 300 m' : 'You show up on the radar by area only');
      refreshStatus();
    } catch (e) {
      setPriv(before);
      const msg = e instanceof Error ? e.message : 'Could not change';
      toast(msg, 'err');
      if (/Safe Zone/i.test(msg)) setZonesOpen(true);
    }
  };

  const [mutual, setMutual] = useState<{ id: string; name: string } | null>(null);
  const decided = (m: MemberCard) => {
    setItems((xs) => xs.filter((x) => x.id !== m.id));
    setAreas((as) => as.map((a) => (a.name === m.area ? { ...a, count: a.count - 1 } : a)).filter((a) => a.count > 0));
    setRemaining((r) => (r == null ? r : Math.max(r - 1, 0)));
  };
  const decide = async (m: MemberCard, liked: boolean) => {
    setBusy(true);
    try {
      if (liked) {
        const r = await radarConnect(m.id);
        decided(m);
        if (r.matched && r.match_id) { setStack(null); setMutual({ id: r.match_id, name: m.name }); }
        else toast(`Interest sent. If ${m.name} is interested too, you'll match and can chat.`);
      } else {
        await radarPass(m.id);
        decided(m);
      }
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not save', 'err'); }
    finally { setBusy(false); }
  };

  if (!consented) {
    return (
      <Card className="max-w-xl mx-auto">
        <Empty icon={<RadarIcon className="w-6 h-6" />} title="You've probably already crossed paths">
          <p>The radar shows how many verified, compatible members are around you right now, by area (for example "Dubai Marina · 4"). Nobody sees where you are: strangers only see your area, and your pin is shown only to matches you choose. We use your location only while the app is open, and you can go Ghost at any time.</p>
          <Button className="mt-5" onClick={async () => { try { await giveConsent('location'); setConsented(true); } catch (e) { toast(e instanceof Error ? e.message : 'Error', 'err'); } }}>
            <MapPin className="w-4 h-4" />Turn on the radar
          </Button>
        </Empty>
      </Card>
    );
  }

  const zoneHidden = inZone && privacy !== 'ghost';
  const visibilitySummary = privacy === 'ghost' ? 'Hidden (Ghost)' : zoneHidden ? 'Hidden by a Safe Zone' : privacy === 'map' ? 'On the map, about 300 m' : 'Visible by area only';
  const stackCards = stack
    ? (stack.focus ? [...items.filter((m) => m.id === stack.focus), ...items.filter((m) => m.id !== stack.focus)] : items.filter((m) => !stack.area || m.area === stack.area))
    : [];
  const mapPins = [...pins, ...items.filter((m) => m.on_map && m.lat != null)];
  const current = stackCards[0];
  const likesYou = items.filter((m) => m.likes_you).length;
  const outOfToday = remaining === 0;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
      <div className="lg:col-span-3 space-y-3">
        <Card className="!p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-2xl font-display">Live <span className="italic text-gold">radar</span></h1>
            <button onClick={() => changePrivacy(privacy === 'ghost' ? 'blur' : 'ghost')}
              className={cx('flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium cursor-pointer bg-ink text-gold-soft dark:bg-transparent dark:border',
                privacy === 'ghost' || zoneHidden ? 'dark:border-gold/40 dark:text-gold' : 'dark:border-emerald-400/40 dark:text-emerald-300')}>
              {privacy === 'ghost' || zoneHidden ? <EyeOff className="w-3.5 h-3.5" /> : <RadarRings className="w-3.5 h-3.5 text-emerald-300" />}
              {privacy === 'ghost' ? 'Ghost' : zoneHidden ? 'Safe Zone' : privacy === 'map' ? 'On map' : 'Visible'}
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            {RADAR.radiusOptionsKm.map((k) => (
              <button key={k} onClick={() => setRadius(k)} className={cx('px-2.5 py-1 rounded-full text-xs border cursor-pointer', radius === k ? 'bg-gold text-navy border-gold font-semibold' : 'border-slate-300 dark:border-white/15')}>{k} km</button>
            ))}
          </div>
          <div className="relative -mx-4 h-[58vh] min-h-[340px] max-h-[620px] overflow-hidden border-y border-gold/30 bg-ivory dark:bg-navy-2">
            {pos ? (
              <Suspense fallback={<div className="h-full flex items-center justify-center text-sm text-slate-500">Loading the map…</div>}>
                <RadarMap pos={pos} areas={areas} pins={mapPins} radiusKm={radius}
                  onSelect={(m) => (m.matched ? setSelected(m) : setStack({ area: null, focus: m.id }))}
                  onArea={(a) => setStack({ area: a.name })}
                  youLabel={nearestArea(pos) ? `You · ${nearestArea(pos)}` : 'You'} />
              </Suspense>
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-slate-500 px-6 text-center">{geoErr || 'Finding your location…'}</div>
            )}
          </div>
          <div className="flex flex-wrap justify-center items-center gap-2 text-xs">
            <label className="relative inline-flex items-center gap-1 rounded-full border border-gold/50 bg-gold/10 text-gold font-medium px-2.5 py-0.5 text-xs cursor-pointer">
              {minScore ? `${minScore}%+ match` : 'All compatible'}<ChevronDown className="w-3 h-3" />
              <select value={String(minScore)} onChange={(e) => setMinScore(Number(e.target.value))} aria-label="Minimum match"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-xs">
                <option value="0">All compatible</option>
                {RADAR.minScoreOptions.filter((x) => x > 0).map((x) => <option key={x} value={String(x)}>{x}%+ match</option>)}
              </select>
            </label>
            <Badge tone="slate">{areas.reduce((n, a) => n + a.count, 0)} nearby</Badge>
            {cap != null && <Badge>{remaining ?? 0} of {cap} profiles left today</Badge>}
            {unlockUntil && <Badge>Everyone nearby until {new Date(unlockUntil).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</Badge>}
          </div>
          {geoErr && <p className="text-sm text-rose-500 text-center">{geoErr}</p>}
          {zoneHidden && <p className="text-sm text-gold text-center flex items-center justify-center gap-1.5"><ShieldCheck className="w-4 h-4" />You're in one of your Safe Zones, so you're hidden automatically.</p>}
          {hidden.total > 0 && (
            <div className="rounded-xl border border-gold/40 bg-gold/10 dark:bg-navy-3 p-3 text-sm space-y-2">
              <p>
                {hidden.strong > 0
                  ? <><b>{hidden.strong} more strong match{hidden.strong === 1 ? '' : 'es'}</b> ({hidden.min}%+) {hidden.strong === 1 ? 'is' : 'are'} nearby right now.</>
                  : <><b>{hidden.total} more compatible member{hidden.total === 1 ? '' : 's'}</b> {hidden.total === 1 ? 'is' : 'are'} nearby right now.</>}
                {' '}Your plan shows {cap} profiles a day{outOfToday ? ", and you've seen them all today" : ''}.
              </p>
              <div className="flex flex-wrap gap-2">
                {unlockPrice != null && (
                  <Button className="!py-1.5 text-xs" onClick={() => startCheckout('radar_unlock').catch((e) => toast(e.message, 'err'))}>
                    See everyone nearby · {unlockHours} h for {unlockPrice} AED
                  </Button>
                )}
                {onOpenPlan && <Button variant="outline" className="!py-1.5 text-xs" onClick={onOpenPlan}>Compare plans</Button>}
              </div>
            </div>
          )}
        </Card>
      </div>

      <div className="lg:col-span-2 space-y-3">
        <h2 className="font-display text-lg">Nearby now</h2>
        {items.length > 0 && (
          <Button className="w-full" onClick={() => setStack({ area: null })}>
            <Heart className="w-4 h-4" />See {items.length} profile{items.length === 1 ? '' : 's'} nearby{likesYou ? ` · ${likesYou} interested in you` : ''}
          </Button>
        )}
        {areas.length === 0 ? (
          <Card className="!p-3.5"><Empty compact icon={<RadarRings className="w-4 h-4" />} title="No one in range just yet">Try a wider radius, or check back later.</Empty></Card>
        ) : areas.map((a) => {
          const here = items.filter((m) => m.area === a.name).length;
          return (
            <button key={a.name + a.lat} onClick={() => setStack({ area: a.name })} className="w-full text-left cursor-pointer">
              <Card className="!p-3 flex items-center gap-3 hover:border-gold/50">
                <span className="w-11 h-11 rounded-full bg-gold-soft text-ink flex items-center justify-center font-semibold shrink-0">{a.count}</span>
                <div className="flex-1 min-w-0">
                  <div className="font-medium truncate">{a.name}</div>
                  <div className="text-xs text-slate-500">{a.count} compatible · best match {a.top}%</div>
                  <div className="text-[11px] text-slate-500">{here ? `${here} to see today` : outOfToday ? 'New profiles tomorrow' : 'More with a bigger plan'}</div>
                </div>
                <ChevronDown className="w-4 h-4 -rotate-90 text-slate-400" />
              </Card>
            </button>
          );
        })}

        {pins.length > 0 && (
          <>
            <h2 className="font-display text-lg pt-3">Matches sharing with you</h2>
            {pins.map((m) => (
              <button key={m.id} onClick={() => setSelected(m)} className="w-full text-left cursor-pointer">
                <Card className="!p-3 flex items-center gap-3 hover:border-gold/50">
                  <Photo path={m.photos?.[0]} alt={m.name} className="w-12 h-12 rounded-full ring-2 ring-gold/60" />
                  <div className="flex-1 min-w-0">
                    <div className="font-medium truncate">{m.name}</div>
                    <div className="text-[11px] text-slate-500">{m.share_mode === 'exact' ? 'Meet-up location' : 'About 300 m'}{activeAgo(m.last_active_min) ? ` · ${activeAgo(m.last_active_min)}` : ''}</div>
                  </div>
                </Card>
              </button>
            ))}
          </>
        )}

        <h2 className="font-display text-lg pt-3">Radar settings</h2>
        <Card className="!p-0 divide-y divide-gold/20 dark:divide-white/10 overflow-hidden">
          <SettingRow icon={privacy === 'ghost' ? <EyeOff className="w-4 h-4" /> : <RadarRings className="w-4 h-4" />} title="How others see you" summary={visibilitySummary}>
            <div className="grid grid-cols-3 gap-2">
              {VISIBILITY.map((p) => (
                <button key={p.id} onClick={() => changePrivacy(p.id as Privacy)} className={cx('rounded-xl border p-3 text-left cursor-pointer', privacy === p.id ? 'border-gold bg-gold/10' : 'border-slate-200 bg-white dark:bg-transparent dark:border-white/10')}>
                  <div className="flex items-center gap-1.5 text-[13px] font-semibold">{p.id === 'ghost' ? <EyeOff className="w-4 h-4 text-gold" /> : p.id === 'map' ? <MapPin className="w-4 h-4 text-gold" /> : <RadarRings className="w-4 h-4 text-gold" />}{p.label}</div>
                  <div className="text-[10.5px] leading-snug text-slate-500 dark:text-slate-400 mt-1">{p.hint}</div>
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-500">To show your pin to a match, open your chat with them and tap the location button.</p>
          </SettingRow>
          <NearbyAlerts uid={status.user_id} />
          <SettingRow open={zonesOpen} icon={<ShieldCheck className="w-4 h-4" />} title="Safe Zones" summary="Free · hidden automatically at home or work">
            <SafeZones status={status} bare />
          </SettingRow>
        </Card>
      </div>

      {/* One profile at a time: I'm interested or Pass */}
      <Modal open={!!stack} onClose={() => { stackOpen.current = false; setStack(null); scan(); }} wide
        title={stack?.focus ? 'Nearby now' : stack?.area ? `Nearby · ${stack.area}` : 'Nearby now'}
        actions={current && <SafetyMenu memberId={current.id} name={current.name} onDone={() => { decided(current); }} />}>
        {current ? (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs">
              <Badge tone="slate"><MapPin className="w-3 h-3" />{current.area ? `In ${current.area}` : 'Nearby'}{current.distance_band ? ` · ${current.distance_band}` : ''}</Badge>
              {activeAgo(current.last_active_min) && <Badge tone="slate">{activeAgo(current.last_active_min)}</Badge>}
              <span className="text-slate-500 ml-auto">{stackCards.length} to go{remaining != null ? ` · ${remaining} left today` : ''}</span>
            </div>
            {current.likes_you && (
              <div className="mb-4 rounded-xl border border-gold/50 bg-gold/10 p-3 text-sm flex items-center gap-2">
                <Heart className="w-4 h-4 text-rose-500 fill-rose-500 shrink-0" />{current.name} is interested in you. Say yes to match and start chatting.
              </div>
            )}
            <ProfileView m={current} />
            <div className="mt-5 grid grid-cols-2 gap-2 sticky bottom-0 bg-white dark:bg-navy-2 pt-2">
              <Button variant="outline" busy={busy} onClick={() => decide(current, false)}><X className="w-4 h-4" />Pass</Button>
              <Button busy={busy} onClick={() => decide(current, true)}><Heart className="w-4 h-4" />I'm interested</Button>
            </div>
          </>
        ) : (
          <Empty icon={<RadarRings className="w-5 h-5" />} title={outOfToday ? "That's today's profiles" : "You've seen everyone here"}>
            {outOfToday
              ? <>New profiles tomorrow. {onOpenPlan && <button className="text-gold underline cursor-pointer" onClick={() => { setStack(null); onOpenPlan(); }}>Compare plans</button>} to see more each day.</>
              : 'Try another area or a wider radius, or check back later.'}
          </Empty>
        )}
      </Modal>

      <Modal open={mapConsent} onClose={() => setMapConsent(false)} title="Show your pin on the map?">
        <div className="space-y-3 text-sm">
          <p>Compatible, verified members on the radar will see your photo pin, rounded to about 300 m and shifted a little each day. Never your exact spot.</p>
          <ul className="list-disc pl-5 space-y-1 text-slate-600 dark:text-slate-300">
            <li>You need at least one Safe Zone (for example home or work). Inside it you're hidden automatically.</li>
            <li>Only members who pass your filters and theirs can see you. People you block never can.</li>
            <li>You can switch back to By area or Ghost at any time.</li>
          </ul>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={() => setMapConsent(false)}>Not now</Button>
            <Button onClick={() => { setMapConsent(false); changePrivacy('map', true); }}><MapPin className="w-4 h-4" />I agree, show my pin</Button>
          </div>
        </div>
      </Modal>

      {/* A match who shares their location with you */}
      <Modal open={!!selected} onClose={() => setSelected(null)} wide>
        {selected && (
          <>
            <ProfileView m={selected} />
            <div className="mt-5 flex justify-end">
              {selected.match_id && <Button onClick={() => { const id = selected.match_id!; setSelected(null); onOpenChat(id); }}><MessageCircle className="w-4 h-4" />Open chat</Button>}
            </div>
          </>
        )}
      </Modal>

      <Modal open={!!mutual} onClose={() => setMutual(null)}>
        <div className="text-center py-4">
          <div className="match-burst" aria-hidden="true"><span /><span /><span /><i /></div>
          <h2 className="text-3xl font-display italic shimmer-gold">It's mutual</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-2">You and {mutual?.name} are both interested. Open the chat and start with one of their prompts.</p>
          <div className="mt-6 flex justify-center gap-2">
            <Button variant="ghost" onClick={() => setMutual(null)}>Keep exploring</Button>
            <Button onClick={() => { const id = mutual!.id; setMutual(null); onOpenChat(id); }}>Open chat</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

/** Nearby match alerts: get told when a visible match comes within your chosen distance. */
export function NearbyAlerts({ uid }: { uid: string }) {
  const toast = useToast();
  const [pref, setPref] = useState<NearbyAlert | null>(null);
  useEffect(() => { getNearbyAlert(uid).then(setPref).catch(() => setPref({ enabled: false, radius_m: 300, min_score: 75 })); }, [uid]);
  if (!pref) return null;
  const save = async (next: NearbyAlert) => {
    const prev = pref; setPref(next);
    try {
      await saveNearbyAlert(uid, next);
      if (next.enabled && !prev.enabled) {
        if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission().catch(() => {});
        toast(`You'll be alerted when someone new at ${next.min_score}%+ is within ${next.radius_m >= 1000 ? next.radius_m / 1000 + ' km' : next.radius_m + ' m'}`);
      }
    } catch (e) { setPref(prev); toast(e instanceof Error ? e.message : 'Could not save', 'err'); }
  };
  const label = (m: number) => (m >= 1000 ? `${m / 1000} km` : `${m} m`);
  return (
    <SettingRow icon={<BellRing className="w-4 h-4" />} title="Nearby match alerts"
      summary={pref.enabled ? `On · ${pref.min_score}%+ within ${label(pref.radius_m)}` : 'Off'}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm">Alert me</span>
        <Toggle checked={pref.enabled} onChange={(v) => save({ ...pref, enabled: v })} label="" />
      </div>
      <p className="text-[11px] text-slate-500">A notification when someone new you haven't matched with yet comes within range on the radar, so you don't have to keep checking. Only while you're visible, never their exact spot, at most once every 12 hours per person.</p>
      {pref.enabled && (
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs space-y-1"><span className="text-slate-500">Within</span>
            <Select value={String(pref.radius_m)} onChange={(e) => save({ ...pref, radius_m: Number(e.target.value) })} placeholder="Distance"
              options={[{ value: '300', label: '300 m' }, { value: '1000', label: '1 km' }, { value: '2000', label: '2 km' }]} />
          </label>
          <label className="text-xs space-y-1"><span className="text-slate-500">Match of at least</span>
            <Select value={String(pref.min_score)} onChange={(e) => save({ ...pref, min_score: Number(e.target.value) })} placeholder="Match %"
              options={[{ value: '60', label: '60%' }, { value: '75', label: '75%' }, { value: '90', label: '90%' }]} />
          </label>
        </div>
      )}
    </SettingRow>
  );
}

/** One collapsible row of the Radar settings list: same look for every setting. */
export function SettingRow({ icon, title, summary, children, open: forceOpen }: { icon: React.ReactNode; title: string; summary: string; children: React.ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (forceOpen) setOpen(true); }, [forceOpen]);
  return (
    <div>
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-3 p-3.5 text-left cursor-pointer hover:bg-black/[0.02] dark:hover:bg-white/[0.03]">
        <span className="w-8 h-8 rounded-full icon-disc flex items-center justify-center shrink-0">{icon}</span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-medium">{title}</span>
          <span className="block text-[11px] text-slate-500 truncate">{summary}</span>
        </span>
        <ChevronDown className={cx('w-4 h-4 text-slate-400 transition', open && 'rotate-180')} />
      </button>
      {open && <div className="px-3.5 pb-3.5 space-y-3">{children}</div>}
    </div>
  );
}
