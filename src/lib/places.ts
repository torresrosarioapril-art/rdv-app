import { supabase } from '@/lib/supabase';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '@/config/app';

/**
 * Place search through RDV's own server (TomTom with our key). Same answer shape as before:
 * { features: [{ geometry: { coordinates: [lng, lat] }, properties: { name, street, district, city, state, countrycode } }] }
 * path: '' for search, '/reverse' to name a spot on the map. Only signed-in members can search.
 */
export async function placeSearch(params: string, path: '' | '/reverse' = ''): Promise<{ features?: any[] }> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { features: [] };
  const r = await fetch(`${SUPABASE_URL}/functions/v1/places${path}?${params}`, {
    headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_PUBLISHABLE_KEY },
  });
  if (!r.ok) return { features: [] };
  return r.json();
}
