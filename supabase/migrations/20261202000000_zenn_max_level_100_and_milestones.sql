-- ZENN BILLIARD — Additive Account Level Max 100, Ranked-Only Lifetime XP & Milestone Rewards Migration
-- Safe, additive, and idempotent for production databases.
-- Does NOT drop/recreate tables, delete player data, reset coin balances, or overwrite equipped cosmetics.

-- 1. Additive Lifetime XP & Milestone Claim Columns on public.profiles
ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS lifetime_xp bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS claimed_level_milestones integer[] NOT NULL DEFAULT '{}'::integer[];

-- 2. Level Progression, Milestone Pack & Background Validation Helpers
CREATE OR REPLACE FUNCTION public.zenn_cumulative_xp_for_level(p_level integer)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT 50::bigint
    * (LEAST(100, GREATEST(1, COALESCE(p_level, 1))) - 1)::bigint
    * (LEAST(100, GREATEST(1, COALESCE(p_level, 1))) + 1)::bigint;
$$;

CREATE OR REPLACE FUNCTION public.zenn_level_from_lifetime_xp(p_lifetime_xp bigint)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_xp bigint := GREATEST(0::bigint, COALESCE(p_lifetime_xp, 0::bigint));
  v_lvl integer;
BEGIN
  v_lvl := LEAST(100, GREATEST(1, FLOOR(SQRT(1.0 + (v_xp::numeric / 50.0)))::integer));
  WHILE v_lvl < 100 AND v_xp >= public.zenn_cumulative_xp_for_level(v_lvl + 1) LOOP
    v_lvl := v_lvl + 1;
  END LOOP;
  WHILE v_lvl > 1 AND v_xp < public.zenn_cumulative_xp_for_level(v_lvl) LOOP
    v_lvl := v_lvl - 1;
  END LOOP;
  RETURN LEAST(100, GREATEST(1, v_lvl));
END;
$$;

CREATE OR REPLACE FUNCTION public.zenn_milestone_pack(p_level integer)
RETURNS TABLE(milestone_level integer, avatar_id text, background_id text)
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT m.milestone_level, m.avatar_id, m.background_id
  FROM (
    VALUES
      (25, 'avatar_level_25', 'bg_level_25'),
      (50, 'avatar_level_50', 'bg_level_50'),
      (75, 'avatar_level_75', 'bg_level_75'),
      (100, 'avatar_level_100', 'bg_level_100')
  ) AS m(milestone_level, avatar_id, background_id)
  WHERE m.milestone_level <= LEAST(100, GREATEST(1, COALESCE(p_level, 1)))
  ORDER BY m.milestone_level ASC;
$$;

