# Supabase Setup for ZENN BILLIARD

## 1. Apply Database Migration
Run the SQL file in `/supabase/migrations/20261127000000_zenn_billiard_init.sql` via:
- Supabase Dashboard -> **SQL Editor** -> paste & run the script, OR
- Supabase CLI: `supabase db push`

This provisions:
- Tables: `profiles`, `user_settings`, `shop_items`, `friendships`, `rooms`, `room_invites`, `matches`, `match_history`, `coin_transactions`
- Anti-cheat triggers blocking client tampering on `coins`, `rank_points`, `highest_rank_points`, `stats`, `owned_items`, and `matches` metadata
- Atomic `SECURITY DEFINER` RPCs (`claim_daily_reward`, `purchase_shop_item`, `equip_shop_item`, `create_room`, `join_room_by_code`, `leave_room`, `start_room_match`, `request_match_rematch`, `respond_match_rematch`, `settle_non_ranked_match`, `record_quick_ai_match`)
- Storage bucket `avatars` + RLS
- Supabase Realtime publication for `rooms`, `room_invites`, and `matches`

## 2. Enable Auth Providers in Supabase Dashboard
Go to **Authentication -> Providers**:
1. **Email**: Enable Email & Password.
2. **Anonymous Sign-Ins**: Enable **Allow anonymous sign-ins** (so each device/browser Guest session receives an isolated Supabase UUID for cross-device rooms).
3. **Google**: Enable Google OAuth and supply your Google Cloud OAuth Client ID & Client Secret inside Supabase Dashboard (never put Client Secret in frontend/GitHub).

## 3. Environment Variables
Frontend (Vite / Netlify):
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

Backend (Node/Express server only — never prefix with `VITE_`):
- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY` (or Supabase Service Role Key)
- `SESSION_SECRET`
- `GEMINI_API_KEY` (if server-side Gemini features are enabled)

## 4. Redirect URLs (Wait Until Production Domain Is Ready)
Do not guess a production domain beforehand. Once your production domain is assigned:
- Add `https://<your-domain>/**` and `https://<your-domain>` under **Supabase -> Authentication -> URL Configuration -> Redirect URLs**.
- Set **Site URL** to `https://<your-domain>`.
- Add `https://<your-supabase-project>.supabase.co/auth/v1/callback` as an Authorized Redirect URI in Google Cloud Console OAuth credentials, and add `https://<your-domain>` to Authorized JavaScript Origins.
