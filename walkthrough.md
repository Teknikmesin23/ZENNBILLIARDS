# ZENN BILLIARD — Gameplay, Multiplayer, Ranked, Betting Escrow & Daily Login Repair Walkthrough

## Security Summary

All gameplay settlement, betting escrow, rank progression, and daily reward workflows were hardened end-to-end so client browsers cannot forge coin payouts, bypass ranked verification, duplicate match settlements, or claim out-of-window daily streaks:

1. **Server-Authoritative Ranked & Online Match Verification (`ranked-referee` v2 + Supabase RPCs)**
   - Online matches (`online_ranked`, `quick_match`, `private_room`) resolve through `ranked-referee` v2 (`Authorization: Bearer <session_token>`), validating room/match membership, player identity, winner integrity, and `p_shots >= 0` (preventing HTTP 400 validation rejections on legal 0-shot forfeits/aborts while withholding base coin rewards when no shots occurred).
   - `private_room` completion is routed exclusively through `settleOnlineMatchViaSupabase` (1v1 & 2v2) using `match_results` uniqueness guards and wallet ledger entries in `wallet_transactions` to guarantee idempotency across retries and reconnects.
   - Anti-tamper database triggers guard `profiles` rank/coin/streak columns and `player_wallets` balances from unauthorized direct client mutations outside `SECURITY DEFINER` RPC execution contexts.

2. **Atomic Betting Escrow & Pot Distribution**
   - Entry stakes are deducted upfront on the server inside atomic RPCs (`start_private_room_match`, `join_matchmaking_queue`, `heartbeat_matchmaking_queue`, `start_bot_fallback_match`, `start_quick_ai_match`) and mirrored in `/server.ts`.
   - Early exits, cancelled lobbies, and zero-shot aborts invoke atomic refund paths (`leave_game_room`, `leave_matchmaking_queue`, `cancel_escrowed_match`) without awarding match completion rewards.
   - Valid completed wagered matches distribute the pooled pot (`2 * stake` per winning seat in 1v1 and `4 * stake` total split `2 * stake` per winning seat in 2v2) strictly on top of calibrated base match coins, and immediately sync `profile.coins` in the client store.

3. **Quick AI Match Anti-Abuse (`quick_ai_sessions`)**
   - Quick AI sessions require server-issued session tokens (`start_quick_ai_match`), validate minimum elapsed duration (`>= 12s` for wins), enforce unique session settlement (`record_quick_ai_match` / `/api/matches/quick-ai/settle`), and prevent replay farming.

4. **Daily Login Unlimited Streak (`Asia/Makassar`)**
   - `claim_daily_reward` (PostgreSQL `SECURITY DEFINER`) and `/api/rewards/daily` compute calendar dates exclusively in `Asia/Makassar` (`WITA`, UTC+8) using `FOR UPDATE` row locking and idempotent daily ledger entries.
   - Rewards follow `5000 + ((streak - 1) * 1000)` with no streak ceiling; skipping one or more calendar days resets the next claim to Day 1 (`5,000` coins).

---

## PoC Verification

### 1. Automated Unit Tests (`npx --yes tsx --test src/game/*.test.ts src/services/*.test.ts`)
Executed after the final code edit (`src/components/GameView.tsx`):
- **Result**: **104 / 104 tests passed**, 0 failed.
- Covered modules:
  - `src/game/dailyReward.ts` (Asia/Makassar boundary transitions, unlimited streak calculation, day-skip reset, WITA countdown).
  - `src/game/rankedReferee.ts` & `src/game/elo.ts` (RP calculation, division/tier progression, `p_shots >= 0` payload normalization, `server_verified` handling).
  - `src/game/quickMatchAi.ts` (coin reward calibration, AI stake escrow & pot payout calculation).
  - `src/services/supabaseHelpers.test.ts` (private room settlement routing, match result breakdowns, escrow sync).

### 2. Build & Type Safety Verification
Executed after the final code edit:
- `compile_applet` (Vite production bundle): **Succeeded**.
- `lint_applet` (`tsc --noEmit`): **Succeeded with 0 errors**.

### 3. Live Headless Browser Verification (`playwright-cli` on `http://localhost:3000`)
- **Round 1 (Main Menu, Daily Login, Mobile & Desktop Gameplay)**:
  - **Main Menu (`1440x900`)**: Loaded with `15,000` starter coins, `Daily Reward +5K` banner, 0 console errors.
  - **Daily Reward Modal (`1440x900`)**: Displayed `Unlimited Streak (+1,000/day)` and live `WITA` midnight countdown (`06:36:57 WITA`); clicking claim updated balance immediately (`15,000 -> 20,000`), marked Day 1 claimed, and locked the button (`Claimed · Next in 06:36:57 WITA`).
  - **Mobile Viewport (`390x844`)**: Zero horizontal overflow (`scrollWidth === clientWidth === 390`), clean top HUD, unclipped canvas (`382x212`), Fine Aim, and PowerBar (`44x176`).
  - **Desktop Gameplay (`1440x900`, `?autostart=1`)**: Verified Ball-in-Hand cue ball drag, PowerBar pull-and-release break shot, ball scattering, and pocketing (`#15`). Identified one HUD defect during active shot physics (`turnBanner` remained `"Ball in Hand: Drag cue ball to place"` while `simulating === true`), which was immediately fixed in `src/components/GameView.tsx`.
- **Round 2 (Post-Fix Targeted Verification after Dev Server Restart)**:
  - Opened `http://localhost:3000/?autostart=1` at `1440x900`, dragged cue ball in Ball-in-Hand, pulled and released PowerBar.
  - **Mid-Shot Capture & Snapshot**: Confirmed top HUD transitioned cleanly to `"Shot in progress..."` (with Fine Aim and Spin disabled during physics simulation) instead of stale `"Ball in Hand"`.
  - **Post-Shot Settled Snapshot**: Confirmed transition back to `"Your Turn"` (`25s`), pocketed ball `#15` visible in `Ball Return Channel`, Fine Aim (`23°`), PowerBar (`0%`), and **0 console errors**.

### 4. Pending User-Side Database Migration
The additive, idempotent SQL migration has been written to disk and is ready for review and manual execution on Supabase project `quvhqhgbxcdrjebniesm` (not executed by the agent):
- `/supabase/migrations/20261201000000_zenn_gameplay_ranked_betting_daily_repair.sql`
