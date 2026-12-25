import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// This test branch cannot connect to Student production, even with injected env values.
export const supabase: SupabaseClient = createClient('https://student-lab.invalid', 'lab-only-no-credentials', {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'student-native-lab-isolated-auth' },
  global: { fetch: async () => { throw new Error('Network access blocked in Student Lab') } },
})
export const isSupabaseConfigured = false