CREATE OR REPLACE FUNCTION public.zenn_is_level_milestone_avatar_id(p_avatar text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(p_avatar, '') IN (
    'avatar_level_25',
    'avatar_level_50',
    'avatar_level_75',
    'avatar_level_100'
  );
$$;

CREATE OR REPLACE FUNCTION public.zenn_int_array_distinct(p_arr integer[])
RETURNS integer[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(
    ARRAY(
      SELECT DISTINCT val
      FROM unnest(COALESCE(p_arr, '{}'::integer[])) AS val
      WHERE val IN (25, 50, 75, 100)
      ORDER BY val ASC
    ),
    '{}'::integer[]
  );
$$;

-- Extend valid background IDs with Level 25, 50, 75, and 100 milestone backgrounds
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
    'bg_grandmaster',
    'bg_level_25',
    'bg_level_50',
    'bg_level_75',
    'bg_level_100'
  );
$$;

-- 3. Safe Idempotent Backfill for Existing Profiles
--    - Preserves existing coins, rank_points, matches, and currently equipped items/backgrounds
--    - Clamps Account Level to [1..100] and syncs lifetime_xp without shrinking existing progress
--    - Grants unowned milestone cosmetics for players already >= Level 25/50/75/100
DO $$
DECLARE
  v_rec record;
  v_lvl_clamped integer;
  v_lifetime_xp bigint;
  v_final_level integer;
  v_owned_items text[];
  v_owned_bgs text[];
  v_claimed integer[];
  v_pack record;
BEGIN
  PERFORM set_config('zenn.bypass_guard', '1', true);

  FOR v_rec IN
    SELECT
      user_id,
      level,
      xp,
      lifetime_xp,
      owned_items,
      owned_backgrounds,
      claimed_level_milestones
    FROM public.profiles
  LOOP
    v_lvl_clamped := LEAST(100, GREATEST(1, COALESCE(v_rec.level, 1)));
    v_lifetime_xp := GREATEST(
      COALESCE(v_rec.lifetime_xp, 0),
      COALESCE(v_rec.xp, 0)::bigint,
      public.zenn_cumulative_xp_for_level(v_lvl_clamped)
    );
    v_final_level := public.zenn_level_from_lifetime_xp(v_lifetime_xp);

    v_owned_items := public.zenn_array_distinct(
      COALESCE(v_rec.owned_items, '{}'::text[]) || public.zenn_default_free_items()
    );
    v_owned_bgs := public.zenn_array_distinct(
      array_prepend('bg_starter'::text, COALESCE(v_rec.owned_backgrounds, '{}'::text[]))
    );
    v_claimed := public.zenn_int_array_distinct(v_rec.claimed_level_milestones);

    FOR v_pack IN SELECT * FROM public.zenn_milestone_pack(v_final_level) LOOP
      v_owned_items := public.zenn_array_distinct(array_append(v_owned_items, v_pack.avatar_id));
      v_owned_bgs := public.zenn_array_distinct(array_append(v_owned_bgs, v_pack.background_id));
      v_claimed := public.zenn_int_array_distinct(array_append(v_claimed, v_pack.milestone_level));

      INSERT INTO public.profile_background_claims (user_id, background_id, source_tier)
      VALUES (v_rec.user_id, v_pack.background_id, 'Level ' || v_pack.milestone_level::text)
      ON CONFLICT (user_id, background_id) DO NOTHING;
    END LOOP;

    UPDATE public.profiles
      SET lifetime_xp = v_lifetime_xp,
          xp = LEAST(2147483647, v_lifetime_xp)::integer,
          level = v_final_level,
          owned_items = v_owned_items,
          owned_backgrounds = v_owned_bgs,
          claimed_level_milestones = v_claimed
    WHERE user_id = v_rec.user_id;
  END LOOP;
END;
$$;

-- 4. Update Guild Activity Trigger: Keep Guild Activity Logging ONLY (Stop Granting Unranked XP)
CREATE OR REPLACE FUNCTION public.zenn_handle_match_result_guild_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_guild_id uuid;
  v_guild_pts integer;
  v_match_ref text;
  v_ins_count integer := 0;
BEGIN
  SELECT guild_id INTO v_guild_id
  FROM public.guild_members
  WHERE user_id = NEW.player_id;

  IF v_guild_id IS NOT NULL THEN
    v_guild_pts := CASE
      WHEN COALESCE(NEW.game_mode, '') = 'online_ranked' THEN CASE WHEN NEW.won THEN 30 ELSE 12 END
      WHEN COALESCE(NEW.game_mode, '') = 'quick_match' THEN CASE WHEN NEW.won THEN 18 ELSE 6 END
      ELSE CASE WHEN NEW.won THEN 22 ELSE 8 END
    END;

    v_match_ref := COALESCE(NULLIF(NEW.app_match_id, ''), NEW.match_id::text);

    INSERT INTO public.guild_activity_logs (guild_id, user_id, match_id, game_mode, won, points_delta)
    VALUES (v_guild_id, NEW.player_id, v_match_ref, COALESCE(NEW.game_mode, 'quick_match'), COALESCE(NEW.won, false), v_guild_pts)
    ON CONFLICT (guild_id, match_id, user_id) DO NOTHING;

    GET DIAGNOSTICS v_ins_count = ROW_COUNT;
    IF v_ins_count > 0 THEN
      UPDATE public.guild_members
        SET activity_points = activity_points + v_guild_pts,
            last_seen_at = now()
      WHERE guild_id = v_guild_id AND user_id = NEW.player_id;

      UPDATE public.guilds
        SET activity_points = activity_points + v_guild_pts,
            updated_at = now()
      WHERE id = v_guild_id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- 5. Update Anti-Tamper Profile Guard to Protect Lifetime XP, Milestone Claims & Unowned Milestone Avatars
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
    NEW.lifetime_xp := 0;
    NEW.level := 1;
    NEW.claimed_level_milestones := '{}'::integer[];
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
  NEW.lifetime_xp := OLD.lifetime_xp;
  NEW.level := OLD.level;
  NEW.claimed_level_milestones := OLD.claimed_level_milestones;

  IF public.zenn_is_level_milestone_avatar_id(NEW.avatar_url)
     AND NOT (NEW.avatar_url = ANY (COALESCE(OLD.owned_items, '{}'::text[]))) THEN
    NEW.avatar_url := OLD.avatar_url;
  END IF;

  RETURN NEW;
END;
$$;

-- 6. Update Starter & Hydrate RPC with Level 100 Cap, Lifetime XP & Legacy Milestone Catchup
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
  v_owned_bgs text[];
  v_active_bg text;
  v_owned_items text[];
  v_peak integer := 0;
  v_lifetime_xp bigint := 0;
  v_level integer := 1;
  v_claimed_milestones integer[] := '{}'::integer[];
  v_pack record;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  -- Preserve all existing wallets; 15,000 starter coins ONLY on first creation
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
      'level', 1,
      'xp', 0,
      'lifetime_xp', 0,
      'claimed_level_milestones', '{}'::integer[],
      'active_background', 'bg_starter',
      'owned_backgrounds', ARRAY['bg_starter']::text[],
      'owned_items', public.zenn_default_free_items(),
      'equipped_cue', 'cue_basic',
      'equipped_table', 'table_tournament_blue',
      'equipped_venue', 'venue_billiard_cafe',
      'equipped_frame', 'frame_bronze',
      'equipped_effect', 'effect_classic',
      'equipped_avatar', 'avatar_ace',
      'daily_streak', 0,
      'last_daily_claim', '',
      'highest_rank_points', 0,
      'claimed_tier_rewards', '{}'::text[]
    );
  END IF;

  v_owned_bgs := public.zenn_array_distinct(array_prepend('bg_starter'::text, COALESCE(v_prof.owned_backgrounds, '{}'::text[])));
  v_owned_items := public.zenn_array_distinct(COALESCE(v_prof.owned_items, '{}'::text[]) || public.zenn_default_free_items());
  v_peak := GREATEST(COALESCE(v_prof.highest_rank_points, 0), COALESCE(v_prof.rank_points, 0));
  v_lifetime_xp := GREATEST(
    COALESCE(v_prof.lifetime_xp, 0),
    COALESCE(v_prof.xp, 0)::bigint,
    public.zenn_cumulative_xp_for_level(LEAST(100, GREATEST(1, COALESCE(v_prof.level, 1))))
  );
  v_level := public.zenn_level_from_lifetime_xp(v_lifetime_xp);
  v_claimed_milestones := public.zenn_int_array_distinct(v_prof.claimed_level_milestones);

  FOR v_pack IN SELECT * FROM public.zenn_milestone_pack(v_level) LOOP
    v_owned_items := public.zenn_array_distinct(array_append(v_owned_items, v_pack.avatar_id));
    v_owned_bgs := public.zenn_array_distinct(array_append(v_owned_bgs, v_pack.background_id));
    v_claimed_milestones := public.zenn_int_array_distinct(array_append(v_claimed_milestones, v_pack.milestone_level));

    INSERT INTO public.profile_background_claims (user_id, background_id, source_tier)
    VALUES (v_uid, v_pack.background_id, 'Level ' || v_pack.milestone_level::text)
    ON CONFLICT (user_id, background_id) DO NOTHING;
  END LOOP;

  v_active_bg := CASE
    WHEN public.zenn_is_valid_background_id(v_prof.active_background)
         AND v_prof.active_background = ANY (v_owned_bgs)
      THEN v_prof.active_background
    ELSE 'bg_starter'
  END;

  IF v_owned_bgs IS DISTINCT FROM v_prof.owned_backgrounds
     OR v_active_bg IS DISTINCT FROM v_prof.active_background
     OR v_owned_items IS DISTINCT FROM v_prof.owned_items
     OR v_peak IS DISTINCT FROM v_prof.highest_rank_points
     OR v_lifetime_xp IS DISTINCT FROM v_prof.lifetime_xp
     OR v_level IS DISTINCT FROM v_prof.level
     OR v_claimed_milestones IS DISTINCT FROM v_prof.claimed_level_milestones THEN
    PERFORM set_config('zenn.bypass_guard', '1', true);
    UPDATE public.profiles
      SET owned_backgrounds = v_owned_bgs,
          active_background = v_active_bg,
          owned_items = v_owned_items,
          highest_rank_points = v_peak,
          lifetime_xp = v_lifetime_xp,
          xp = LEAST(2147483647, v_lifetime_xp)::integer,
          level = v_level,
          claimed_level_milestones = v_claimed_milestones
    WHERE user_id = v_uid;
  END IF;

  INSERT INTO public.profile_background_claims (user_id, background_id, source_tier)
  VALUES (v_uid, 'bg_starter', 'Starter')
  ON CONFLICT (user_id, background_id) DO NOTHING;

  RETURN jsonb_build_object(
    'ok', true,
    'coins', v_coins,
    'level', v_level,
    'xp', LEAST(2147483647, v_lifetime_xp)::integer,
    'lifetime_xp', v_lifetime_xp,
    'claimed_level_milestones', v_claimed_milestones,
    'active_background', v_active_bg,
    'owned_backgrounds', v_owned_bgs,
    'owned_items', v_owned_items,
    'equipped_cue', COALESCE(NULLIF(v_prof.equipped_cue, ''), 'cue_basic'),
    'equipped_table', COALESCE(NULLIF(v_prof.equipped_table, ''), 'table_tournament_blue'),
    'equipped_venue', COALESCE(NULLIF(v_prof.equipped_venue, ''), 'venue_billiard_cafe'),
    'equipped_frame', COALESCE(NULLIF(v_prof.equipped_frame, ''), 'frame_bronze'),
    'equipped_effect', COALESCE(NULLIF(v_prof.equipped_effect, ''), 'effect_classic'),
    'equipped_avatar', COALESCE(NULLIF(v_prof.equipped_avatar, ''), 'avatar_ace'),
    'daily_streak', COALESCE(v_prof.daily_streak, 0),
    'last_daily_claim', COALESCE(v_prof.last_daily_claim, ''),
    'highest_rank_points', v_peak,
    'claimed_tier_rewards', COALESCE(v_prof.claimed_tier_rewards, '{}'::text[])
  );
