-- ZENN BILLIARD — Additive Non-Destructive Multiplayer, Matchmaking & Security Migration
-- Safe to run on top of existing Supabase schema (profiles.user_id, player_wallets,
-- game_rooms, game_room_players, friend_requests, match_results).
-- Does NOT drop, reset, or recreate existing tables or data.

-- 1. Safely extend existing game_rooms & match_results tables (additive, never alter UUID match_results.match_id)
ALTER TABLE IF EXISTS public.game_rooms
  ADD COLUMN IF NOT EXISTS match_id text;

ALTER TABLE IF EXISTS public.game_rooms
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE IF EXISTS public.match_results
  ADD COLUMN IF NOT EXISTS app_match_id text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_match_results_app_match_player
  ON public.match_results (app_match_id, player_id)
  WHERE app_match_id IS NOT NULL;

-- 1b. Additive Profile Background Collection, Highest RP & Tier Reward Claim Tracking
ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS active_background text NOT NULL DEFAULT 'bg_starter',
  ADD COLUMN IF NOT EXISTS owned_backgrounds text[] NOT NULL DEFAULT ARRAY['bg_starter']::text[],
  ADD COLUMN IF NOT EXISTS highest_rank_points integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS claimed_tier_rewards text[] NOT NULL DEFAULT '{}'::text[];

CREATE TABLE IF NOT EXISTS public.profile_background_claims (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  background_id text NOT NULL,
  source_tier text,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, background_id)
);

-- 2. Authoritative Synchronized Match State Table (Private Room, Quick Match & Ranked)
CREATE TABLE IF NOT EXISTS public.game_match_states (
  match_id text PRIMARY KEY,
  room_id uuid REFERENCES public.game_rooms(room_id) ON DELETE SET NULL,
  player_a uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  player_b uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  player_a2 uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  player_b2 uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  participants uuid[] NOT NULL DEFAULT '{}'::uuid[],
  game_mode text NOT NULL DEFAULT 'private_room'
    CHECK (game_mode IN ('private_room', 'quick_match', 'online_ranked')),
  ball_mode text NOT NULL DEFAULT '8_ball'
    CHECK (ball_mode IN ('8_ball', '9_ball')),
  team_format text NOT NULL DEFAULT '1v1'
    CHECK (team_format IN ('1v1', '2v2')),
  stake integer NOT NULL DEFAULT 0 CHECK (stake >= 0),
  current_turn text NOT NULL DEFAULT 'A' CHECK (current_turn IN ('A', 'B')),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed', 'cancelled')),
  winner_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  win_reason text,
  seq integer NOT NULL DEFAULT 0,
  balls jsonb NOT NULL DEFAULT '[]'::jsonb,
  rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_action jsonb,
  aim_state jsonb,
  rematch_status text CHECK (rematch_status IN ('requested', 'accepted', 'declined', 'expired')),
  rematch_requester_uid uuid,
  rematch_expires_at bigint,
  rematch_next_match_id text,
  settled_uids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  server_verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE IF EXISTS public.game_match_states
  ADD COLUMN IF NOT EXISTS server_verified boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_game_match_states_room
  ON public.game_match_states (room_id);

CREATE INDEX IF NOT EXISTS idx_game_match_states_participants
  ON public.game_match_states USING gin (participants);

-- 3. Cross-Device Matchmaking Queue Table (Quick Match & Ranked)
CREATE TABLE IF NOT EXISTS public.matchmaking_queue (
  queue_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  queue_mode text NOT NULL CHECK (queue_mode IN ('quick', 'ranked')),
  ball_mode text NOT NULL DEFAULT '8_ball' CHECK (ball_mode IN ('8_ball', '9_ball')),
  stake integer NOT NULL DEFAULT 0 CHECK (stake >= 0),
  rank_points integer NOT NULL DEFAULT 0 CHECK (rank_points >= 0),
  status text NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'matched', 'cancelled', 'bot_fallback')),
  matched_match_id text,
  matched_opponent_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  payload_balls jsonb NOT NULL DEFAULT '[]'::jsonb,
  payload_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  heartbeat_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '3 minutes'),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE IF EXISTS public.matchmaking_queue
  ADD COLUMN IF NOT EXISTS payload_balls jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE IF EXISTS public.matchmaking_queue
  ADD COLUMN IF NOT EXISTS payload_rules jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_matchmaking_queue_lookup
  ON public.matchmaking_queue (queue_mode, ball_mode, stake, status, heartbeat_at);

