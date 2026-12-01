-- ZENN BILLIARD — Additive Gameplay, Ranked, Betting Escrow, Wallet Ledger & Daily Streak (Asia/Makassar) Migration
-- Safe, idempotent, and non-destructive on top of existing Supabase schema
-- (profiles.user_id, player_wallets, game_rooms, game_room_players, game_match_states,
--  matchmaking_queue, match_results, guilds, guild_members, player_likes).
-- Does NOT drop or recreate tables, delete user data, or reset/modify existing coin balances.

-- ============================================================================
-- 1. Wallet Ledger & Safe 64-bit Coin Precision
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'player_wallets'
      AND column_name = 'coins'
      AND data_type <> 'bigint'
  ) THEN
    BEGIN
      ALTER TABLE public.player_wallets ALTER COLUMN coins TYPE bigint;
    EXCEPTION WHEN OTHERS THEN
      -- Non-fatal if a dependent view blocks type widening
      NULL;
    END;
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS public.wallet_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount bigint NOT NULL,
  balance_after bigint NOT NULL,
  tx_type text NOT NULL CHECK (
    tx_type IN (
      'daily_reward',
      'match_base_reward',
      'match_stake_escrow',
      'match_stake_refund',
      'match_bet_pot',
      'tier_reward',
      'shop_purchase',
      'guild_creation',
      'starter_bonus',
      'adjustment'
    )
  ),
  reference_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_user_created
  ON public.wallet_transactions (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_ref
  ON public.wallet_transactions (user_id, tx_type, reference_id)
  WHERE reference_id IS NOT NULL;

ALTER TABLE public.wallet_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own wallet_transactions" ON public.wallet_transactions;
CREATE POLICY "Users can view own wallet_transactions"
  ON public.wallet_transactions FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

REVOKE INSERT, UPDATE, DELETE ON public.wallet_transactions FROM anon, authenticated;
GRANT SELECT ON public.wallet_transactions TO authenticated;

-- ============================================================================
-- 2. Escrow & Quick-AI Match Session Columns/Tables (Additive)
-- ============================================================================
ALTER TABLE IF EXISTS public.game_rooms
  ADD COLUMN IF NOT EXISTS escrowed_stake bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stake_escrowed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS escrowed_uids uuid[] NOT NULL DEFAULT '{}'::uuid[];

ALTER TABLE IF EXISTS public.matchmaking_queue
  ADD COLUMN IF NOT EXISTS stake_escrowed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS escrowed_amount bigint NOT NULL DEFAULT 0;

ALTER TABLE IF EXISTS public.game_match_states
  ADD COLUMN IF NOT EXISTS escrowed_stake bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pot_amount bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS escrow_settled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS escrow_refunded boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.quick_ai_sessions (
  match_id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  ball_mode text NOT NULL DEFAULT '8_ball' CHECK (ball_mode IN ('8_ball', '9_ball')),
  stake bigint NOT NULL DEFAULT 0 CHECK (stake >= 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'settled', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_quick_ai_sessions_user_created
  ON public.quick_ai_sessions (user_id, created_at DESC);

ALTER TABLE public.quick_ai_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own quick_ai_sessions" ON public.quick_ai_sessions;
CREATE POLICY "Users can view own quick_ai_sessions"
  ON public.quick_ai_sessions FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

REVOKE INSERT, UPDATE, DELETE ON public.quick_ai_sessions FROM anon, authenticated;
GRANT SELECT ON public.quick_ai_sessions TO authenticated;

-- ============================================================================
-- 3. Hardened Anti-Tamper Triggers (Explicit search_path + Service Role Check)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.zenn_guard_profile_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_setting('zenn.bypass_guard', true) = '1'
     OR auth.role() = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.rank_points := 0;
    NEW.rank_tier := 'Silver';
    NEW.rank_division := 'I';
    NEW.highest_rank_points := 0;
    NEW.active_background := 'bg_starter';
    NEW.owned_backgrounds := ARRAY['bg_starter']::text[];
    NEW.claimed_tier_rewards := '{}'::text[];
    NEW.owned_items := public.zenn_default_free_items();
    NEW.equipped_cue := 'cue_basic';
    NEW.equipped_table := 'table_tournament_blue';
    NEW.equipped_venue := 'venue_billiard_cafe';
    NEW.equipped_frame := 'frame_bronze';
    NEW.equipped_effect := 'effect_classic';
    NEW.equipped_avatar := 'avatar_ace';
    NEW.daily_streak := 0;
    NEW.last_daily_claim := '';
    NEW.likes_count := 0;
    NEW.xp := 0;
    NEW.level := 1;
    RETURN NEW;
  END IF;

  NEW.user_id := OLD.user_id;
  NEW.player_id := OLD.player_id;
  NEW.rank_points := OLD.rank_points;
  NEW.rank_tier := OLD.rank_tier;
  NEW.rank_division := OLD.rank_division;
  NEW.highest_rank_points := OLD.highest_rank_points;
  NEW.active_background := OLD.active_background;
  NEW.owned_backgrounds := OLD.owned_backgrounds;
  NEW.claimed_tier_rewards := OLD.claimed_tier_rewards;
  NEW.owned_items := OLD.owned_items;
  NEW.equipped_cue := OLD.equipped_cue;
  NEW.equipped_table := OLD.equipped_table;
  NEW.equipped_venue := OLD.equipped_venue;
  NEW.equipped_frame := OLD.equipped_frame;
  NEW.equipped_effect := OLD.equipped_effect;
  NEW.equipped_avatar := OLD.equipped_avatar;
  NEW.daily_streak := OLD.daily_streak;
  NEW.last_daily_claim := OLD.last_daily_claim;
  NEW.likes_count := OLD.likes_count;
  NEW.xp := OLD.xp;
  NEW.level := OLD.level;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.zenn_guard_wallet_tamper()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_setting('zenn.bypass_guard', true) = '1'
     OR auth.role() = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.coins := LEAST(15000, GREATEST(0, COALESCE(NEW.coins, 15000)));
    RETURN NEW;
  END IF;

  NEW.coins := OLD.coins;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.zenn_guard_match_state_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_setting('zenn.bypass_guard', true) = '1'
     OR auth.role() = 'service_role' THEN
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  NEW.match_id := OLD.match_id;
  NEW.room_id := OLD.room_id;
  NEW.player_a := OLD.player_a;
  NEW.player_b := OLD.player_b;
  NEW.player_a2 := OLD.player_a2;
  NEW.player_b2 := OLD.player_b2;
  NEW.participants := OLD.participants;
  NEW.game_mode := OLD.game_mode;
  NEW.ball_mode := OLD.ball_mode;
  NEW.team_format := OLD.team_format;
  NEW.stake := OLD.stake;
  NEW.escrowed_stake := OLD.escrowed_stake;
  NEW.pot_amount := OLD.pot_amount;
  NEW.escrow_settled := OLD.escrow_settled;
  NEW.escrow_refunded := OLD.escrow_refunded;
  NEW.settled_uids := OLD.settled_uids;
  NEW.server_verified := OLD.server_verified;

  IF OLD.status IN ('completed', 'cancelled') THEN
    NEW.status := OLD.status;
    NEW.winner_id := OLD.winner_id;
    NEW.win_reason := OLD.win_reason;
    NEW.ended_at := OLD.ended_at;
    NEW.current_turn := OLD.current_turn;
    NEW.seq := OLD.seq;
    NEW.balls := OLD.balls;
    NEW.rules := OLD.rules;
    NEW.last_action := OLD.last_action;
  ELSIF NEW.status = 'completed' THEN
    IF NEW.winner_id IS NOT NULL AND NOT (NEW.winner_id = ANY (OLD.participants)) THEN
      RAISE EXCEPTION 'Winner must be a match participant' USING ERRCODE = '42501';
    END IF;
    NEW.ended_at := COALESCE(NEW.ended_at, now());
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.zenn_guard_match_results_direct()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_setting('zenn.bypass_guard', true) = '1'
     OR auth.role() IS DISTINCT FROM 'authenticated' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  RAISE EXCEPTION 'Direct writes to match_results are forbidden; use authoritative settlement RPCs'
    USING ERRCODE = '42501';
END;
$$;

-- ============================================================================
-- 4. Daily Login Unlimited Streak RPC (Strict Asia/Makassar WITA Timezone)
--    Formula: reward_coins = 5000 + ((streak - 1) * 1000), NO cap!
--    Missed >= 1 calendar day resets streak to 1 (5,000 coins).
-- ============================================================================
CREATE OR REPLACE FUNCTION public.claim_daily_reward()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_prof public.profiles%ROWTYPE;
  v_today_date date := (timezone('Asia/Makassar', now()))::date;
  v_yesterday_date date := ((timezone('Asia/Makassar', now()))::date - 1);
  v_today text := to_char((timezone('Asia/Makassar', now()))::date, 'YYYY-MM-DD');
  v_last_raw text := '';
  v_last_date date := NULL;
  v_new_streak integer := 1;
  v_streak_reset boolean := false;
  v_reward_coins bigint := 5000;
  v_new_coins bigint := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT * INTO v_prof
  FROM public.profiles
  WHERE user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'PROFILE_NOT_FOUND', 'error', 'Player profile not found');
  END IF;

  v_last_raw := left(btrim(COALESCE(v_prof.last_daily_claim, '')), 10);
  IF v_last_raw ~ '^\d{4}-\d{2}-\d{2}$' THEN
    v_last_date := v_last_raw::date;
  END IF;

  IF v_last_date = v_today_date THEN
    SELECT COALESCE(coins, 0) INTO v_new_coins FROM public.player_wallets WHERE user_id = v_uid;
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'ALREADY_CLAIMED_TODAY',
      'error', 'Daily reward already claimed today (Asia/Makassar).',
      'streak', GREATEST(1, COALESCE(v_prof.daily_streak, 1)),
      'last_daily_claim', v_today,
      'coins', COALESCE(v_new_coins, 0),
      'timezone', 'Asia/Makassar'
    );
  END IF;

  IF v_last_date = v_yesterday_date THEN
    v_new_streak := GREATEST(1, COALESCE(v_prof.daily_streak, 0) + 1);
    v_streak_reset := false;
  ELSE
    v_streak_reset := (v_last_date IS NOT NULL AND COALESCE(v_prof.daily_streak, 0) > 0);
    v_new_streak := 1;
  END IF;

  -- Unlimited progressive formula: Day 1 = 5,000; Day N = 5,000 + (N - 1) * 1,000
  v_reward_coins := 5000::bigint + ((v_new_streak - 1)::bigint * 1000::bigint);

  PERFORM set_config('zenn.bypass_guard', '1', true);

  INSERT INTO public.player_wallets (user_id, coins)
  VALUES (v_uid, 15000)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(coins, 0) INTO v_new_coins
  FROM public.player_wallets
  WHERE user_id = v_uid
  FOR UPDATE;

  UPDATE public.player_wallets
    SET coins = public.player_wallets.coins + v_reward_coins,
        updated_at = now()
  WHERE user_id = v_uid
  RETURNING coins INTO v_new_coins;

  UPDATE public.profiles
    SET daily_streak = v_new_streak,
        last_daily_claim = v_today
  WHERE user_id = v_uid;

  INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
  VALUES (
    v_uid,
    v_reward_coins,
    v_new_coins,
    'daily_reward',
    format('day_%s_%s', v_new_streak, v_today),
    jsonb_build_object('streak', v_new_streak, 'timezone', 'Asia/Makassar', 'streak_reset', v_streak_reset)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'reward_coins', v_reward_coins,
    'streak', v_new_streak,
    'streak_reset', v_streak_reset,
    'last_daily_claim', v_today,
    'coins', v_new_coins,
    'timezone', 'Asia/Makassar'
  );
END;
$$;

-- ============================================================================
-- 5. Helper: Safe Stale Queue Cleanup with Automatic Escrow Refund
-- ============================================================================
CREATE OR REPLACE FUNCTION public.zenn_prune_stale_matchmaking_queue()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_stale record;
  v_new_bal bigint;
BEGIN
  PERFORM set_config('zenn.bypass_guard', '1', true);

  FOR v_stale IN
    SELECT queue_id, user_id, stake_escrowed, escrowed_amount
    FROM public.matchmaking_queue
    WHERE (status = 'waiting' AND (heartbeat_at < now() - interval '35 seconds' OR expires_at < now()))
       OR (status = 'matched' AND created_at < now() - interval '15 minutes')
    ORDER BY user_id ASC
    FOR UPDATE SKIP LOCKED
  LOOP
    IF v_stale.stake_escrowed AND COALESCE(v_stale.escrowed_amount, 0) > 0 THEN
      INSERT INTO public.player_wallets (user_id, coins)
      VALUES (v_stale.user_id, 15000)
      ON CONFLICT (user_id) DO NOTHING;

      UPDATE public.player_wallets
        SET coins = coins + v_stale.escrowed_amount,
            updated_at = now()
      WHERE user_id = v_stale.user_id
      RETURNING coins INTO v_new_bal;

      INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
      VALUES (
        v_stale.user_id,
        v_stale.escrowed_amount,
        COALESCE(v_new_bal, 0),
        'match_stake_refund',
        v_stale.queue_id::text,
        jsonb_build_object('reason', 'queue_timeout')
      );
    END IF;

    DELETE FROM public.matchmaking_queue WHERE queue_id = v_stale.queue_id;
  END LOOP;
END;
$$;

-- ============================================================================
-- 6. Atomic Betting Escrow Lifecycle for Private Rooms & Matchmaking
-- ============================================================================
CREATE OR REPLACE FUNCTION public.leave_game_room(p_room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_room public.game_rooms%ROWTYPE;
  v_refund_uid uuid;
  v_new_bal bigint;
  v_refunded bigint := 0;
  v_caller_coins bigint := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Not authenticated');
  END IF;

  SELECT * INTO v_room
  FROM public.game_rooms
  WHERE room_id = p_room_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'already_missing', true);
  END IF;

  -- Safety net: refund any escrowed stakes if a waiting room somehow held escrow
  IF v_room.status = 'waiting' AND v_room.stake_escrowed AND COALESCE(v_room.escrowed_stake, 0) > 0 THEN
    PERFORM set_config('zenn.bypass_guard', '1', true);
    FOR v_refund_uid IN
      SELECT u FROM unnest(COALESCE(v_room.escrowed_uids, '{}'::uuid[])) AS u ORDER BY u ASC
    LOOP
      IF v_room.host_id = v_uid OR v_refund_uid = v_uid THEN
        UPDATE public.player_wallets
          SET coins = coins + v_room.escrowed_stake,
              updated_at = now()
        WHERE user_id = v_refund_uid
        RETURNING coins INTO v_new_bal;

        INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
        VALUES (
          v_refund_uid,
          v_room.escrowed_stake,
          COALESCE(v_new_bal, 0),
          'match_stake_refund',
          p_room_id::text,
          jsonb_build_object('reason', 'left_waiting_room')
        );
        IF v_refund_uid = v_uid THEN
          v_refunded := v_room.escrowed_stake;
          v_caller_coins := v_new_bal;
        END IF;
      END IF;
    END LOOP;

    IF v_room.host_id = v_uid THEN
      UPDATE public.game_rooms
        SET stake_escrowed = false, escrowed_stake = 0, escrowed_uids = '{}'::uuid[]
      WHERE room_id = p_room_id;
    ELSE
      UPDATE public.game_rooms
        SET escrowed_uids = array_remove(escrowed_uids, v_uid)
      WHERE room_id = p_room_id;
    END IF;
  END IF;

  IF v_room.host_id = v_uid THEN
    UPDATE public.game_rooms
      SET status = CASE WHEN v_room.status = 'waiting' THEN 'cancelled' ELSE v_room.status END,
          updated_at = now()
    WHERE room_id = p_room_id;
    DELETE FROM public.game_room_players WHERE room_id = p_room_id;
  ELSE
    DELETE FROM public.game_room_players WHERE room_id = p_room_id AND user_id = v_uid;
  END IF;

  IF v_caller_coins IS NULL THEN
    SELECT coins INTO v_caller_coins FROM public.player_wallets WHERE user_id = v_uid;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'refunded', v_refunded,
    'coins', v_caller_coins
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.start_private_room_match(
  p_room_id uuid,
  p_match_id text,
  p_balls jsonb,
  p_rules jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_room public.game_rooms%ROWTYPE;
  v_pa uuid;
  v_pb uuid;
  v_pa2 uuid;
  v_pb2 uuid;
  v_participants uuid[];
  v_ordered_uids uuid[];
  v_p_uid uuid;
  v_required integer;
  v_count integer;
  v_stake bigint := 0;
  v_pot bigint := 0;
  v_bal bigint := 0;
  v_new_bal bigint := 0;
  v_caller_coins bigint := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Not authenticated');
  END IF;

  SELECT * INTO v_room
  FROM public.game_rooms
  WHERE room_id = p_room_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Room not found');
  END IF;

  IF v_room.host_id <> v_uid THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Only the room host can start the match');
  END IF;

  IF v_room.status = 'playing' AND COALESCE(v_room.match_id, '') <> '' THEN
    SELECT coins INTO v_caller_coins FROM public.player_wallets WHERE user_id = v_uid;
    RETURN jsonb_build_object(
      'ok', true,
      'already_started', true,
      'match_id', v_room.match_id,
      'room_id', p_room_id,
      'coins', v_caller_coins
    );
  END IF;

  IF v_room.status <> 'waiting' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Room is not in waiting state');
  END IF;

  v_required := CASE WHEN COALESCE(v_room.team_format, '1v1') = '2v2' THEN 4 ELSE 2 END;

  SELECT
    MAX(CASE WHEN seat_no = 1 THEN user_id::text END)::uuid,
    MAX(CASE WHEN seat_no = 2 THEN user_id::text END)::uuid,
    MAX(CASE WHEN seat_no = 3 THEN user_id::text END)::uuid,
    MAX(CASE WHEN seat_no = 4 THEN user_id::text END)::uuid,
    COUNT(DISTINCT user_id)
  INTO v_pa, v_pb, v_pa2, v_pb2, v_count
  FROM public.game_room_players
  WHERE room_id = p_room_id;

  IF v_pa IS NULL THEN v_pa := v_room.host_id; END IF;

  IF v_count < v_required OR v_pb IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'All player seats must be filled before starting');
  END IF;

  IF v_required = 4 AND (v_pa2 IS NULL OR v_pb2 IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'All 4 seats must be filled for 2v2');
  END IF;

  v_participants := ARRAY_REMOVE(ARRAY[v_pa, v_pb, v_pa2, v_pb2], NULL);
  v_stake := GREATEST(0, COALESCE(v_room.stake, 0)::bigint);

  PERFORM set_config('zenn.bypass_guard', '1', true);

  IF v_stake > 0 THEN
    -- Deterministic ascending UUID wallet lock prevents deadlocks across concurrent starts
    SELECT ARRAY(SELECT DISTINCT u FROM unnest(v_participants) AS u ORDER BY u ASC)
    INTO v_ordered_uids;

    FOREACH v_p_uid IN ARRAY v_ordered_uids LOOP
      INSERT INTO public.player_wallets (user_id, coins)
      VALUES (v_p_uid, 15000)
      ON CONFLICT (user_id) DO NOTHING;

      SELECT COALESCE(coins, 0) INTO v_bal
      FROM public.player_wallets
      WHERE user_id = v_p_uid
      FOR UPDATE;

      IF v_bal < v_stake THEN
        RETURN jsonb_build_object(
          'ok', false,
          'code', 'INSUFFICIENT_COINS',
          'error', 'One or more players do not have enough coins for this room stake.'
        );
      END IF;
    END LOOP;

    FOREACH v_p_uid IN ARRAY v_ordered_uids LOOP
      UPDATE public.player_wallets
        SET coins = coins - v_stake,
            updated_at = now()
      WHERE user_id = v_p_uid
      RETURNING coins INTO v_new_bal;

      INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
      VALUES (
        v_p_uid,
        -v_stake,
        v_new_bal,
        'match_stake_escrow',
        p_match_id,
        jsonb_build_object('game_mode', 'private_room', 'room_id', p_room_id, 'team_format', v_room.team_format)
      );

      IF v_p_uid = v_uid THEN
        v_caller_coins := v_new_bal;
      END IF;
    END LOOP;

    v_pot := v_stake * array_length(v_participants, 1);
  ELSE
    SELECT coins INTO v_caller_coins FROM public.player_wallets WHERE user_id = v_uid;
  END IF;

  INSERT INTO public.game_match_states (
    match_id, room_id, player_a, player_b, player_a2, player_b2,
    participants, game_mode, ball_mode, team_format, stake,
    escrowed_stake, pot_amount, escrow_settled, escrow_refunded,
    current_turn, status, seq, balls, rules, last_action, server_verified, updated_at
  ) VALUES (
    p_match_id,
    p_room_id,
    v_pa,
    v_pb,
    v_pa2,
    v_pb2,
    v_participants,
    'private_room',
    CASE WHEN v_room.ball_mode = '9_ball' THEN '9_ball' ELSE '8_ball' END,
    CASE WHEN v_room.team_format = '2v2' THEN '2v2' ELSE '1v1' END,
    v_stake::integer,
    v_stake,
    v_pot,
    false,
    false,
    'A',
    'active',
    1,
    COALESCE(p_balls, '[]'::jsonb),
    COALESCE(p_rules, '{}'::jsonb),
    jsonb_build_object(
      'type', 'init',
      'actorSlot', 'A',
      'seq', 1,
      'timestamp', floor(extract(epoch FROM now()) * 1000)::bigint
    ),
    false,
    now()
  )
  ON CONFLICT (match_id) DO UPDATE SET
    room_id = EXCLUDED.room_id,
    status = 'active',
    updated_at = now();

  UPDATE public.game_rooms
    SET status = 'playing',
        match_id = p_match_id,
        escrowed_stake = v_stake,
        stake_escrowed = (v_stake > 0),
        escrowed_uids = CASE WHEN v_stake > 0 THEN v_participants ELSE '{}'::uuid[] END,
        updated_at = now()
  WHERE room_id = p_room_id;

  RETURN jsonb_build_object(
    'ok', true,
    'match_id', p_match_id,
    'room_id', p_room_id,
    'participants', v_participants,
    'stake', v_stake,
    'pot_amount', v_pot,
    'coins', v_caller_coins
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.join_matchmaking_queue(
  p_queue_mode text,
  p_ball_mode text,
  p_stake integer,
  p_balls jsonb,
  p_rules jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_mode text := CASE WHEN p_queue_mode = 'ranked' THEN 'ranked' ELSE 'quick' END;
  v_ball text := CASE WHEN p_ball_mode = '9_ball' THEN '9_ball' ELSE '8_ball' END;
  v_stake integer := CASE WHEN v_mode = 'ranked' THEN 0 ELSE GREATEST(0, COALESCE(p_stake, 0)) END;
  v_coins bigint := 0;
  v_rp integer := 0;
  v_tier_idx integer := 0;
  v_existing public.matchmaking_queue%ROWTYPE;
  v_opp record;
  v_match_id text;
  v_opp_coins bigint := 0;
  v_pot bigint := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_SIGNED_IN', 'error', 'Please sign in first.');
  END IF;

  PERFORM public.zenn_prune_stale_matchmaking_queue();
  PERFORM set_config('zenn.bypass_guard', '1', true);

  INSERT INTO public.player_wallets (user_id, coins)
  VALUES (v_uid, 15000)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(coins, 0) INTO v_coins
  FROM public.player_wallets
  WHERE user_id = v_uid
  FOR UPDATE;

  -- Refund any prior unconsumed queue escrow before replacing queue entry
  SELECT * INTO v_existing
  FROM public.matchmaking_queue
  WHERE user_id = v_uid
  FOR UPDATE;

  IF FOUND AND v_existing.status = 'waiting' AND v_existing.stake_escrowed AND COALESCE(v_existing.escrowed_amount, 0) > 0 THEN
    UPDATE public.player_wallets
      SET coins = coins + v_existing.escrowed_amount,
          updated_at = now()
    WHERE user_id = v_uid
    RETURNING coins INTO v_coins;

    INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
    VALUES (
      v_uid,
      v_existing.escrowed_amount,
      v_coins,
      'match_stake_refund',
      v_existing.queue_id::text,
      jsonb_build_object('reason', 'requeue_replace')
    );
  END IF;

  IF v_stake > 0 AND v_coins < v_stake THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_COINS', 'error', 'Not enough coins for this table stake.', 'coins', v_coins);
  END IF;

  IF v_stake > 0 THEN
    UPDATE public.player_wallets
      SET coins = coins - v_stake,
          updated_at = now()
    WHERE user_id = v_uid
    RETURNING coins INTO v_coins;

    INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
    VALUES (
      v_uid,
      -v_stake,
      v_coins,
      'match_stake_escrow',
      'queue_' || v_uid::text,
      jsonb_build_object('queue_mode', v_mode, 'ball_mode', v_ball, 'stake', v_stake)
    );
  END IF;

  SELECT COALESCE(rank_points, 0) INTO v_rp
  FROM public.profiles
  WHERE user_id = v_uid;

  SELECT public.zenn_tier_index((SELECT tier FROM public.zenn_rank_info_for_points(v_rp))) INTO v_tier_idx;

  INSERT INTO public.matchmaking_queue (
    user_id, queue_mode, ball_mode, stake, stake_escrowed, escrowed_amount,
    rank_points, status, matched_match_id, matched_opponent_id,
    payload_balls, payload_rules, heartbeat_at, expires_at
  ) VALUES (
    v_uid, v_mode, v_ball, v_stake, (v_stake > 0), v_stake,
    GREATEST(0, COALESCE(v_rp, 0)), 'waiting', NULL, NULL,
    COALESCE(p_balls, '[]'::jsonb), COALESCE(p_rules, '{}'::jsonb), now(), now() + interval '3 minutes'
  )
  ON CONFLICT (user_id) DO UPDATE SET
    queue_mode = EXCLUDED.queue_mode,
    ball_mode = EXCLUDED.ball_mode,
    stake = EXCLUDED.stake,
    stake_escrowed = EXCLUDED.stake_escrowed,
    escrowed_amount = EXCLUDED.escrowed_amount,
    rank_points = EXCLUDED.rank_points,
    status = 'waiting',
    matched_match_id = NULL,
    matched_opponent_id = NULL,
    payload_balls = EXCLUDED.payload_balls,
    payload_rules = EXCLUDED.payload_rules,
    heartbeat_at = now(),
    expires_at = now() + interval '3 minutes',
    created_at = now();

  IF v_mode = 'ranked' THEN
    SELECT q.* INTO v_opp
    FROM public.matchmaking_queue q
    WHERE q.user_id <> v_uid
      AND q.queue_mode = 'ranked'
      AND q.ball_mode = v_ball
      AND q.status = 'waiting'
      AND q.heartbeat_at >= now() - interval '30 seconds'
      AND ABS(
        public.zenn_tier_index((SELECT tier FROM public.zenn_rank_info_for_points(q.rank_points))) - v_tier_idx
      ) <= CASE WHEN EXTRACT(EPOCH FROM (now() - q.created_at)) >= 6 THEN 1 ELSE 0 END
    ORDER BY
      ABS(q.rank_points - v_rp) ASC,
      q.created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;
  ELSE
    SELECT q.* INTO v_opp
    FROM public.matchmaking_queue q
    WHERE q.user_id <> v_uid
      AND q.queue_mode = 'quick'
      AND q.ball_mode = v_ball
      AND q.stake = v_stake
      AND q.status = 'waiting'
      AND q.heartbeat_at >= now() - interval '30 seconds'
    ORDER BY q.created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'waiting',
      'queue_mode', v_mode,
      'rank_points', v_rp,
      'coins', v_coins
    );
  END IF;

  -- Ensure opponent's stake is also escrowed (handles any legacy queue row seamlessly)
  IF v_stake > 0 AND (NOT COALESCE(v_opp.stake_escrowed, false) OR COALESCE(v_opp.escrowed_amount, 0) < v_stake) THEN
    SELECT COALESCE(coins, 0) INTO v_opp_coins
    FROM public.player_wallets
    WHERE user_id = v_opp.user_id
    FOR UPDATE;

    IF v_opp_coins < v_stake THEN
      RETURN jsonb_build_object(
        'ok', true,
        'status', 'waiting',
        'queue_mode', v_mode,
        'rank_points', v_rp,
        'coins', v_coins
      );
    END IF;

    UPDATE public.player_wallets
      SET coins = coins - v_stake,
          updated_at = now()
    WHERE user_id = v_opp.user_id
    RETURNING coins INTO v_opp_coins;

    INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
    VALUES (
      v_opp.user_id,
      -v_stake,
      v_opp_coins,
      'match_stake_escrow',
      'queue_' || v_opp.user_id::text,
      jsonb_build_object('queue_mode', v_mode, 'ball_mode', v_ball, 'stake', v_stake)
    );
  END IF;

  v_match_id := (CASE WHEN v_mode = 'ranked' THEN 'rk_' ELSE 'qm_' END) || replace(gen_random_uuid()::text, '-', '');
  v_pot := v_stake::bigint * 2::bigint;

  INSERT INTO public.game_match_states (
    match_id, room_id, player_a, player_b,
    participants, game_mode, ball_mode, team_format, stake,
    escrowed_stake, pot_amount, escrow_settled, escrow_refunded,
    current_turn, status, seq, balls, rules, last_action, server_verified, updated_at
  ) VALUES (
    v_match_id,
    NULL,
    v_opp.user_id,
    v_uid,
    ARRAY[v_opp.user_id, v_uid],
    CASE WHEN v_mode = 'ranked' THEN 'online_ranked' ELSE 'quick_match' END,
    v_ball,
    '1v1',
    v_stake,
    v_stake::bigint,
    v_pot,
    false,
    false,
    'A',
    'active',
    1,
    COALESCE(p_balls, v_opp.payload_balls, '[]'::jsonb),
    COALESCE(p_rules, v_opp.payload_rules, '{}'::jsonb),
    jsonb_build_object(
      'type', 'init',
      'actorSlot', 'A',
      'seq', 1,
      'timestamp', floor(extract(epoch FROM now()) * 1000)::bigint
    ),
    false,
    now()
  );

  UPDATE public.matchmaking_queue
    SET status = 'matched',
        matched_match_id = v_match_id,
        matched_opponent_id = v_uid,
        stake_escrowed = false,
        escrowed_amount = 0,
        heartbeat_at = now()
  WHERE user_id = v_opp.user_id;

  UPDATE public.matchmaking_queue
    SET status = 'matched',
        matched_match_id = v_match_id,
        matched_opponent_id = v_opp.user_id,
        stake_escrowed = false,
        escrowed_amount = 0,
        heartbeat_at = now()
  WHERE user_id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'matched',
    'match_id', v_match_id,
    'opponent_uid', v_opp.user_id,
    'player_a_uid', v_opp.user_id,
    'player_b_uid', v_uid,
    'coins', v_coins
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.heartbeat_matchmaking_queue(p_queue_mode text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.matchmaking_queue%ROWTYPE;
  v_opp public.matchmaking_queue%ROWTYPE;
  v_tier_idx integer := 0;
  v_wait_sec numeric := 0;
  v_match_id text;
  v_opp_coins bigint := 0;
  v_pot bigint := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Not authenticated');
  END IF;

  PERFORM public.zenn_prune_stale_matchmaking_queue();

  SELECT * INTO v_row
  FROM public.matchmaking_queue
  WHERE user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 'not_in_queue');
  END IF;

  IF v_row.status = 'matched' AND v_row.matched_match_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'matched',
      'match_id', v_row.matched_match_id,
      'opponent_uid', v_row.matched_opponent_id
    );
  END IF;

  UPDATE public.matchmaking_queue
    SET heartbeat_at = now(),
        expires_at = now() + interval '3 minutes'
  WHERE user_id = v_uid;

  v_wait_sec := EXTRACT(EPOCH FROM (now() - v_row.created_at));
  IF v_row.queue_mode = 'ranked' THEN
    SELECT public.zenn_tier_index((SELECT tier FROM public.zenn_rank_info_for_points(v_row.rank_points))) INTO v_tier_idx;
    SELECT q.* INTO v_opp
    FROM public.matchmaking_queue q
    WHERE q.user_id <> v_uid
      AND q.queue_mode = 'ranked'
      AND q.ball_mode = v_row.ball_mode
      AND q.status = 'waiting'
      AND q.heartbeat_at >= now() - interval '30 seconds'
      AND ABS(
        public.zenn_tier_index((SELECT tier FROM public.zenn_rank_info_for_points(q.rank_points))) - v_tier_idx
      ) <= CASE WHEN GREATEST(v_wait_sec, EXTRACT(EPOCH FROM (now() - q.created_at))) >= 6 THEN 1 ELSE 0 END
    ORDER BY
      ABS(q.rank_points - v_row.rank_points) ASC,
      q.created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;
  ELSE
    SELECT q.* INTO v_opp
    FROM public.matchmaking_queue q
    WHERE q.user_id <> v_uid
      AND q.queue_mode = 'quick'
      AND q.ball_mode = v_row.ball_mode
      AND q.stake = v_row.stake
      AND q.status = 'waiting'
      AND q.heartbeat_at >= now() - interval '30 seconds'
    ORDER BY q.created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;
  END IF;

  IF FOUND THEN
    PERFORM set_config('zenn.bypass_guard', '1', true);

    IF v_row.stake > 0 AND (NOT COALESCE(v_opp.stake_escrowed, false) OR COALESCE(v_opp.escrowed_amount, 0) < v_row.stake) THEN
      SELECT COALESCE(coins, 0) INTO v_opp_coins
      FROM public.player_wallets
      WHERE user_id = v_opp.user_id
      FOR UPDATE;

      IF v_opp_coins < v_row.stake THEN
        RETURN jsonb_build_object('ok', true, 'status', v_row.status);
      END IF;

      UPDATE public.player_wallets
        SET coins = coins - v_row.stake,
            updated_at = now()
      WHERE user_id = v_opp.user_id
      RETURNING coins INTO v_opp_coins;

      INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
      VALUES (
        v_opp.user_id,
        -v_row.stake,
        v_opp_coins,
        'match_stake_escrow',
        'queue_' || v_opp.user_id::text,
        jsonb_build_object('queue_mode', v_row.queue_mode, 'ball_mode', v_row.ball_mode, 'stake', v_row.stake)
      );
    END IF;

    v_match_id := (CASE WHEN v_row.queue_mode = 'ranked' THEN 'rk_' ELSE 'qm_' END) || replace(gen_random_uuid()::text, '-', '');
    v_pot := v_row.stake::bigint * 2::bigint;

    INSERT INTO public.game_match_states (
      match_id, room_id, player_a, player_b,
      participants, game_mode, ball_mode, team_format, stake,
      escrowed_stake, pot_amount, escrow_settled, escrow_refunded,
      current_turn, status, seq, balls, rules, last_action, server_verified, updated_at
    ) VALUES (
      v_match_id,
      NULL,
      v_opp.user_id,
      v_uid,
      ARRAY[v_opp.user_id, v_uid],
      CASE WHEN v_row.queue_mode = 'ranked' THEN 'online_ranked' ELSE 'quick_match' END,
      v_row.ball_mode,
      '1v1',
      v_row.stake,
      v_row.stake::bigint,
      v_pot,
      false,
      false,
      'A',
      'active',
      1,
      COALESCE(v_row.payload_balls, v_opp.payload_balls, '[]'::jsonb),
      COALESCE(v_row.payload_rules, v_opp.payload_rules, '{}'::jsonb),
      jsonb_build_object(
        'type', 'init',
        'actorSlot', 'A',
        'seq', 1,
        'timestamp', floor(extract(epoch FROM now()) * 1000)::bigint
      ),
      false,
      now()
    );

    UPDATE public.matchmaking_queue
      SET status = 'matched',
          matched_match_id = v_match_id,
          matched_opponent_id = v_uid,
          stake_escrowed = false,
          escrowed_amount = 0,
          heartbeat_at = now()
    WHERE user_id = v_opp.user_id;

    UPDATE public.matchmaking_queue
      SET status = 'matched',
          matched_match_id = v_match_id,
          matched_opponent_id = v_opp.user_id,
          stake_escrowed = false,
          escrowed_amount = 0,
          heartbeat_at = now()
    WHERE user_id = v_uid;

    RETURN jsonb_build_object(
      'ok', true,
      'status', 'matched',
      'match_id', v_match_id,
      'opponent_uid', v_opp.user_id
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'status', v_row.status);
END;
$$;

CREATE OR REPLACE FUNCTION public.leave_matchmaking_queue()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.matchmaking_queue%ROWTYPE;
  v_refunded bigint := 0;
  v_coins bigint := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'refunded', 0);
  END IF;

  SELECT * INTO v_row
  FROM public.matchmaking_queue
  WHERE user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    SELECT coins INTO v_coins FROM public.player_wallets WHERE user_id = v_uid;
    RETURN jsonb_build_object('ok', true, 'refunded', 0, 'coins', v_coins);
  END IF;

  IF v_row.status = 'waiting' AND v_row.stake_escrowed AND COALESCE(v_row.escrowed_amount, 0) > 0 THEN
    PERFORM set_config('zenn.bypass_guard', '1', true);
    UPDATE public.player_wallets
      SET coins = coins + v_row.escrowed_amount,
          updated_at = now()
    WHERE user_id = v_uid
    RETURNING coins INTO v_coins;

    v_refunded := v_row.escrowed_amount;

    INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
    VALUES (
      v_uid,
      v_refunded,
      COALESCE(v_coins, 0),
      'match_stake_refund',
      v_row.queue_id::text,
      jsonb_build_object('reason', 'left_queue')
    );
  ELSE
    SELECT coins INTO v_coins FROM public.player_wallets WHERE user_id = v_uid;
  END IF;

  DELETE FROM public.matchmaking_queue WHERE user_id = v_uid;
  RETURN jsonb_build_object('ok', true, 'refunded', v_refunded, 'coins', v_coins);
