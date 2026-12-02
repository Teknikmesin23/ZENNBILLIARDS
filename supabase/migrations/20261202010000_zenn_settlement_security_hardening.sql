-- ZENN BILLIARD — Authoritative Match Settlement & Security Hardening (Additive & Idempotent)
-- Builds cleanly on top of:
--   20261201000000_zenn_gameplay_ranked_betting_daily_repair.sql
--   20261202000000_zenn_max_level_100_and_milestones.sql
-- Never drops tables or resets existing player balances, ranks, XP, items, or guilds.

-- 1. Persist exact xp_earned on match_results for idempotent settlement replay consistency
ALTER TABLE IF EXISTS public.match_results
  ADD COLUMN IF NOT EXISTS xp_earned integer NOT NULL DEFAULT 0;

-- 2. Tighten client UPDATE guard on game_match_states:
--    For online_ranked rows, authenticated browser clients may update aim_state or rematch metadata,
--    but NEVER authoritative table outcome/physics columns (status, winner_id, balls, rules, seq, current_turn).
--    service_role (ranked-referee Edge Function) and SECURITY DEFINER RPCs (zenn.bypass_guard = '1') bypass cleanly.
CREATE OR REPLACE FUNCTION public.zenn_guard_match_state_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('zenn.bypass_guard', true) = '1'
     OR auth.role() IS DISTINCT FROM 'authenticated' THEN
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

  -- In Official Online Ranked, only ranked-referee (service_role) or SECURITY DEFINER RPCs may update table state/outcome
  IF OLD.game_mode = 'online_ranked' THEN
    NEW.status := OLD.status;
    NEW.winner_id := OLD.winner_id;
    NEW.win_reason := OLD.win_reason;
    NEW.ended_at := OLD.ended_at;
    NEW.current_turn := OLD.current_turn;
    NEW.seq := OLD.seq;
    NEW.balls := OLD.balls;
    NEW.rules := OLD.rules;
    NEW.last_action := OLD.last_action;
  ELSIF OLD.status IN ('completed', 'cancelled') THEN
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

-- 3. Harden record_quick_ai_match idempotent replay so retries return recorded rewards cleanly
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
  v_rec_won boolean := COALESCE(p_won, false);
  v_rec_base bigint := 0;
  v_rec_bet bigint := 0;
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
      SELECT won INTO v_rec_won
      FROM public.match_results
      WHERE app_match_id = p_match_id AND player_id = v_uid
      LIMIT 1;

      SELECT
        COALESCE(SUM(CASE WHEN tx_type = 'match_base_reward' THEN amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN tx_type = 'match_bet_pot' THEN amount ELSE 0 END), 0)
      INTO v_rec_base, v_rec_bet
      FROM public.wallet_transactions
      WHERE user_id = v_uid AND reference_id = p_match_id;

      RETURN jsonb_build_object(
        'ok', true,
        'already_settled', true,
        'won', COALESCE(v_rec_won, COALESCE(p_won, false)),
        'coins', v_old_coins,
        'coins_delta', v_rec_base + v_rec_bet,
        'base_coins_delta', v_rec_base,
        'bet_pot_won', v_rec_bet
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

  IF v_clean_shots >= 1 THEN
    INSERT INTO public.match_results (
      match_id, app_match_id, room_id, player_id, opponent_type, opponent_user_id,
      ball_mode, game_mode, won, rank_points_change, xp_earned, finished_at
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
      0,
      now()
    )
    ON CONFLICT (app_match_id, player_id) WHERE app_match_id IS NOT NULL DO NOTHING;

    GET DIAGNOSTICS v_inserted_count = ROW_COUNT;
    IF v_inserted_count = 0 THEN
      SELECT won INTO v_rec_won
      FROM public.match_results
      WHERE app_match_id = p_match_id AND player_id = v_uid
      LIMIT 1;

      SELECT
        COALESCE(SUM(CASE WHEN tx_type = 'match_base_reward' THEN amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN tx_type = 'match_bet_pot' THEN amount ELSE 0 END), 0)
      INTO v_rec_base, v_rec_bet
      FROM public.wallet_transactions
      WHERE user_id = v_uid AND reference_id = p_match_id;

      RETURN jsonb_build_object(
        'ok', true,
        'already_settled', true,
        'won', COALESCE(v_rec_won, COALESCE(p_won, false)),
        'coins', v_old_coins,
        'coins_delta', v_rec_base + v_rec_bet,
        'base_coins_delta', v_rec_base,
        'bet_pot_won', v_rec_bet
      );
    END IF;
  END IF;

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
    'won', COALESCE(p_won, false),
    'coins', v_new_coins,
    'coins_delta', v_coin_delta,
    'base_coins_delta', v_base_coins,
    'bet_pot_won', v_bet_pot_won
  );
