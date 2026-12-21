// Place search for RDV (venues, favourite place, city of birth), using TomTom with RDV's own key.
// The key stays here on the server (secret TOMTOM_API_KEY). Answers in the same shape the app already reads
// (GeoJSON features with name, street, district, city, countrycode), so the app's search boxes keep working as before.
//   GET /places?q=...&lat=..&lon=..&limit=..[&bbox=..]          places and addresses (bbox present = UAE only)
//   GET /places?q=...&layer=city                                  cities and districts
//   GET /places/reverse?lat=..&lon=..                             name of a spot tapped on the map
const KEY = (Deno.env.get('TOMTOM_API_KEY') ?? '').trim().replace(/^['"]|['"]$/g, '');
const BASE = 'https://api.tomtom.com/search/2';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' } });

type Feature = { type: 'Feature'; geometry: { type: 'Point'; coordinates: [number, number] }; properties: Record<string, unknown> };

function toFeature(r: any, cityMode = false): Feature | null {
  const pos = r.position;
  const lat = typeof pos === 'string' ? +pos.split(',')[0] : pos?.lat;
  const lon = typeof pos === 'string' ? +pos.split(',')[1] : pos?.lon;
  if (lat == null || lon == null) return null;
  const a = r.address ?? {};
  const city = a.municipality ?? a.countrySecondarySubdivision ?? null;
  const district = a.municipalitySubdivision ?? null;
  const name = cityMode
    ? (r.entityType === 'MunicipalitySubdivision' ? district : city) ?? a.freeformAddress
    : r.poi?.name ?? (a.streetName ? [a.streetNumber, a.streetName].filter(Boolean).join(' ') : null) ?? district ?? city ?? a.freeformAddress;
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lon, lat] },
    properties: {
      osm_id: r.id ?? `${lat},${lon}`,
      name,
      street: a.streetName ?? null,
      district,
      city,
      state: a.countrySubdivisionName ?? a.countrySubdivision ?? null,
      countrycode: a.countryCode ?? null,
      category: r.poi?.categories?.[0] ?? null,
    },
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (!KEY) return json({ features: [], error: 'Place search is not set up yet' }, 503);
  // Signed-in members only, so nobody else can use up RDV's search allowance
  const auth = req.headers.get('authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return json({ features: [] }, 401);
  const who = await fetch(`${Deno.env.get('SUPABASE_URL')}/auth/v1/user`, {
    headers: { Authorization: auth, apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '' },
  });
  if (!who.ok) return json({ features: [] }, 401);
  try {
    const url = new URL(req.url);
    const p = url.searchParams;
    const lang = 'en-GB';

    if (url.pathname.endsWith('/reverse')) {
      const lat = +(p.get('lat') ?? ''), lon = +(p.get('lon') ?? '');
      if (!isFinite(lat) || !isFinite(lon)) return json({ features: [] });
      const r = await fetch(`${BASE}/reverseGeocode/${lat},${lon}.json?key=${KEY}&language=${lang}&returnSpeedLimit=false`);
      const j = await r.json();
      const feats = (j.addresses ?? []).map((x: any) => toFeature(x)).filter(Boolean);
      return json({ type: 'FeatureCollection', features: feats });
    }

    const q = (p.get('q') ?? '').trim().slice(0, 120);
    if (q.length < 2) return json({ features: [] });
    const limit = Math.min(Math.max(+(p.get('limit') ?? 10) || 10, 1), 20);
    const cityMode = p.getAll('layer').some((l) => l === 'city' || l === 'locality' || l === 'district');

    let endpoint: string;
    if (cityMode) {
      endpoint = `${BASE}/geocode/${encodeURIComponent(q)}.json?key=${KEY}&limit=${limit}&language=${lang}&entityTypeSet=Municipality,MunicipalitySubdivision`;
    } else {
      endpoint = `${BASE}/search/${encodeURIComponent(q)}.json?key=${KEY}&limit=${limit}&language=${lang}&typeahead=true&idxSet=POI,PAD,Addr,Str,Geo`;
      const lat = p.get('lat'), lon = p.get('lon');
      if (lat && lon) endpoint += `&lat=${+lat}&lon=${+lon}`;
      if (p.get('bbox')) endpoint += '&countrySet=AE';
    }
    // Restaurants, cafés and venues first (points of interest), then streets and areas to fill the list
    const urls = cityMode ? [endpoint] : [endpoint.replace('idxSet=POI,PAD,Addr,Str,Geo', 'idxSet=POI'), endpoint];
    const results: any[] = [];
    for (const u of urls) {
      const r = await fetch(u);
      if (!r.ok) { const t = (await r.text()).slice(0, 200); console.error('tomtom', r.status, t); if (!results.length) return json({ features: [], upstream: r.status }, 502); break; }
      const j = await r.json();
      for (const x of j.results ?? []) if (!results.some((y) => y.id === x.id)) results.push(x);
      if (results.length >= limit) break;
    }
    const feats = results.slice(0, limit).map((x: any) => toFeature(x, cityMode)).filter(Boolean);
    return json({ type: 'FeatureCollection', features: feats });
  } catch (e) {
    console.error(e);
    return json({ features: [] }, 500);
  }
});