-- 4. Helper: Rank Tier & Division Calculation (Silver I -> Grandmaster MAX)
CREATE OR REPLACE FUNCTION public.zenn_rank_info_for_points(p_points integer)
RETURNS TABLE(tier text, division text, sanitized_points integer)
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  pts integer := GREATEST(0, LEAST(999999, COALESCE(p_points, 0)));
BEGIN
  IF pts >= 6200 THEN RETURN QUERY SELECT 'Grandmaster'::text, 'MAX'::text, pts; RETURN;
  ELSIF pts >= 5850 THEN RETURN QUERY SELECT 'Master'::text, 'X'::text, pts; RETURN;
  ELSIF pts >= 5550 THEN RETURN QUERY SELECT 'Master'::text, 'IX'::text, pts; RETURN;
  ELSIF pts >= 5250 THEN RETURN QUERY SELECT 'Master'::text, 'VIII'::text, pts; RETURN;
  ELSIF pts >= 4950 THEN RETURN QUERY SELECT 'Master'::text, 'VII'::text, pts; RETURN;
  ELSIF pts >= 4650 THEN RETURN QUERY SELECT 'Master'::text, 'VI'::text, pts; RETURN;
  ELSIF pts >= 4350 THEN RETURN QUERY SELECT 'Master'::text, 'V'::text, pts; RETURN;
  ELSIF pts >= 4050 THEN RETURN QUERY SELECT 'Master'::text, 'IV'::text, pts; RETURN;
  ELSIF pts >= 3750 THEN RETURN QUERY SELECT 'Master'::text, 'III'::text, pts; RETURN;
  ELSIF pts >= 3450 THEN RETURN QUERY SELECT 'Master'::text, 'II'::text, pts; RETURN;
  ELSIF pts >= 3150 THEN RETURN QUERY SELECT 'Master'::text, 'I'::text, pts; RETURN;
  ELSIF pts >= 2900 THEN RETURN QUERY SELECT 'Diamond'::text, 'V'::text, pts; RETURN;
  ELSIF pts >= 2650 THEN RETURN QUERY SELECT 'Diamond'::text, 'IV'::text, pts; RETURN;
  ELSIF pts >= 2400 THEN RETURN QUERY SELECT 'Diamond'::text, 'III'::text, pts; RETURN;
  ELSIF pts >= 2150 THEN RETURN QUERY SELECT 'Diamond'::text, 'II'::text, pts; RETURN;
  ELSIF pts >= 1900 THEN RETURN QUERY SELECT 'Diamond'::text, 'I'::text, pts; RETURN;
  ELSIF pts >= 1700 THEN RETURN QUERY SELECT 'Platinum'::text, 'V'::text, pts; RETURN;
  ELSIF pts >= 1500 THEN RETURN QUERY SELECT 'Platinum'::text, 'IV'::text, pts; RETURN;
  ELSIF pts >= 1300 THEN RETURN QUERY SELECT 'Platinum'::text, 'III'::text, pts; RETURN;
  ELSIF pts >= 1100 THEN RETURN QUERY SELECT 'Platinum'::text, 'II'::text, pts; RETURN;
  ELSIF pts >= 900 THEN RETURN QUERY SELECT 'Platinum'::text, 'I'::text, pts; RETURN;
  ELSIF pts >= 750 THEN RETURN QUERY SELECT 'Gold'::text, 'IV'::text, pts; RETURN;
  ELSIF pts >= 600 THEN RETURN QUERY SELECT 'Gold'::text, 'III'::text, pts; RETURN;
  ELSIF pts >= 450 THEN RETURN QUERY SELECT 'Gold'::text, 'II'::text, pts; RETURN;
  ELSIF pts >= 300 THEN RETURN QUERY SELECT 'Gold'::text, 'I'::text, pts; RETURN;
  ELSIF pts >= 200 THEN RETURN QUERY SELECT 'Silver'::text, 'III'::text, pts; RETURN;
  ELSIF pts >= 100 THEN RETURN QUERY SELECT 'Silver'::text, 'II'::text, pts; RETURN;
  ELSE RETURN QUERY SELECT 'Silver'::text, 'I'::text, pts; RETURN;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.zenn_tier_index(p_tier text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_tier
    WHEN 'Silver' THEN 0
    WHEN 'Gold' THEN 1
    WHEN 'Platinum' THEN 2
    WHEN 'Diamond' THEN 3
    WHEN 'Master' THEN 4
    WHEN 'Grandmaster' THEN 5
    ELSE 0
  END;
$$;

-- 5. Anti-Tamper Triggers on Sensitive Columns (Profiles, Wallets, Match States)
CREATE OR REPLACE FUNCTION public.zenn_guard_profile_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('zenn.bypass_guard', true) = '1' THEN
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
    RETURN NEW;
  END IF;

  -- Direct client updates can change display_name or avatar_url only, never rank/reward/background fields
  NEW.user_id := OLD.user_id;
  NEW.player_id := OLD.player_id;
  NEW.rank_points := OLD.rank_points;
  NEW.rank_tier := OLD.rank_tier;
  NEW.rank_division := OLD.rank_division;
  NEW.highest_rank_points := OLD.highest_rank_points;
  NEW.active_background := OLD.active_background;
  NEW.owned_backgrounds := OLD.owned_backgrounds;
  NEW.claimed_tier_rewards := OLD.claimed_tier_rewards;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_zenn_guard_profile_sensitive ON public.profiles;
CREATE TRIGGER trg_zenn_guard_profile_sensitive
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.zenn_guard_profile_sensitive_columns();

CREATE OR REPLACE FUNCTION public.zenn_guard_wallet_tamper()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('zenn.bypass_guard', true) = '1' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Initial starter wallet bonus only up to 15000 coins on first creation (existing wallets are never touched)
    NEW.coins := LEAST(15000, GREATEST(0, COALESCE(NEW.coins, 15000)));
    RETURN NEW;
  END IF;

  -- Block arbitrary client coin tampering outside server RPCs
  NEW.coins := OLD.coins;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_zenn_guard_wallet_tamper ON public.player_wallets;
CREATE TRIGGER trg_zenn_guard_wallet_tamper
  BEFORE INSERT OR UPDATE ON public.player_wallets
  FOR EACH ROW
  EXECUTE FUNCTION public.zenn_guard_wallet_tamper();

CREATE OR REPLACE FUNCTION public.zenn_guard_match_state_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('zenn.bypass_guard', true) = '1' THEN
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
  NEW.settled_uids := OLD.settled_uids;
  NEW.server_verified := OLD.server_verified;

  -- Once completed/cancelled, disallow mutating final outcome fields from clients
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

DROP TRIGGER IF EXISTS trg_zenn_guard_match_state_immutable ON public.game_match_states;
CREATE TRIGGER trg_zenn_guard_match_state_immutable
  BEFORE UPDATE ON public.game_match_states
  FOR EACH ROW
  EXECUTE FUNCTION public.zenn_guard_match_state_immutable();

-- Prevent direct client inserts/updates/deletes into match_results outside SECURITY DEFINER RPCs
CREATE OR REPLACE FUNCTION public.zenn_guard_match_results_direct()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('zenn.bypass_guard', true) = '1' OR auth.role() IS DISTINCT FROM 'authenticated' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  RAISE EXCEPTION 'Direct writes to match_results are forbidden; use settle_online_match_result'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_zenn_guard_match_results_direct ON public.match_results;
CREATE TRIGGER trg_zenn_guard_match_results_direct
  BEFORE INSERT OR UPDATE OR DELETE ON public.match_results
  FOR EACH ROW
  EXECUTE FUNCTION public.zenn_guard_match_results_direct();

-- 6. Row Level Security for New Tables
ALTER TABLE public.game_match_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matchmaking_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_background_claims ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own background claims" ON public.profile_background_claims;
CREATE POLICY "Users can view own background claims"
  ON public.profile_background_claims FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Participants can view game_match_states" ON public.game_match_states;
CREATE POLICY "Participants can view game_match_states"
  ON public.game_match_states FOR SELECT
  USING (auth.uid() IS NOT NULL AND auth.uid() = ANY (participants));

DROP POLICY IF EXISTS "Participants can insert game_match_states" ON public.game_match_states;
CREATE POLICY "Participants can insert game_match_states"
  ON public.game_match_states FOR INSERT
  WITH CHECK (auth.uid() IS NOT NULL AND auth.uid() = ANY (participants));

DROP POLICY IF EXISTS "Participants can update game_match_states" ON public.game_match_states;
CREATE POLICY "Participants can update game_match_states"
  ON public.game_match_states FOR UPDATE
  USING (auth.uid() IS NOT NULL AND auth.uid() = ANY (participants))
  WITH CHECK (auth.uid() IS NOT NULL AND auth.uid() = ANY (participants));

DROP POLICY IF EXISTS "Users can view own matchmaking queue entry" ON public.matchmaking_queue;
CREATE POLICY "Users can view own matchmaking queue entry"
  ON public.matchmaking_queue FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own matchmaking queue entry" ON public.matchmaking_queue;
CREATE POLICY "Users can delete own matchmaking queue entry"
  ON public.matchmaking_queue FOR DELETE
  USING (auth.uid() = user_id);

-- 7. Atomic Private Room Leave & Start Match RPCs
CREATE OR REPLACE FUNCTION public.leave_game_room(p_room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_host uuid;
  v_status text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Not authenticated');
  END IF;

  SELECT host_id, status INTO v_host, v_status
  FROM public.game_rooms
  WHERE room_id = p_room_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'already_missing', true);
  END IF;

  IF v_host = v_uid THEN
    UPDATE public.game_rooms
      SET status = CASE WHEN v_status = 'waiting' THEN 'cancelled' ELSE status END,
          updated_at = now()
    WHERE room_id = p_room_id;
    DELETE FROM public.game_room_players WHERE room_id = p_room_id;
  ELSE
    DELETE FROM public.game_room_players WHERE room_id = p_room_id AND user_id = v_uid;
  END IF;

  RETURN jsonb_build_object('ok', true);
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
  v_required integer;
  v_count integer;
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
    RETURN jsonb_build_object(
      'ok', true,
      'already_started', true,
      'match_id', v_room.match_id,
      'room_id', p_room_id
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

  PERFORM set_config('zenn.bypass_guard', '1', true);

  INSERT INTO public.game_match_states (
    match_id, room_id, player_a, player_b, player_a2, player_b2,
    participants, game_mode, ball_mode, team_format, stake,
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
    COALESCE(v_room.stake, 0),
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
        updated_at = now()
  WHERE room_id = p_room_id;

  RETURN jsonb_build_object(
    'ok', true,
    'match_id', p_match_id,
    'room_id', p_room_id,
    'participants', v_participants
  );
END;
$$;

-- 8. Atomic Cross-Device Matchmaking Queue RPCs (Quick Match & Ranked)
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
  v_coins integer := 0;
  v_rp integer := 0;
  v_tier_idx integer := 0;
  v_opp record;
  v_match_id text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_SIGNED_IN', 'error', 'Please sign in first.');
  END IF;

  SELECT COALESCE(coins, 0) INTO v_coins
  FROM public.player_wallets
  WHERE user_id = v_uid;

  IF v_stake > 0 AND v_coins < v_stake THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_COINS', 'error', 'Not enough coins for this table stake.');
  END IF;

  SELECT COALESCE(rank_points, 0) INTO v_rp
  FROM public.profiles
  WHERE user_id = v_uid;

  SELECT public.zenn_tier_index((SELECT tier FROM public.zenn_rank_info_for_points(v_rp))) INTO v_tier_idx;

  -- Clean expired / stale entries whose heartbeat stopped > 35s ago
  DELETE FROM public.matchmaking_queue
  WHERE (status = 'waiting' AND (heartbeat_at < now() - interval '35 seconds' OR expires_at < now()))
     OR (status = 'matched' AND created_at < now() - interval '15 minutes');

  -- Upsert self as waiting cleanly (never match against self)
  INSERT INTO public.matchmaking_queue (
    user_id, queue_mode, ball_mode, stake, rank_points, status,
    matched_match_id, matched_opponent_id, payload_balls, payload_rules, heartbeat_at, expires_at
  ) VALUES (
    v_uid, v_mode, v_ball, v_stake, GREATEST(0, COALESCE(v_rp, 0)), 'waiting',
    NULL, NULL, COALESCE(p_balls, '[]'::jsonb), COALESCE(p_rules, '{}'::jsonb), now(), now() + interval '3 minutes'
  )
  ON CONFLICT (user_id) DO UPDATE SET
    queue_mode = EXCLUDED.queue_mode,
    ball_mode = EXCLUDED.ball_mode,
    stake = EXCLUDED.stake,
    rank_points = EXCLUDED.rank_points,
    status = 'waiting',
    matched_match_id = NULL,
    matched_opponent_id = NULL,
    payload_balls = EXCLUDED.payload_balls,
    payload_rules = EXCLUDED.payload_rules,
    heartbeat_at = now(),
    expires_at = now() + interval '3 minutes',
    created_at = now();

  -- Try atomic opponent acquisition using SKIP LOCKED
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
      'rank_points', v_rp
    );
  END IF;

  v_match_id := (CASE WHEN v_mode = 'ranked' THEN 'rk_' ELSE 'qm_' END) || replace(gen_random_uuid()::text, '-', '');

  PERFORM set_config('zenn.bypass_guard', '1', true);

  INSERT INTO public.game_match_states (
    match_id, room_id, player_a, player_b,
    participants, game_mode, ball_mode, team_format, stake,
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
        heartbeat_at = now()
  WHERE user_id = v_opp.user_id;

  UPDATE public.matchmaking_queue
    SET status = 'matched',
        matched_match_id = v_match_id,
        matched_opponent_id = v_opp.user_id,
        heartbeat_at = now()
  WHERE user_id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'matched',
    'match_id', v_match_id,
    'opponent_uid', v_opp.user_id,
    'player_a_uid', v_opp.user_id,
    'player_b_uid', v_uid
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
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Not authenticated');
  END IF;

  DELETE FROM public.matchmaking_queue
  WHERE status = 'waiting'
    AND (heartbeat_at < now() - interval '35 seconds' OR expires_at < now());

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

  -- Also try pairing on heartbeat so adjacent-tier expansion at >=6s matches waiting players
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
    v_match_id := (CASE WHEN v_row.queue_mode = 'ranked' THEN 'rk_' ELSE 'qm_' END) || replace(gen_random_uuid()::text, '-', '');
    PERFORM set_config('zenn.bypass_guard', '1', true);

    INSERT INTO public.game_match_states (
      match_id, room_id, player_a, player_b,
      participants, game_mode, ball_mode, team_format, stake,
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
          heartbeat_at = now()
    WHERE user_id = v_opp.user_id;

    UPDATE public.matchmaking_queue
      SET status = 'matched',
          matched_match_id = v_match_id,
          matched_opponent_id = v_opp.user_id,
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
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', true);
  END IF;

  DELETE FROM public.matchmaking_queue WHERE user_id = v_uid;
  RETURN jsonb_build_object('ok', true);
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
  v_coins integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Not authenticated');
  END IF;

  SELECT COALESCE(coins, 0) INTO v_coins FROM public.player_wallets WHERE user_id = v_uid;
  IF v_stake > 0 AND v_coins < v_stake THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Not enough coins for this table stake');
  END IF;

  DELETE FROM public.matchmaking_queue WHERE user_id = v_uid;

  PERFORM set_config('zenn.bypass_guard', '1', true);

  INSERT INTO public.game_match_states (
    match_id, room_id, player_a, player_b,
    participants, game_mode, ball_mode, team_format, stake,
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
    'A',
    'active',
    1,
    COALESCE(p_balls, '[]'::jsonb),
    COALESCE(p_rules, '{}'::jsonb),
    false,
    now()
  )
  ON CONFLICT (match_id) DO NOTHING;

  RETURN jsonb_build_object('ok', true, 'match_id', p_match_id);
END;
$$;

-- 9. Authoritative Match Settlement RPC (Updates Coins, Rank Points & Match Results Safely)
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
  v_won boolean := false;
  v_opp_uid uuid := NULL;
  v_old_rp integer := 0;
  v_opp_rp integer := 0;
  v_old_tier text := 'Silver';
  v_opp_tier text := 'Silver';
  v_tier_diff integer := 0;
  v_rp_delta integer := 0;
  v_new_rp integer := 0;
  v_new_rank record;
  v_old_coins integer := 0;
  v_coin_delta integer := 0;
  v_new_coins integer := 0;
  v_winner_uid uuid := NULL;
  v_base_loss integer := 12;
  v_result_uuid uuid;
  v_opp_type text;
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

  SELECT COALESCE(rank_points, 0) INTO v_old_rp FROM public.profiles WHERE user_id = v_uid;
  SELECT COALESCE(coins, 0) INTO v_old_coins FROM public.player_wallets WHERE user_id = v_uid;

  -- Prevent duplicate settlement for the same user
  IF v_uid = ANY (v_match.settled_uids) THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_settled', true,
      'rank_points', v_old_rp,
      'coins', v_old_coins,
      'rank_points_delta', 0,
      'coins_delta', 0
    );
  END IF;

  IF p_winner_slot = 'A' THEN v_winner_uid := v_match.player_a;
  ELSIF p_winner_slot = 'B' THEN v_winner_uid := v_match.player_b;
  END IF;

  -- Validate recorded match winner & status for PvP matches
  IF v_match.player_b IS NOT NULL THEN
    IF v_match.status <> 'completed' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Match has not completed yet');
    END IF;
    IF v_match.winner_id IS NOT NULL AND v_winner_uid IS DISTINCT FROM v_match.winner_id THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Winner mismatch against recorded match outcome');
    END IF;
  END IF;

  -- Security gate: Ranked RP settlement requires server-verified physics (Edge Function / server referee)
  IF v_match.game_mode = 'online_ranked' AND COALESCE(v_match.server_verified, false) = false THEN
    PERFORM set_config('zenn.bypass_guard', '1', true);
    UPDATE public.game_match_states
      SET status = 'completed',
          winner_id = COALESCE(winner_id, v_winner_uid),
          win_reason = COALESCE(win_reason, p_win_reason),
          ended_at = COALESCE(ended_at, now()),
          updated_at = now()
    WHERE match_id = p_match_id;

    RETURN jsonb_build_object(
      'ok', false,
      'code', 'RANKED_SETTLEMENT_UNAVAILABLE',
      'server_verified', false,
      'error', 'Ranked RP settlement is paused until server-authoritative physics verification is deployed.',
      'rank_points', v_old_rp,
      'rank_points_delta', 0,
      'coins', v_old_coins,
      'coins_delta', 0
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
    IF p_is_bot OR v_match.player_b IS NULL THEN
      IF v_won THEN
        v_rp_delta := CASE v_old_tier
          WHEN 'Silver' THEN 16
          WHEN 'Gold' THEN 13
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
          WHEN 'Master' THEN 25
          ELSE 28
        END;
      END IF;
    ELSE
      SELECT COALESCE(rank_points, 0) INTO v_opp_rp FROM public.profiles WHERE user_id = v_opp_uid;
      SELECT tier INTO v_opp_tier FROM public.zenn_rank_info_for_points(v_opp_rp);
      v_tier_diff := public.zenn_tier_index(v_opp_tier) - public.zenn_tier_index(v_old_tier);

      IF v_won THEN
        v_rp_delta := GREATEST(18, 26 + LEAST(12, GREATEST(-6, v_tier_diff * 4)));
      ELSE
        v_base_loss := CASE v_old_tier
          WHEN 'Silver' THEN 12
          WHEN 'Gold' THEN 16
          WHEN 'Platinum' THEN 20
          WHEN 'Diamond' THEN 23
          WHEN 'Master' THEN 26
          ELSE 28
        END;
        v_rp_delta := -(v_base_loss + LEAST(6, GREATEST(-5, -v_tier_diff * 2)));
      END IF;
    END IF;
  END IF;

  v_new_rp := GREATEST(0, v_old_rp + v_rp_delta);
  v_rp_delta := v_new_rp - v_old_rp;
  SELECT * INTO v_new_rank FROM public.zenn_rank_info_for_points(v_new_rp);

  IF v_match.stake > 0 THEN
    IF v_won THEN
      v_coin_delta := CASE WHEN v_match.team_format = '2v2' THEN GREATEST(0, v_match.stake) ELSE v_match.stake END;
    ELSE
      v_coin_delta := -LEAST(v_old_coins, v_match.stake);
    END IF;
  ELSE
    v_coin_delta := CASE WHEN v_won THEN 250 ELSE 50 END;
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

  INSERT INTO public.player_wallets (user_id, coins)
  VALUES (v_uid, v_new_coins)
  ON CONFLICT (user_id) DO UPDATE
    SET coins = v_new_coins;

  UPDATE public.game_match_states
    SET status = 'completed',
        winner_id = COALESCE(winner_id, v_winner_uid),
        win_reason = COALESCE(win_reason, p_win_reason),
        ended_at = COALESCE(ended_at, now()),
        settled_uids = array_append(settled_uids, v_uid),
        updated_at = now()
  WHERE match_id = p_match_id;

  IF v_match.room_id IS NOT NULL THEN
    UPDATE public.game_rooms
      SET status = 'finished',
          updated_at = now()
    WHERE room_id = v_match.room_id AND status = 'playing';
  END IF;

  -- Generate UUID for match_results.match_id while keeping text p_match_id in app_match_id
  v_result_uuid := gen_random_uuid();
  v_opp_type := CASE WHEN p_is_bot OR v_match.player_b IS NULL THEN 'bot' ELSE 'human' END;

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

  RETURN jsonb_build_object(
    'ok', true,
    'already_settled', false,
    'server_verified', COALESCE(v_match.server_verified, false),
    'won', v_won,
    'rank_points', v_new_rp,
    'rank_tier', v_new_rank.tier,
    'rank_division', v_new_rank.division,
    'rank_points_delta', v_rp_delta,
    'coins', v_new_coins,
    'coins_delta', v_coin_delta
  );
END;
$$;

-- 9b. Profile Starter State, Background Equip & One-Time Rank Promotion Reward RPCs
CREATE OR REPLACE FUNCTION public.zenn_is_valid_background_id(p_bg text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(p_bg, '') IN (
    'bg_starter',
    'bg_silver',
    'bg_gold',
    'bg_platinum',
    'bg_diamond',
    'bg_master',
    'bg_grandmaster'
  );
$$;

CREATE OR REPLACE FUNCTION public.ensure_player_starter_state()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_prof public.profiles%ROWTYPE;
  v_coins integer := 15000;
  v_owned text[];
  v_active text;
  v_peak integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  -- Idempotently initialize starter wallet at 15,000 coins ONLY if wallet row does not exist yet
  INSERT INTO public.player_wallets (user_id, coins)
  VALUES (v_uid, 15000)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(coins, 15000) INTO v_coins
  FROM public.player_wallets
  WHERE user_id = v_uid;

  SELECT * INTO v_prof
  FROM public.profiles
  WHERE user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'coins', v_coins,
      'active_background', 'bg_starter',
      'owned_backgrounds', ARRAY['bg_starter']::text[],
      'highest_rank_points', 0,
      'claimed_tier_rewards', '{}'::text[]
    );
  END IF;

  v_owned := COALESCE(v_prof.owned_backgrounds, '{}'::text[]);
  IF NOT ('bg_starter' = ANY (v_owned)) THEN
    v_owned := array_prepend('bg_starter'::text, v_owned);
  END IF;

  v_active := CASE
    WHEN public.zenn_is_valid_background_id(v_prof.active_background)
         AND v_prof.active_background = ANY (v_owned)
      THEN v_prof.active_background
    ELSE 'bg_starter'
  END;

  v_peak := GREATEST(COALESCE(v_prof.highest_rank_points, 0), COALESCE(v_prof.rank_points, 0));

  IF v_owned IS DISTINCT FROM v_prof.owned_backgrounds
     OR v_active IS DISTINCT FROM v_prof.active_background
     OR v_peak IS DISTINCT FROM v_prof.highest_rank_points THEN
    PERFORM set_config('zenn.bypass_guard', '1', true);
    UPDATE public.profiles
      SET owned_backgrounds = v_owned,
          active_background = v_active,
          highest_rank_points = v_peak
    WHERE user_id = v_uid;
  END IF;

  INSERT INTO public.profile_background_claims (user_id, background_id, source_tier)
  VALUES (v_uid, 'bg_starter', 'Starter')
  ON CONFLICT (user_id, background_id) DO NOTHING;

  RETURN jsonb_build_object(
    'ok', true,
    'coins', v_coins,
    'active_background', v_active,
    'owned_backgrounds', v_owned,
    'highest_rank_points', v_peak,
    'claimed_tier_rewards', COALESCE(v_prof.claimed_tier_rewards, '{}'::text[])
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.equip_profile_background(p_background_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_prof public.profiles%ROWTYPE;
  v_owned text[];
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  IF NOT public.zenn_is_valid_background_id(p_background_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_BACKGROUND', 'error', 'Invalid profile background ID');
  END IF;

  SELECT * INTO v_prof
  FROM public.profiles
  WHERE user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'PROFILE_NOT_FOUND', 'error', 'Player profile not found');
  END IF;

  v_owned := COALESCE(v_prof.owned_backgrounds, '{}'::text[]);
  IF NOT ('bg_starter' = ANY (v_owned)) THEN
    v_owned := array_prepend('bg_starter'::text, v_owned);
  END IF;

  IF NOT (p_background_id = ANY (v_owned)) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'BACKGROUND_NOT_OWNED',
      'error', 'You have not unlocked this profile background yet.'
    );
  END IF;

  PERFORM set_config('zenn.bypass_guard', '1', true);
  UPDATE public.profiles
    SET owned_backgrounds = v_owned,
        active_background = p_background_id
  WHERE user_id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'active_background', p_background_id,
    'owned_backgrounds', v_owned
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_rank_tier_reward(p_tier text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_prof public.profiles%ROWTYPE;
  v_min_rp integer;
  v_coins_reward integer;
  v_bg_id text;
  v_peak_rp integer := 0;
  v_claimed text[];
  v_owned_bgs text[];
  v_active_bg text;
  v_new_coins integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  CASE p_tier
    WHEN 'Silver' THEN v_min_rp := 0; v_coins_reward := 500; v_bg_id := 'bg_silver';
    WHEN 'Gold' THEN v_min_rp := 300; v_coins_reward := 1500; v_bg_id := 'bg_gold';
    WHEN 'Platinum' THEN v_min_rp := 900; v_coins_reward := 3500; v_bg_id := 'bg_platinum';
    WHEN 'Diamond' THEN v_min_rp := 1900; v_coins_reward := 7000; v_bg_id := 'bg_diamond';
    WHEN 'Master' THEN v_min_rp := 3150; v_coins_reward := 15000; v_bg_id := 'bg_master';
    WHEN 'Grandmaster' THEN v_min_rp := 6200; v_coins_reward := 35000; v_bg_id := 'bg_grandmaster';
    ELSE
      RETURN jsonb_build_object('ok', false, 'code', 'INVALID_TIER', 'error', 'Invalid rank tier');
  END CASE;

  SELECT * INTO v_prof
  FROM public.profiles
  WHERE user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'PROFILE_NOT_FOUND', 'error', 'Player profile not found');
  END IF;

  v_peak_rp := GREATEST(COALESCE(v_prof.highest_rank_points, 0), COALESCE(v_prof.rank_points, 0));
  IF v_peak_rp < v_min_rp THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'TIER_NOT_REACHED',
      'error', 'Rank tier not reached yet.'
    );
  END IF;

  v_claimed := COALESCE(v_prof.claimed_tier_rewards, '{}'::text[]);
  IF p_tier = ANY (v_claimed) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'ALREADY_CLAIMED',
      'error', 'Tier reward has already been claimed.'
    );
  END IF;

  v_claimed := array_append(v_claimed, p_tier);
  v_owned_bgs := COALESCE(v_prof.owned_backgrounds, '{}'::text[]);
  IF NOT ('bg_starter' = ANY (v_owned_bgs)) THEN
    v_owned_bgs := array_prepend('bg_starter'::text, v_owned_bgs);
  END IF;
  IF NOT (v_bg_id = ANY (v_owned_bgs)) THEN
    v_owned_bgs := array_append(v_owned_bgs, v_bg_id);
  END IF;

  v_active_bg := CASE
    WHEN public.zenn_is_valid_background_id(v_prof.active_background)
         AND v_prof.active_background = ANY (v_owned_bgs)
      THEN v_prof.active_background
    ELSE 'bg_starter'
  END;

  PERFORM set_config('zenn.bypass_guard', '1', true);

  INSERT INTO public.profile_background_claims (user_id, background_id, source_tier)
  VALUES (v_uid, v_bg_id, p_tier)
  ON CONFLICT (user_id, background_id) DO NOTHING;

  UPDATE public.profiles
    SET claimed_tier_rewards = v_claimed,
        owned_backgrounds = v_owned_bgs,
        active_background = v_active_bg,
        highest_rank_points = v_peak_rp
  WHERE user_id = v_uid;

  INSERT INTO public.player_wallets (user_id, coins)
  VALUES (v_uid, 15000)
  ON CONFLICT (user_id) DO NOTHING;

  UPDATE public.player_wallets
    SET coins = public.player_wallets.coins + v_coins_reward,
        updated_at = now()
  WHERE user_id = v_uid
  RETURNING coins INTO v_new_coins;

  RETURN jsonb_build_object(
    'ok', true,
    'tier', p_tier,
    'background_id', v_bg_id,
    'coins_awarded', v_coins_reward,
    'coins', v_new_coins,
    'owned_backgrounds', v_owned_bgs,
    'active_background', v_active_bg,
    'claimed_tier_rewards', v_claimed,
    'highest_rank_points', v_peak_rp
  );
END;
$$;

-- 10. Grants & Safe Realtime Publication Registration
GRANT SELECT, INSERT, UPDATE ON public.game_match_states TO authenticated;
GRANT SELECT, DELETE ON public.matchmaking_queue TO authenticated;
GRANT SELECT ON public.profile_background_claims TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_game_room(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_private_room_match(uuid, text, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_matchmaking_queue(text, text, integer, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.heartbeat_matchmaking_queue(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_matchmaking_queue() TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_bot_fallback_match(text, text, integer, text, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.settle_online_match_result(text, text, text, integer, integer, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_player_starter_state() TO authenticated;
GRANT EXECUTE ON FUNCTION public.equip_profile_background(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_rank_tier_reward(text) TO authenticated;

ALTER TABLE IF EXISTS public.game_rooms REPLICA IDENTITY FULL;
ALTER TABLE IF EXISTS public.game_room_players REPLICA IDENTITY FULL;
ALTER TABLE IF EXISTS public.game_match_states REPLICA IDENTITY FULL;
ALTER TABLE IF EXISTS public.matchmaking_queue REPLICA IDENTITY FULL;

DO $$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.game_rooms;
  EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
  END;
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.game_room_players;
  EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
  END;
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.game_match_states;
  EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
  END;
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.matchmaking_queue;
  EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
  END;
END
$$;
