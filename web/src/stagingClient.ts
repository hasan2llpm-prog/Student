import {createClient} from '@supabase/supabase-js'
// Public browser key belongs to Student Lab only. Never substitute production credentials.
export const staging=createClient('https://qscypxckybvnrtvaogkf.supabase.co',"sb_publishable_lfskssPiD_KbJWwRsmaETg_e4SHDufb",{auth:{storageKey:'student-staging-auth-v1',persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}})