END;
$$;

-- 7. Update Equip RPC to Allow Owned Level Milestone Avatars (Still Never Sold in Shop)
CREATE OR REPLACE FUNCTION public.equip_shop_item(p_item_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_item public.shop_catalog%ROWTYPE;
  v_is_milestone_avatar boolean := public.zenn_is_level_milestone_avatar_id(p_item_id);
  v_category text;
  v_prof public.profiles%ROWTYPE;
  v_owned text[];
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT * INTO v_item
  FROM public.shop_catalog
  WHERE id = p_item_id;

  IF FOUND THEN
    v_category := v_item.category;
  ELSIF v_is_milestone_avatar THEN
    v_category := 'avatar';
  ELSE
    RETURN jsonb_build_object('ok', false, 'code', 'ITEM_NOT_FOUND', 'error', 'Shop item not found');
  END IF;

  SELECT * INTO v_prof
  FROM public.profiles
  WHERE user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'PROFILE_NOT_FOUND', 'error', 'Player profile not found');
  END IF;

  v_owned := public.zenn_array_distinct(COALESCE(v_prof.owned_items, '{}'::text[]) || public.zenn_default_free_items());

  IF NOT (p_item_id = ANY (v_owned)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ITEM_NOT_OWNED', 'error', 'Item not owned yet');
  END IF;

  PERFORM set_config('zenn.bypass_guard', '1', true);

  UPDATE public.profiles
    SET owned_items = v_owned,
        equipped_cue = CASE WHEN v_category = 'cue' THEN p_item_id ELSE equipped_cue END,
        equipped_table = CASE WHEN v_category = 'table' THEN p_item_id ELSE equipped_table END,
        equipped_venue = CASE WHEN v_category = 'venue' THEN p_item_id ELSE equipped_venue END,
        equipped_frame = CASE WHEN v_category = 'frame' THEN p_item_id ELSE equipped_frame END,
        equipped_effect = CASE WHEN v_category = 'effect' THEN p_item_id ELSE equipped_effect END,
        equipped_avatar = CASE WHEN v_category = 'avatar' THEN p_item_id ELSE equipped_avatar END,
        avatar_url = CASE
          WHEN v_category = 'avatar' AND (COALESCE(avatar_url, '') = '' OR avatar_url LIKE 'avatar_%')
            THEN p_item_id
          ELSE avatar_url
        END
  WHERE user_id = v_uid
  RETURNING * INTO v_prof;

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', p_item_id,
    'owned_items', v_prof.owned_items,
    'equipped_cue', v_prof.equipped_cue,
    'equipped_table', v_prof.equipped_table,
    'equipped_venue', v_prof.equipped_venue,
    'equipped_frame', v_prof.equipped_frame,
    'equipped_effect', v_prof.equipped_effect,
    'equipped_avatar', v_prof.equipped_avatar
  );
