import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { labMode } from './labData'

// These are the same browser-safe Supabase project values used by Student Android.
// Service-role credentials are never sent to the browser or committed here.
const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? 'https://mlcbixsyizsuxxfjwrym.supabase.co'
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? 'sb_publishable_DDvBmb3o1x_VfArVUg-mzw_nbsR7rRA'

export const supabase: SupabaseClient = createClient(labMode ? 'https://student-lab.invalid' : url, labMode ? 'lab-only-no-credentials' : anonKey, {
  auth: { persistSession: !labMode, autoRefreshToken: !labMode, detectSessionInUrl: !labMode, ...(labMode ? { storageKey: 'student-lab-isolated-auth' } : {}) },
  ...(labMode ? { global: { fetch: async () => { throw new Error('Network access blocked in Student Lab') } } } : {}),
})

export const isSupabaseConfigured = !labMode
