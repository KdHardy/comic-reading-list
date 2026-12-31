// media-search: looks up items to add to a list (Supabase Edge Function).
//
// Called by the web app with { "type": "book", "query": "the overstory" } and the app's shared
// write secret in the `x-app-secret` header. Returns { "results": [...] }, each ready to pass to
// add_item_to_list, or { "error": "..." } with a message fit to show.
//
// Deploy with JWT checks off, as for Stuart: the app's key isn't a JWT and the secret is checked here.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleSearch } from './handler.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

Deno.serve((request) =>
  handleSearch(request, {
    async isSecretValid(secret) {
      const { data, error } = await db.from('app_secret').select('secret').limit(1).maybeSingle();
      if (error) throw error;
      return data?.secret === secret;
    },
    async takeSearch(provider, perMinute) {
      const { data, error } = await db.rpc('take_media_search', { p_provider: provider, p_per_minute: perMinute });
      if (error) throw error;
      return data === true;
    },
  })
);
