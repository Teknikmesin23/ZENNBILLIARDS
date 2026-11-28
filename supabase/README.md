# Supabase Setup for ZENN BILLIARD

## 1. Apply Additive Database Migration (Safe, Non-Destructive)
If your Supabase database already has `profiles` (`user_id`), `player_wallets`, `game_rooms`, `game_room_players`, `friend_requests`, `match_results`, `create_game_room`, and `join_game_room`, **do NOT reset or drop existing data**.

Run ONLY the additive migration file:
- `/supabase/migrations/20261128000000_zenn_matchmaking_and_state.sql`

via **Supabase Dashboard -> SQL Editor -> Paste & Run**.

This safely adds without modifying existing player data:
- `game_rooms.match_id` & `game_rooms.updated_at` (`ADD COLUMN IF NOT EXISTS`)
- `game_match_states` (real-time turn, shot, balls, aim, rematch sync across devices)
- `matchmaking_queue` (cross-device **Quick Match** & **Ranked** player-first matchmaking queue)
- Atomic `SECURITY DEFINER` RPCs: `leave_game_room`, `start_private_room_match`, `join_matchmaking_queue`, `heartbeat_matchmaking_queue`, `leave_matchmaking_queue`, `start_bot_fallback_match`, `settle_online_match_result`
- Anti-tamper triggers blocking direct client updates to `profiles.rank_points`, `profiles.rank_tier`, `profiles.rank_division`, and `player_wallets.coins`
- Safe `supabase_realtime` publication registration for `game_rooms`, `game_room_players`, `game_match_states`, and `matchmaking_queue`

## 2. Enable Auth Providers in Supabase Dashboard
Go to **Authentication -> Providers**:
1. **Email**: Enable Email & Password.
2. **Anonymous Sign-Ins**: Enable **Allow anonymous sign-ins** so every Guest session on each device receives its own isolated Supabase `user_id` and can join cross-device friend rooms via room code/link.
3. **Google**:
   - Enable Google OAuth and paste your **Client ID** and **Client Secret** inside Supabase Dashboard (**never** place Client Secret in frontend files or git).
   - In **Google Cloud Console -> Credentials -> OAuth 2.0 Client IDs -> Authorized Redirect URIs**, add exact callback:
     `https://quvhqhgbxcdrjebniesm.supabase.co/auth/v1/callback`
   - In **Google Cloud Console -> OAuth consent screen**: if **Publishing status** is **Testing**, add your test Google emails under **Test users**, or publish the app to **In production** to avoid `403: access_denied` / `org_internal`.
   - In **Supabase -> Authentication -> URL Configuration**: add your AI Studio preview URL (and wildcard `https://<preview-host>/**`) to **Redirect URLs**, and set **Site URL** accordingly.

## 3. Environment Variables
Frontend (Vite / AI Studio Env):
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

Keep all secrets (`SUPABASE_SECRET_KEY`, service role keys, Google Client Secret, database passwords) strictly in server/platform secret storage, never in `VITE_*` or repository code.