END;
$$;

-- 8. Update Authoritative Online Match Settlement RPC with Ranked-Only Lifetime XP, Max Level 100 & Milestone Grants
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
  -- Ranked-Only Lifetime XP + Milestone Variables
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
      'rank_points_delta', 0,
      'xp_earned', 0,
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
      'bet_pot_won', 0,
      'xp_earned', 0,
      'previous_level', v_prev_level,
      'level', v_prev_level,
      'lifetime_xp', v_prev_lifetime_xp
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

  -- Ranked-Only Lifetime XP (Quick Match, Friend Match, Private Room grant 0 XP)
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

  -- Auto-grant Level Milestone Packs (25, 50, 75, 100) idempotently without overwriting equipped cosmetics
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
          highest_rank_points = GREATEST(COALESCE(highest_rank_points, 0), v_new_rp),
          lifetime_xp = v_next_lifetime_xp,
          xp = LEAST(2147483647, v_next_lifetime_xp)::integer,
          level = v_next_level,
          owned_items = v_owned_items,
          owned_backgrounds = v_owned_bgs,
          claimed_level_milestones = v_claimed_milestones
    WHERE user_id = v_uid;
  ELSE
    -- Non-ranked modes still normalize level cap & legacy catchup without awarding any match XP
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

-- 9. Grants
GRANT EXECUTE ON FUNCTION public.zenn_cumulative_xp_for_level(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.zenn_level_from_lifetime_xp(bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.zenn_milestone_pack(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.zenn_is_level_milestone_avatar_id(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.zenn_is_valid_background_id(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_player_starter_state() TO authenticated;
GRANT EXECUTE ON FUNCTION public.equip_shop_item(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.settle_online_match_result(text, text, text, integer, integer, boolean) TO authenticated;