END;
$$;

CREATE OR REPLACE FUNCTION public.start_bot_fallback_match(
  p_queue_mode text,
  p_ball_mode text,
  p_stake integer,
  p_match_id text,
  p_balls jsonb,
  p_rules jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_mode text := CASE WHEN p_queue_mode = 'ranked' THEN 'ranked' ELSE 'quick' END;
  v_ball text := CASE WHEN p_ball_mode = '9_ball' THEN '9_ball' ELSE '8_ball' END;
  v_stake integer := CASE WHEN v_mode = 'ranked' THEN 0 ELSE GREATEST(0, COALESCE(p_stake, 0)) END;
  v_coins bigint := 0;
  v_row public.matchmaking_queue%ROWTYPE;
  v_need_deduct boolean := (v_stake > 0);
  v_pot bigint := v_stake::bigint * 2::bigint;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Not authenticated');
  END IF;

  PERFORM set_config('zenn.bypass_guard', '1', true);

  INSERT INTO public.player_wallets (user_id, coins)
  VALUES (v_uid, 15000)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(coins, 0) INTO v_coins
  FROM public.player_wallets
  WHERE user_id = v_uid
  FOR UPDATE;

  SELECT * INTO v_row
  FROM public.matchmaking_queue
  WHERE user_id = v_uid
  FOR UPDATE;

  IF FOUND AND v_row.status = 'waiting' AND v_row.stake_escrowed AND COALESCE(v_row.escrowed_amount, 0) > 0 THEN
    IF v_row.escrowed_amount = v_stake THEN
      v_need_deduct := false;
    ELSE
      UPDATE public.player_wallets
        SET coins = coins + v_row.escrowed_amount,
            updated_at = now()
      WHERE user_id = v_uid
      RETURNING coins INTO v_coins;

      INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
      VALUES (
        v_uid,
        v_row.escrowed_amount,
        v_coins,
        'match_stake_refund',
        v_row.queue_id::text,
        jsonb_build_object('reason', 'bot_fallback_stake_adjust')
      );
    END IF;
  END IF;

  IF v_need_deduct THEN
    IF v_coins < v_stake THEN
      RETURN jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_COINS', 'error', 'Not enough coins for this table stake', 'coins', v_coins);
    END IF;

    UPDATE public.player_wallets
      SET coins = coins - v_stake,
          updated_at = now()
    WHERE user_id = v_uid
    RETURNING coins INTO v_coins;

    INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
    VALUES (
      v_uid,
      -v_stake,
      v_coins,
      'match_stake_escrow',
      p_match_id,
      jsonb_build_object('game_mode', CASE WHEN v_mode = 'ranked' THEN 'online_ranked' ELSE 'quick_match' END, 'is_bot', true)
    );
  END IF;

  DELETE FROM public.matchmaking_queue WHERE user_id = v_uid;

  INSERT INTO public.game_match_states (
    match_id, room_id, player_a, player_b,
    participants, game_mode, ball_mode, team_format, stake,
    escrowed_stake, pot_amount, escrow_settled, escrow_refunded,
    current_turn, status, seq, balls, rules, server_verified, updated_at
  ) VALUES (
    p_match_id,
    NULL,
    v_uid,
    NULL,
    ARRAY[v_uid],
    CASE WHEN v_mode = 'ranked' THEN 'online_ranked' ELSE 'quick_match' END,
    v_ball,
    '1v1',
    v_stake,
    v_stake::bigint,
    v_pot,
    false,
    false,
    'A',
    'active',
    1,
    COALESCE(p_balls, '[]'::jsonb),
    COALESCE(p_rules, '{}'::jsonb),
    false,
    now()
  )
  ON CONFLICT (match_id) DO NOTHING;

  RETURN jsonb_build_object(
    'ok', true,
    'match_id', p_match_id,
    'coins', v_coins,
    'pot_amount', v_pot
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_escrowed_match(p_match_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_match public.game_match_states%ROWTYPE;
  v_ordered_uids uuid[];
  v_p_uid uuid;
  v_new_bal bigint;
  v_caller_coins bigint := NULL;
  v_shot_total integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT * INTO v_match
  FROM public.game_match_states
  WHERE match_id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MATCH_NOT_FOUND', 'error', 'Match not found');
  END IF;

  IF NOT (v_uid = ANY (v_match.participants)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Not a participant');
  END IF;

  IF v_match.escrow_refunded THEN
    SELECT coins INTO v_caller_coins FROM public.player_wallets WHERE user_id = v_uid;
    RETURN jsonb_build_object('ok', true, 'already_refunded', true, 'refunded', 0, 'coins', v_caller_coins);
  END IF;

  IF v_match.escrow_settled OR v_match.status = 'completed' OR array_length(v_match.settled_uids, 1) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_SETTLED', 'error', 'Match already completed or settled');
  END IF;

  v_shot_total := COALESCE((v_match.rules->>'shotCountA')::integer, 0) + COALESCE((v_match.rules->>'shotCountB')::integer, 0);
  IF v_shot_total > 0 OR COALESCE(v_match.seq, 1) > 2 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MATCH_IN_PLAY', 'error', 'Cannot cancel escrow after shots were played');
  END IF;

  PERFORM set_config('zenn.bypass_guard', '1', true);

  IF COALESCE(v_match.escrowed_stake, 0) > 0 THEN
    SELECT ARRAY(SELECT DISTINCT u FROM unnest(v_match.participants) AS u ORDER BY u ASC)
    INTO v_ordered_uids;

    FOREACH v_p_uid IN ARRAY v_ordered_uids LOOP
      INSERT INTO public.player_wallets (user_id, coins)
      VALUES (v_p_uid, 15000)
      ON CONFLICT (user_id) DO NOTHING;

      UPDATE public.player_wallets
        SET coins = coins + v_match.escrowed_stake,
            updated_at = now()
      WHERE user_id = v_p_uid
      RETURNING coins INTO v_new_bal;

      INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
      VALUES (
        v_p_uid,
        v_match.escrowed_stake,
        v_new_bal,
        'match_stake_refund',
        p_match_id,
        jsonb_build_object('reason', 'match_cancelled_before_play')
      );

      IF v_p_uid = v_uid THEN
        v_caller_coins := v_new_bal;
      END IF;
    END LOOP;
  ELSE
    SELECT coins INTO v_caller_coins FROM public.player_wallets WHERE user_id = v_uid;
  END IF;

  UPDATE public.game_match_states
    SET status = 'cancelled',
        escrow_refunded = true,
        ended_at = COALESCE(ended_at, now()),
        updated_at = now()
  WHERE match_id = p_match_id;

  IF v_match.room_id IS NOT NULL THEN
    UPDATE public.game_rooms
      SET status = 'cancelled',
          stake_escrowed = false,
          updated_at = now()
    WHERE room_id = v_match.room_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'refunded', COALESCE(v_match.escrowed_stake, 0),
    'coins', v_caller_coins
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_private_rematch(
  p_prev_match_id text,
  p_next_match_id text,
  p_balls jsonb,
  p_rules jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_prev public.game_match_states%ROWTYPE;
  v_ordered_uids uuid[];
  v_p_uid uuid;
  v_stake bigint := 0;
  v_pot bigint := 0;
  v_bal bigint := 0;
  v_new_bal bigint := 0;
  v_caller_coins bigint := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT * INTO v_prev
  FROM public.game_match_states
  WHERE match_id = p_prev_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MATCH_NOT_FOUND', 'error', 'Previous match not found');
  END IF;

  IF NOT (v_uid = ANY (v_prev.participants)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Not a participant');
  END IF;

  IF COALESCE(v_prev.rematch_next_match_id, '') <> '' THEN
    SELECT coins INTO v_caller_coins FROM public.player_wallets WHERE user_id = v_uid;
    RETURN jsonb_build_object(
      'ok', true,
      'already_created', true,
      'match_id', v_prev.rematch_next_match_id,
      'coins', v_caller_coins
    );
  END IF;

  v_stake := GREATEST(0, COALESCE(v_prev.stake, 0)::bigint);
  PERFORM set_config('zenn.bypass_guard', '1', true);

  IF v_stake > 0 THEN
    SELECT ARRAY(SELECT DISTINCT u FROM unnest(v_prev.participants) AS u ORDER BY u ASC)
    INTO v_ordered_uids;

    FOREACH v_p_uid IN ARRAY v_ordered_uids LOOP
      INSERT INTO public.player_wallets (user_id, coins)
      VALUES (v_p_uid, 15000)
      ON CONFLICT (user_id) DO NOTHING;

      SELECT COALESCE(coins, 0) INTO v_bal
      FROM public.player_wallets
      WHERE user_id = v_p_uid
      FOR UPDATE;

      IF v_bal < v_stake THEN
        RETURN jsonb_build_object(
          'ok', false,
          'code', 'INSUFFICIENT_COINS',
          'error', 'One or more players do not have enough coins for a rematch stake.'
        );
      END IF;
    END LOOP;

    FOREACH v_p_uid IN ARRAY v_ordered_uids LOOP
      UPDATE public.player_wallets
        SET coins = coins - v_stake,
            updated_at = now()
      WHERE user_id = v_p_uid
      RETURNING coins INTO v_new_bal;

      INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
      VALUES (
        v_p_uid,
        -v_stake,
        v_new_bal,
        'match_stake_escrow',
        p_next_match_id,
        jsonb_build_object('game_mode', v_prev.game_mode, 'rematch_from', p_prev_match_id)
      );

      IF v_p_uid = v_uid THEN
        v_caller_coins := v_new_bal;
      END IF;
    END LOOP;

    v_pot := v_stake * array_length(v_prev.participants, 1);
  ELSE
    SELECT coins INTO v_caller_coins FROM public.player_wallets WHERE user_id = v_uid;
  END IF;

  INSERT INTO public.game_match_states (
    match_id, room_id, player_a, player_b, player_a2, player_b2,
    participants, game_mode, ball_mode, team_format, stake,
    escrowed_stake, pot_amount, escrow_settled, escrow_refunded,
    current_turn, status, seq, balls, rules, last_action, server_verified, updated_at
  ) VALUES (
    p_next_match_id,
    v_prev.room_id,
    v_prev.player_a,
    v_prev.player_b,
    v_prev.player_a2,
    v_prev.player_b2,
    v_prev.participants,
    v_prev.game_mode,
    v_prev.ball_mode,
    v_prev.team_format,
    v_stake::integer,
    v_stake,
    v_pot,
    false,
    false,
    'A',
    'active',
    1,
    COALESCE(p_balls, '[]'::jsonb),
    COALESCE(p_rules, '{}'::jsonb),
    jsonb_build_object(
      'type', 'init',
      'actorSlot', 'A',
      'seq', 1,
      'timestamp', floor(extract(epoch FROM now()) * 1000)::bigint
    ),
    false,
    now()
  );

  UPDATE public.game_match_states
    SET rematch_status = 'accepted',
        rematch_next_match_id = p_next_match_id,
        updated_at = now()
  WHERE match_id = p_prev_match_id;

  IF v_prev.room_id IS NOT NULL THEN
    UPDATE public.game_rooms
      SET status = 'playing',
          match_id = p_next_match_id,
          updated_at = now()
    WHERE room_id = v_prev.room_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'match_id', p_next_match_id,
    'pot_amount', v_pot,
    'coins', v_caller_coins
  );
END;
$$;

-- ============================================================================
-- 7. Quick-AI Match Start (Upfront Stake Escrow) & Hardened Settlement
-- ============================================================================
CREATE OR REPLACE FUNCTION public.start_quick_ai_match(
  p_match_id text,
  p_stake integer DEFAULT 0,
  p_ball_mode text DEFAULT '8_ball'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_stake bigint := GREATEST(0, LEAST(100000, COALESCE(p_stake, 0)));
  v_ball text := CASE WHEN p_ball_mode = '9_ball' THEN '9_ball' ELSE '8_ball' END;
  v_coins bigint := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  IF COALESCE(btrim(p_match_id), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_MATCH_ID', 'error', 'Match session id required');
  END IF;

  PERFORM set_config('zenn.bypass_guard', '1', true);

  INSERT INTO public.player_wallets (user_id, coins)
  VALUES (v_uid, 15000)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(coins, 0) INTO v_coins
  FROM public.player_wallets
  WHERE user_id = v_uid
  FOR UPDATE;

  IF EXISTS (SELECT 1 FROM public.quick_ai_sessions WHERE match_id = p_match_id AND user_id = v_uid) THEN
    RETURN jsonb_build_object('ok', true, 'already_started', true, 'match_id', p_match_id, 'coins', v_coins);
  END IF;

  IF v_stake > 0 THEN
    IF v_coins < v_stake THEN
      RETURN jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_COINS', 'error', 'Not enough coins for this table stake.', 'coins', v_coins);
    END IF;

    UPDATE public.player_wallets
      SET coins = coins - v_stake,
          updated_at = now()
    WHERE user_id = v_uid
    RETURNING coins INTO v_coins;

    INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
    VALUES (
      v_uid,
      -v_stake,
      v_coins,
      'match_stake_escrow',
      p_match_id,
      jsonb_build_object('game_mode', 'quick_match', 'is_bot', true)
    );
  END IF;

  INSERT INTO public.quick_ai_sessions (match_id, user_id, ball_mode, stake, status, created_at)
  VALUES (p_match_id, v_uid, v_ball, v_stake, 'active', now());

  RETURN jsonb_build_object(
    'ok', true,
    'match_id', p_match_id,
    'stake', v_stake,
    'coins', v_coins
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_quick_ai_match(
  p_match_id text,
  p_won boolean,
  p_stake integer DEFAULT 0,
  p_shots integer DEFAULT 1,
  p_ball_mode text DEFAULT '8_ball',
  p_session_id text DEFAULT NULL,
  p_duration integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sess public.quick_ai_sessions%ROWTYPE;
  v_has_session boolean := false;
  v_session_ref text := COALESCE(NULLIF(btrim(p_session_id), ''), p_match_id);
  v_old_coins bigint := 0;
  v_clean_stake bigint := GREATEST(0, LEAST(100000, COALESCE(p_stake, 0)));
  v_clean_shots integer := GREATEST(0, LEAST(200, COALESCE(p_shots, 0)));
  v_base_coins bigint := 0;
  v_bet_pot_won bigint := 0;
  v_coin_delta bigint := 0;
  v_new_coins bigint := 0;
  v_inserted_count integer := 0;
  v_ball_mode text := CASE WHEN p_ball_mode = '9_ball' THEN '9_ball' ELSE '8_ball' END;
  v_elapsed_sec double precision := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  INSERT INTO public.player_wallets (user_id, coins)
  VALUES (v_uid, 15000)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(coins, 0) INTO v_old_coins
  FROM public.player_wallets
  WHERE user_id = v_uid
  FOR UPDATE;

  SELECT * INTO v_sess
  FROM public.quick_ai_sessions
  WHERE match_id = v_session_ref
  FOR UPDATE;

  IF FOUND THEN
    IF v_sess.user_id <> v_uid THEN
      RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Session belongs to another player');
    END IF;
    IF v_sess.status = 'settled' THEN
      RETURN jsonb_build_object(
        'ok', true,
        'already_settled', true,
        'coins', v_old_coins,
        'coins_delta', 0,
        'base_coins_delta', 0,
        'bet_pot_won', 0
      );
    END IF;
    v_has_session := true;
    v_clean_stake := v_sess.stake;
    v_ball_mode := v_sess.ball_mode;
    v_elapsed_sec := EXTRACT(EPOCH FROM (now() - v_sess.created_at));
    IF v_elapsed_sec < 12.0 AND COALESCE(p_won, false) = true THEN
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'MATCH_TOO_SHORT',
        'error', 'Match completed too quickly to verify reward eligibility.'
      );
    END IF;
  END IF;

  PERFORM set_config('zenn.bypass_guard', '1', true);

  -- Only record completed match_results when real shots were taken (preserves XP/Guild integrity trigger)
  IF v_clean_shots >= 1 THEN
    INSERT INTO public.match_results (
      match_id, app_match_id, room_id, player_id, opponent_type, opponent_user_id,
      ball_mode, game_mode, won, rank_points_change, finished_at
    ) VALUES (
      gen_random_uuid(),
      p_match_id,
      NULL,
      v_uid,
      'bot',
      NULL,
      v_ball_mode,
      'quick_match',
      COALESCE(p_won, false),
      0,
      now()
    )
    ON CONFLICT (app_match_id, player_id) WHERE app_match_id IS NOT NULL DO NOTHING;

    GET DIAGNOSTICS v_inserted_count = ROW_COUNT;
    IF v_inserted_count = 0 THEN
      RETURN jsonb_build_object(
        'ok', true,
        'already_settled', true,
        'coins', v_old_coins,
        'coins_delta', 0,
        'base_coins_delta', 0,
        'bet_pot_won', 0
      );
    END IF;
  END IF;

  -- Normal completed match base reward: 200-1,000 coins (0 on 0-shot abort)
  IF v_clean_shots <= 0 OR (v_has_session AND v_elapsed_sec < 12.0) THEN
    v_base_coins := 0;
  ELSIF COALESCE(p_won, false) THEN
    v_base_coins := 650 + LEAST(200, v_clean_shots * 15);
  ELSE
    v_base_coins := 200 + LEAST(120, v_clean_shots * 10);
  END IF;

  IF v_has_session THEN
    IF COALESCE(p_won, false) AND v_clean_stake > 0 AND v_elapsed_sec >= 12.0 THEN
      v_bet_pot_won := v_clean_stake * 2;
    ELSE
      v_bet_pot_won := 0;
    END IF;
    v_coin_delta := v_base_coins + v_bet_pot_won;

    UPDATE public.quick_ai_sessions
      SET status = 'settled',
          settled_at = now()
    WHERE match_id = v_session_ref;
  ELSE
    -- Legacy client fallback without upfront session escrow
    IF v_clean_stake > 0 THEN
      v_bet_pot_won := CASE WHEN COALESCE(p_won, false) THEN v_clean_stake * 2 ELSE 0 END;
      v_coin_delta := CASE WHEN COALESCE(p_won, false) THEN v_clean_stake + v_base_coins ELSE v_base_coins - LEAST(v_old_coins, v_clean_stake) END;
    ELSE
      v_coin_delta := v_base_coins;
    END IF;
  END IF;

  v_new_coins := GREATEST(0, v_old_coins + v_coin_delta);

  UPDATE public.player_wallets
    SET coins = v_new_coins,
        updated_at = now()
  WHERE user_id = v_uid;

  IF v_base_coins > 0 THEN
    INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
    VALUES (
      v_uid,
      v_base_coins,
      GREATEST(0, v_old_coins + v_base_coins),
      'match_base_reward',
      p_match_id,
      jsonb_build_object('game_mode', 'quick_match', 'won', COALESCE(p_won, false), 'shots', v_clean_shots)
    );
  END IF;

  IF v_bet_pot_won > 0 AND v_has_session THEN
    INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
    VALUES (
      v_uid,
      v_bet_pot_won,
      v_new_coins,
      'match_bet_pot',
      p_match_id,
      jsonb_build_object('game_mode', 'quick_match', 'stake', v_clean_stake)
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'already_settled', false,
    'coins', v_new_coins,
    'coins_delta', v_coin_delta,
    'base_coins_delta', v_base_coins,
    'bet_pot_won', v_bet_pot_won
  );
END;
$$;

-- ============================================================================
-- 8. Hardened Authoritative Online Match Settlement RPC
--    - Preserves ranked-referee v2 server_verified gate & RP calibration
--    - Calibrated Base Coins:
--        Ranked completed (>= 1 shot): 1,000 - 2,900+ coins (loss >= 1,000)
--        Normal completed (>= 1 shot): 200 - 1,000 coins
--        0-shot / aborted: 0 base coins
--    - Atomic Betting Escrow Payout:
--        Escrowed upfront -> Winner receives Pot Share (2x stake) ON TOP of base coins
-- ============================================================================
CREATE OR REPLACE FUNCTION public.settle_online_match_result(
  p_match_id text,
  p_winner_slot text,
  p_win_reason text,
  p_shots integer DEFAULT 1,
  p_duration integer DEFAULT 1,
  p_is_bot boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_match public.game_match_states%ROWTYPE;
  v_is_bot_actual boolean := false;
  v_won boolean := false;
  v_opp_uid uuid := NULL;
  v_old_rp integer := 0;
  v_opp_rp integer := 0;
  v_old_tier text := 'Silver';
  v_opp_tier text := 'Silver';
  v_tier_diff integer := 0;
  v_rp_diff_step integer := 0;
  v_rp_delta integer := 0;
  v_new_rp integer := 0;
  v_new_rank record;
  v_old_coins bigint := 0;
  v_base_coins bigint := 0;
  v_bet_pot_won bigint := 0;
  v_coin_delta bigint := 0;
  v_new_coins bigint := 0;
  v_winner_uid uuid := NULL;
  v_base_win integer := 34;
  v_base_loss integer := 10;
  v_recent_same integer := 0;
  v_anti_farm_dampened boolean := false;
  v_tier_coin_bonus bigint := 0;
  v_clean_shots integer := GREATEST(0, LEAST(200, COALESCE(p_shots, 0)));
  v_shot_bonus bigint := 0;
  v_result_uuid uuid;
  v_opp_type text;
  v_has_escrow boolean := false;
  v_winner_count integer := 1;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Not authenticated');
  END IF;

  IF p_winner_slot NOT IN ('A', 'B') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Invalid winner slot');
  END IF;

  SELECT * INTO v_match
  FROM public.game_match_states
  WHERE match_id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Match state not found');
  END IF;

  IF NOT (v_uid = ANY (v_match.participants)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Not a participant of this match');
  END IF;

  IF v_match.status = 'cancelled' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Match was cancelled');
  END IF;

  -- Lock profile & wallet rows cleanly before computing balances
  SELECT COALESCE(rank_points, 0) INTO v_old_rp
  FROM public.profiles
  WHERE user_id = v_uid
  FOR UPDATE;

  INSERT INTO public.player_wallets (user_id, coins)
  VALUES (v_uid, 15000)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(coins, 0) INTO v_old_coins
  FROM public.player_wallets
  WHERE user_id = v_uid
  FOR UPDATE;

  IF v_uid = ANY (v_match.settled_uids) THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_settled', true,
      'server_verified', COALESCE(v_match.server_verified, false),
      'rp_before', v_old_rp,
      'rp_after', v_old_rp,
      'rank_points', v_old_rp,
      'coins', v_old_coins,
      'coins_delta', 0,
      'base_coins_delta', 0,
      'bet_pot_won', 0,
      'rank_points_delta', 0
    );
  END IF;

  IF p_winner_slot = 'A' THEN v_winner_uid := v_match.player_a;
  ELSIF p_winner_slot = 'B' THEN v_winner_uid := v_match.player_b;
  END IF;

  -- Derive bot vs human strictly from DB state (never trust client flag for human matches)
  v_is_bot_actual := (v_match.player_b IS NULL);

  IF NOT v_is_bot_actual THEN
    IF v_match.status <> 'completed' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Match has not completed yet');
    END IF;
    IF v_match.winner_id IS NOT NULL AND v_winner_uid IS DISTINCT FROM v_match.winner_id THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Winner mismatch against recorded match outcome');
    END IF;
  END IF;

  -- Ranked RP settlement requires server-verified physics (ranked-referee v2)
  IF v_match.game_mode = 'online_ranked' AND COALESCE(v_match.server_verified, false) = false THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'RANKED_SETTLEMENT_UNAVAILABLE',
      'server_verified', false,
      'error', 'Ranked RP settlement requires server-verified ranked-referee v2 outcome.',
      'rp_before', v_old_rp,
      'rp_after', v_old_rp,
      'rank_points', v_old_rp,
      'rank_points_delta', 0,
      'coins', v_old_coins,
      'coins_delta', 0,
      'base_coins_delta', 0,
      'bet_pot_won', 0
    );
  END IF;

  IF v_uid = v_match.player_a OR v_uid = v_match.player_a2 THEN
    v_won := (p_winner_slot = 'A');
    v_opp_uid := v_match.player_b;
  ELSE
    v_won := (p_winner_slot = 'B');
    v_opp_uid := v_match.player_a;
  END IF;

  SELECT tier INTO v_old_tier FROM public.zenn_rank_info_for_points(v_old_rp);

  IF v_match.game_mode = 'online_ranked' THEN
    IF v_is_bot_actual THEN
      IF v_won THEN
        v_rp_delta := CASE v_old_tier
          WHEN 'Silver' THEN 18
          WHEN 'Gold' THEN 14
          WHEN 'Platinum' THEN 10
          WHEN 'Diamond' THEN 7
          WHEN 'Master' THEN 4
          ELSE 2
        END;
      ELSE
        v_rp_delta := -CASE v_old_tier
          WHEN 'Silver' THEN 10
          WHEN 'Gold' THEN 14
          WHEN 'Platinum' THEN 18
          WHEN 'Diamond' THEN 22
          WHEN 'Master' THEN 26
          ELSE 29
        END;
      END IF;
    ELSE
      SELECT COALESCE(rank_points, 0) INTO v_opp_rp FROM public.profiles WHERE user_id = v_opp_uid;
      SELECT tier INTO v_opp_tier FROM public.zenn_rank_info_for_points(v_opp_rp);
      v_tier_diff := public.zenn_tier_index(v_opp_tier) - public.zenn_tier_index(v_old_tier);
      v_rp_diff_step := ROUND((v_opp_rp - v_old_rp)::numeric / 400.0)::integer;

      IF v_won THEN
        v_base_win := CASE v_old_tier
          WHEN 'Silver' THEN 34
          WHEN 'Gold' THEN 30
          WHEN 'Platinum' THEN 26
          WHEN 'Diamond' THEN 23
          WHEN 'Master' THEN 20
          ELSE 18
        END;
        v_rp_delta := LEAST(42, GREATEST(12, v_base_win + LEAST(12, GREATEST(-6, v_tier_diff * 4 + v_rp_diff_step * 2))));

        IF v_opp_uid IS NOT NULL THEN
          SELECT COUNT(*)::integer INTO v_recent_same
          FROM public.match_results
          WHERE player_id = v_uid
            AND opponent_user_id = v_opp_uid
            AND game_mode = 'online_ranked'
            AND finished_at >= now() - interval '30 minutes';

          IF v_recent_same >= 5 THEN
            v_rp_delta := 0;
            v_anti_farm_dampened := true;
          ELSIF v_recent_same >= 4 THEN
            v_rp_delta := GREATEST(1, ROUND(v_rp_delta * 0.25)::integer);
            v_anti_farm_dampened := true;
          ELSIF v_recent_same >= 3 THEN
            v_rp_delta := GREATEST(2, ROUND(v_rp_delta * 0.45)::integer);
            v_anti_farm_dampened := true;
          ELSIF v_recent_same >= 2 THEN
            v_rp_delta := GREATEST(4, ROUND(v_rp_delta * 0.65)::integer);
            v_anti_farm_dampened := true;
          END IF;
        END IF;
      ELSE
        v_base_loss := CASE v_old_tier
          WHEN 'Silver' THEN 10
          WHEN 'Gold' THEN 14
          WHEN 'Platinum' THEN 18
          WHEN 'Diamond' THEN 22
          WHEN 'Master' THEN 26
          ELSE 28
        END;
        v_rp_delta := -LEAST(35, GREATEST(6, v_base_loss + LEAST(6, GREATEST(-7, -(v_tier_diff * 2 + v_rp_diff_step)))));
      END IF;
    END IF;
  END IF;

  v_new_rp := GREATEST(0, v_old_rp + v_rp_delta);
  v_rp_delta := v_new_rp - v_old_rp;
  SELECT * INTO v_new_rank FROM public.zenn_rank_info_for_points(v_new_rp);

  -- Compute Base Match Coin Rewards (0 on 0-shot abort)
  IF v_clean_shots <= 0 THEN
    v_base_coins := 0;
  ELSIF v_match.game_mode = 'online_ranked' THEN
    v_tier_coin_bonus := public.zenn_tier_index(v_old_tier)::bigint * 150::bigint;
    IF v_won THEN
      v_shot_bonus := LEAST(500, v_clean_shots::bigint * 30);
      v_base_coins := (CASE WHEN v_is_bot_actual THEN 1350 ELSE 1650 END) + v_tier_coin_bonus + v_shot_bonus;
    ELSE
      v_shot_bonus := LEAST(250, v_clean_shots::bigint * 18);
      v_base_coins := 1000 + ROUND(v_tier_coin_bonus * (CASE WHEN v_is_bot_actual THEN 0.4 ELSE 0.6 END))::bigint + v_shot_bonus;
    END IF;
  ELSIF v_match.game_mode = 'quick_match' THEN
    IF v_won THEN
      v_base_coins := (CASE WHEN v_is_bot_actual THEN 650 ELSE 760 END) + LEAST(240, v_clean_shots::bigint * 18);
    ELSE
      v_base_coins := (CASE WHEN v_is_bot_actual THEN 200 ELSE 230 END) + LEAST(150, v_clean_shots::bigint * 12);
    END IF;
  ELSE
    -- private_room
    IF v_won THEN
      v_base_coins := 800 + LEAST(200, v_clean_shots::bigint * 15);
    ELSE
      v_base_coins := 240 + LEAST(160, v_clean_shots::bigint * 12);
    END IF;
  END IF;

  -- Compute Betting Escrow Payout (winner receives pot share ON TOP of base match coins)
  v_has_escrow := (COALESCE(v_match.escrowed_stake, 0) > 0 AND COALESCE(v_match.pot_amount, 0) > 0);
  v_winner_count := CASE WHEN COALESCE(v_match.team_format, '1v1') = '2v2' THEN 2 ELSE 1 END;

  IF v_has_escrow THEN
    IF v_won AND NOT COALESCE(v_match.escrow_refunded, false) THEN
      v_bet_pot_won := GREATEST(
        v_match.escrowed_stake * 2,
        FLOOR(v_match.pot_amount::numeric / v_winner_count)::bigint
      );
    ELSE
      v_bet_pot_won := 0;
    END IF;
    v_coin_delta := v_base_coins + v_bet_pot_won;
  ELSIF COALESCE(v_match.stake, 0) > 0 THEN
    -- Backward compatibility for legacy un-escrowed rows
    IF v_won THEN
      v_bet_pot_won := v_match.stake::bigint * 2::bigint;
      v_coin_delta := v_match.stake::bigint + v_base_coins;
    ELSE
      v_bet_pot_won := 0;
      v_coin_delta := v_base_coins - LEAST(v_old_coins, v_match.stake::bigint);
    END IF;
  ELSE
    v_bet_pot_won := 0;
    v_coin_delta := v_base_coins;
  END IF;

  v_new_coins := GREATEST(0, v_old_coins + v_coin_delta);

  PERFORM set_config('zenn.bypass_guard', '1', true);

  IF v_match.game_mode = 'online_ranked' THEN
    UPDATE public.profiles
      SET rank_points = v_new_rp,
          rank_tier = v_new_rank.tier,
          rank_division = v_new_rank.division,
          highest_rank_points = GREATEST(COALESCE(highest_rank_points, 0), v_new_rp)
    WHERE user_id = v_uid;
  END IF;

  UPDATE public.player_wallets
    SET coins = v_new_coins,
        updated_at = now()
  WHERE user_id = v_uid;

  IF v_base_coins > 0 THEN
    INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
    VALUES (
      v_uid,
      v_base_coins,
      GREATEST(0, v_old_coins + v_base_coins),
      'match_base_reward',
      p_match_id,
      jsonb_build_object('game_mode', v_match.game_mode, 'won', v_won, 'shots', v_clean_shots)
    );
  END IF;

  IF v_bet_pot_won > 0 AND v_has_escrow THEN
    INSERT INTO public.wallet_transactions (user_id, amount, balance_after, tx_type, reference_id, metadata)
    VALUES (
      v_uid,
      v_bet_pot_won,
      v_new_coins,
      'match_bet_pot',
      p_match_id,
      jsonb_build_object('game_mode', v_match.game_mode, 'stake', v_match.escrowed_stake, 'team_format', v_match.team_format)
    );
  END IF;

  UPDATE public.game_match_states
    SET status = 'completed',
        winner_id = COALESCE(winner_id, v_winner_uid),
        win_reason = COALESCE(win_reason, p_win_reason),
        ended_at = COALESCE(ended_at, now()),
        escrow_settled = CASE WHEN v_won AND v_has_escrow THEN true ELSE escrow_settled END,
        settled_uids = array_append(settled_uids, v_uid),
        updated_at = now()
  WHERE match_id = p_match_id;

  IF v_match.room_id IS NOT NULL THEN
    UPDATE public.game_rooms
      SET status = 'finished',
          updated_at = now()
    WHERE room_id = v_match.room_id AND status = 'playing';
  END IF;

  IF v_clean_shots >= 1 OR NOT v_is_bot_actual THEN
    v_result_uuid := gen_random_uuid();
    v_opp_type := CASE WHEN v_is_bot_actual THEN 'bot' ELSE 'human' END;

    BEGIN
      INSERT INTO public.match_results (
        match_id, app_match_id, room_id, player_id, opponent_type, opponent_user_id,
        ball_mode, game_mode, won, rank_points_change, finished_at
      ) VALUES (
        v_result_uuid,
        p_match_id,
        v_match.room_id,
        v_uid,
        v_opp_type,
        v_opp_uid,
        v_match.ball_mode,
        v_match.game_mode,
        v_won,
        v_rp_delta,
        now()
      )
      ON CONFLICT (app_match_id, player_id) WHERE app_match_id IS NOT NULL DO NOTHING;
    EXCEPTION WHEN check_violation THEN
      INSERT INTO public.match_results (
        match_id, app_match_id, room_id, player_id, opponent_type, opponent_user_id,
        ball_mode, game_mode, won, rank_points_change, finished_at
      ) VALUES (
        v_result_uuid,
        p_match_id,
        v_match.room_id,
        v_uid,
        CASE WHEN v_opp_type = 'bot' THEN 'bot' ELSE 'player' END,
        v_opp_uid,
        v_match.ball_mode,
        v_match.game_mode,
        v_won,
        v_rp_delta,
        now()
      )
      ON CONFLICT (app_match_id, player_id) WHERE app_match_id IS NOT NULL DO NOTHING;
    END;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'already_settled', false,
    'server_verified', COALESCE(v_match.server_verified, false),
    'won', v_won,
    'rp_before', v_old_rp,
    'rp_after', v_new_rp,
    'anti_farm_dampened', v_anti_farm_dampened,
    'rank_points', v_new_rp,
    'rank_tier', v_new_rank.tier,
    'rank_division', v_new_rank.division,
    'rank_points_delta', v_rp_delta,
    'coins', v_new_coins,
    'coins_delta', v_coin_delta,
    'base_coins_delta', v_base_coins,
    'bet_pot_won', v_bet_pot_won
  );
END;
$$;

-- ============================================================================
-- 9. Grants
-- ============================================================================
GRANT EXECUTE ON FUNCTION public.claim_daily_reward() TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_game_room(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_private_room_match(uuid, text, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_matchmaking_queue(text, text, integer, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.heartbeat_matchmaking_queue(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_matchmaking_queue() TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_bot_fallback_match(text, text, integer, text, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_escrowed_match(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_private_rematch(text, text, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_quick_ai_match(text, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_quick_ai_match(text, boolean, integer, integer, text, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.settle_online_match_result(text, text, text, integer, integer, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.zenn_prune_stale_matchmaking_queue() FROM PUBLIC, anon, authenticated;