END;
$$;

-- 4. Harden settle_online_match_result:
--    - Require recorded winner_id on human matches (no spoofing via NULL winner_id)
--    - Verify Ranked rules.winner on server_verified Ranked matches
--    - Derive Ranked shot count from server-authoritative rules jsonb when available
--    - Persist xp_earned on match_results and return exact recorded breakdown on already_settled retries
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
  v_prof public.profiles%ROWTYPE;
  v_is_bot_actual boolean := false;
  v_authoritative_winner_slot text;
  v_rules_winner text;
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
  v_xp_earned integer := 0;
  v_prev_lifetime_xp bigint := 0;
  v_next_lifetime_xp bigint := 0;
  v_prev_level integer := 1;
  v_next_level integer := 1;
  v_owned_items text[] := '{}'::text[];
  v_owned_bgs text[] := ARRAY['bg_starter']::text[];
  v_claimed_milestones integer[] := '{}'::integer[];
  v_newly_unlocked_milestones integer[] := '{}'::integer[];
  v_pack record;
  -- Replay fields when already_settled = true
  v_rec_won boolean := false;
  v_rec_rp_delta integer := 0;
  v_rec_xp_earned integer := 0;
  v_rec_base_coins bigint := 0;
  v_rec_bet_pot bigint := 0;
  v_rec_rp_before integer := 0;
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

  SELECT * INTO v_prof
  FROM public.profiles
  WHERE user_id = v_uid
  FOR UPDATE;

  v_old_rp := COALESCE(v_prof.rank_points, 0);
  v_prev_lifetime_xp := GREATEST(
    COALESCE(v_prof.lifetime_xp, 0),
    COALESCE(v_prof.xp, 0)::bigint,
    public.zenn_cumulative_xp_for_level(LEAST(100, GREATEST(1, COALESCE(v_prof.level, 1))))
  );
  v_prev_level := public.zenn_level_from_lifetime_xp(v_prev_lifetime_xp);
  v_owned_items := public.zenn_array_distinct(
    COALESCE(v_prof.owned_items, '{}'::text[]) || public.zenn_default_free_items()
  );
  v_owned_bgs := public.zenn_array_distinct(
    array_prepend('bg_starter'::text, COALESCE(v_prof.owned_backgrounds, '{}'::text[]))
  );
  v_claimed_milestones := public.zenn_int_array_distinct(v_prof.claimed_level_milestones);

  INSERT INTO public.player_wallets (user_id, coins)
  VALUES (v_uid, 15000)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(coins, 0) INTO v_old_coins
  FROM public.player_wallets
  WHERE user_id = v_uid
  FOR UPDATE;

  -- Idempotent replay: return recorded outcome, RP delta, XP, and coins without double-granting
  IF v_uid = ANY (v_match.settled_uids) THEN
    SELECT won, rank_points_change, xp_earned
    INTO v_rec_won, v_rec_rp_delta, v_rec_xp_earned
    FROM public.match_results
    WHERE app_match_id = p_match_id AND player_id = v_uid
    LIMIT 1;

    SELECT
      COALESCE(SUM(CASE WHEN tx_type = 'match_base_reward' THEN amount ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN tx_type = 'match_bet_pot' THEN amount ELSE 0 END), 0)
    INTO v_rec_base_coins, v_rec_bet_pot
    FROM public.wallet_transactions
    WHERE user_id = v_uid AND reference_id = p_match_id;

    v_rec_rp_delta := COALESCE(v_rec_rp_delta, 0);
    v_rec_xp_earned := COALESCE(v_rec_xp_earned, 0);
    v_rec_rp_before := GREATEST(0, v_old_rp - v_rec_rp_delta);
    IF v_rec_won IS NULL THEN
      v_rec_won := (
        v_match.winner_id IS NOT NULL AND (
          v_match.winner_id = v_uid
          OR ((v_uid = v_match.player_a OR v_uid = v_match.player_a2)
              AND (v_match.winner_id = v_match.player_a OR v_match.winner_id = v_match.player_a2))
          OR ((v_uid = v_match.player_b OR v_uid = v_match.player_b2)
              AND (v_match.winner_id = v_match.player_b OR v_match.winner_id = v_match.player_b2))
        )
      );
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'already_settled', true,
      'server_verified', COALESCE(v_match.server_verified, false),
      'won', COALESCE(v_rec_won, false),
      'rp_before', v_rec_rp_before,
      'rp_after', v_old_rp,
      'rank_points', v_old_rp,
      'rank_points_delta', v_rec_rp_delta,
      'coins', v_old_coins,
      'coins_delta', v_rec_base_coins + v_rec_bet_pot,
      'base_coins_delta', v_rec_base_coins,
      'bet_pot_won', v_rec_bet_pot,
      'xp_earned', v_rec_xp_earned,
      'previous_level', v_prev_level,
      'level', v_prev_level,
      'lifetime_xp', v_prev_lifetime_xp,
      'is_max_level', (v_prev_level >= 100),
      'newly_unlocked_milestones', '{}'::integer[],
      'claimed_level_milestones', v_claimed_milestones,
      'owned_items', v_owned_items,
      'owned_backgrounds', v_owned_bgs
    );
  END IF;

  -- Derive bot vs human strictly from DB state
  v_is_bot_actual := (v_match.player_b IS NULL);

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
      'bet_pot_won', 0,
      'xp_earned', 0,
      'previous_level', v_prev_level,
      'level', v_prev_level,
      'lifetime_xp', v_prev_lifetime_xp
    );
  END IF;

  IF NOT v_is_bot_actual THEN
    IF v_match.status <> 'completed' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Match has not completed yet');
    END IF;
    IF v_match.winner_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Verified match winner has not been recorded yet');
    END IF;

    IF v_match.winner_id = v_match.player_a OR v_match.winner_id = v_match.player_a2 THEN
      v_authoritative_winner_slot := 'A';
    ELSIF v_match.winner_id = v_match.player_b OR v_match.winner_id = v_match.player_b2 THEN
      v_authoritative_winner_slot := 'B';
    ELSE
      RETURN jsonb_build_object('ok', false, 'error', 'Recorded match winner is not a participant');
    END IF;

    IF p_winner_slot IS DISTINCT FROM v_authoritative_winner_slot THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Winner mismatch against recorded match outcome');
    END IF;
    v_winner_uid := v_match.winner_id;
  ELSE
    -- For online_ranked vs Bot, validate against ranked-referee rules.winner when present
    IF v_match.game_mode = 'online_ranked' AND (v_match.rules ? 'winner') THEN
      v_rules_winner := v_match.rules->>'winner';
      IF v_rules_winner IN ('A', 'B') AND v_rules_winner IS DISTINCT FROM p_winner_slot THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Winner mismatch against ranked referee outcome');
      END IF;
    END IF;
    v_authoritative_winner_slot := p_winner_slot;
    v_winner_uid := CASE WHEN v_authoritative_winner_slot = 'A' THEN v_match.player_a ELSE v_match.player_b END;
  END IF;

  -- In online_ranked, prefer server-tracked shot counts from ranked-referee rules JSON
  IF v_match.game_mode = 'online_ranked' THEN
    IF (v_uid = v_match.player_a OR v_uid = v_match.player_a2)
       AND (v_match.rules ? 'shotCountA')
       AND (v_match.rules->>'shotCountA') ~ '^[0-9]+$' THEN
      v_clean_shots := GREATEST(0, LEAST(200, (v_match.rules->>'shotCountA')::integer));
    ELSIF (v_uid = v_match.player_b OR v_uid = v_match.player_b2)
       AND (v_match.rules ? 'shotCountB')
       AND (v_match.rules->>'shotCountB') ~ '^[0-9]+$' THEN
      v_clean_shots := GREATEST(0, LEAST(200, (v_match.rules->>'shotCountB')::integer));
    END IF;
  END IF;

  IF v_uid = v_match.player_a OR v_uid = v_match.player_a2 THEN
    v_won := (v_authoritative_winner_slot = 'A');
    v_opp_uid := v_match.player_b;
  ELSE
    v_won := (v_authoritative_winner_slot = 'B');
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

  IF v_match.game_mode = 'online_ranked'
     AND COALESCE(v_match.server_verified, false) = true
     AND v_clean_shots >= 1 THEN
    v_xp_earned := CASE
      WHEN v_won THEN 120 + LEAST(180, v_clean_shots * 12)
      ELSE 45 + LEAST(75, v_clean_shots * 6)
    END;
  ELSE
    v_xp_earned := 0;
  END IF;

  v_next_lifetime_xp := v_prev_lifetime_xp + v_xp_earned::bigint;
  v_next_level := public.zenn_level_from_lifetime_xp(v_next_lifetime_xp);

  FOR v_pack IN SELECT * FROM public.zenn_milestone_pack(v_next_level) LOOP
    IF NOT (v_pack.milestone_level = ANY (v_claimed_milestones))
       OR NOT (v_pack.avatar_id = ANY (v_owned_items))
       OR NOT (v_pack.background_id = ANY (v_owned_bgs)) THEN
      v_newly_unlocked_milestones := public.zenn_int_array_distinct(
        array_append(v_newly_unlocked_milestones, v_pack.milestone_level)
      );
    END IF;

    v_owned_items := public.zenn_array_distinct(array_append(v_owned_items, v_pack.avatar_id));
    v_owned_bgs := public.zenn_array_distinct(array_append(v_owned_bgs, v_pack.background_id));
    v_claimed_milestones := public.zenn_int_array_distinct(
      array_append(v_claimed_milestones, v_pack.milestone_level)
    );

    INSERT INTO public.profile_background_claims (user_id, background_id, source_tier)
    VALUES (v_uid, v_pack.background_id, 'Level ' || v_pack.milestone_level::text)
    ON CONFLICT (user_id, background_id) DO NOTHING;
  END LOOP;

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
    IF v_won THEN
      v_base_coins := 800 + LEAST(200, v_clean_shots::bigint * 15);
    ELSE
      v_base_coins := 240 + LEAST(160, v_clean_shots::bigint * 12);
    END IF;
  END IF;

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
          highest_rank_points = GREATEST(COALESCE(highest_rank_points, 0), v_new_rp),
          lifetime_xp = v_next_lifetime_xp,
          xp = LEAST(2147483647, v_next_lifetime_xp)::integer,
          level = v_next_level,
          owned_items = v_owned_items,
          owned_backgrounds = v_owned_bgs,
          claimed_level_milestones = v_claimed_milestones
    WHERE user_id = v_uid;
  ELSE
    UPDATE public.profiles
      SET lifetime_xp = v_next_lifetime_xp,
          xp = LEAST(2147483647, v_next_lifetime_xp)::integer,
          level = v_next_level,
          owned_items = v_owned_items,
          owned_backgrounds = v_owned_bgs,
          claimed_level_milestones = v_claimed_milestones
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
        ball_mode, game_mode, won, rank_points_change, xp_earned, finished_at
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
        v_xp_earned,
        now()
      )
      ON CONFLICT (app_match_id, player_id) WHERE app_match_id IS NOT NULL DO NOTHING;
    EXCEPTION WHEN check_violation THEN
      INSERT INTO public.match_results (
        match_id, app_match_id, room_id, player_id, opponent_type, opponent_user_id,
        ball_mode, game_mode, won, rank_points_change, xp_earned, finished_at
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
        v_xp_earned,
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
    'bet_pot_won', v_bet_pot_won,
    'xp_earned', v_xp_earned,
    'previous_level', v_prev_level,
    'level', v_next_level,
    'lifetime_xp', v_next_lifetime_xp,
    'is_max_level', (v_next_level >= 100),
    'newly_unlocked_milestones', v_newly_unlocked_milestones,
    'claimed_level_milestones', v_claimed_milestones,
    'owned_items', v_owned_items,
    'owned_backgrounds', v_owned_bgs
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_quick_ai_match(text, boolean, integer, integer, text, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.settle_online_match_result(text, text, text, integer, integer, boolean) TO authenticated;
