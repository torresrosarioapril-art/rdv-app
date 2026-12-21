// Phone alerts (web push) for the RDV home-screen app.
// GET  -> returns the public key members' phones use to subscribe (creates the keys on first use).
// POST -> called by the database for each new notification (checked with an internal token); sends it to the member's phones.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

async function config() {
  const { data, error } = await db.from('push_config').select('*').eq('id', 1).single();
  if (error) throw error;
  if (!data.vapid_public || !data.vapid_private) {
    const k = webpush.generateVAPIDKeys();
    await db.from('push_config').update({ vapid_public: k.publicKey, vapid_private: k.privateKey }).eq('id', 1).is('vapid_public', null);
    return config();
  }
  return data as { vapid_public: string; vapid_private: string; internal_token: string };
}

// What the alert says on the lock screen. Kept short and discreet (no names on the lock screen).
function message(type: string, d: Record<string, any>): { title: string; body: string; url: string } | null {
  const chat = d.match_id ? `/?open=chat&match=${d.match_id}` : '/?open=chat';
  const where = (m: number) => (m >= 1000 ? `${m / 1000} km` : `${m} m`);
  switch (type) {
    case 'nearby_match': return { title: 'A match is near you 💛', body: `Someone ${d.score ?? ''}% compatible is within ${where(d.within_m ?? 300)}. Open the radar to see.`, url: '/?open=radar' };
    case 'radar_interest': return { title: 'Someone is interested in you', body: `A ${d.score ?? ''}% match nearby liked your profile.`, url: '/?open=radar' };
    case 'location_shared': return { title: 'Location shared with you', body: 'Your match is sharing their location with you.', url: '/?open=radar' };
    case 'message': return { title: 'New message', body: 'You have a new message on Rendez-vous.', url: chat };
    case 'new_match': return { title: "It's a match 💛", body: 'Say hello.', url: chat };
    case 'radar_connect': return { title: 'New message from the radar', body: 'Someone nearby messaged you.', url: chat };
    case 'ping': return { title: 'You got a Ping', body: 'They would like to meet.', url: chat };
    case 'invitation': return { title: 'Date invitation', body: 'You have a new date invitation.', url: chat };
    case 'invitation_accepted': return { title: 'Your date is confirmed 🥂', body: 'See the details in your chat.', url: chat };
    case 'invitation_declined': return { title: 'Date invitation', body: 'Your invitation was declined.', url: chat };
    case 'invitation_countered': return { title: 'New time suggested', body: 'A new time was suggested for your date.', url: chat };
    case 'date_change': return { title: 'Date update', body: 'A change to your date was suggested.', url: chat };
    case 'match_nudge': return { title: 'Ready to meet?', body: `It's been ${d.days ?? 30} days since you matched.`, url: chat };
    case 'verification_approved': return { title: "You're verified", body: 'Welcome to Rendez-vous.', url: '/' };
    default: return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const cfg = await config();
    if (req.method === 'GET') return json({ publicKey: cfg.vapid_public });
    if (req.method !== 'POST') return json({ error: 'Not allowed' }, 405);
    if (req.headers.get('x-push-token') !== cfg.internal_token) return json({ error: 'Not allowed' }, 401);

    const { notification_id } = await req.json();
    const { data: n } = await db.from('notifications').select('user_id,type,payload').eq('id', notification_id).single();
    if (!n) return json({ sent: 0 });
    const msg = message(n.type, n.payload ?? {});
    if (!msg) return json({ sent: 0 });
    const { data: subs } = await db.from('push_subscriptions').select('endpoint,p256dh,auth').eq('user_id', n.user_id);

    webpush.setVapidDetails('mailto:torresrosarioapril@gmail.com', cfg.vapid_public, cfg.vapid_private);
    let sent = 0;
    for (const s of subs ?? []) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ ...msg, tag: n.type }), { TTL: 3600, urgency: 'high' });
        sent++;
        await db.from('push_subscriptions').update({ last_ok_at: new Date().toISOString() }).eq('endpoint', s.endpoint);
      } catch (e: any) {
        // The phone unsubscribed or the app was removed: forget this subscription
        if (e?.statusCode === 404 || e?.statusCode === 410) await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
        else console.error('push failed', e?.statusCode, e?.body);
      }
    }
    return json({ sent });
  } catch (e) {
    console.error(e);
    return json({ error: 'Push error' }, 500);
  }
});
