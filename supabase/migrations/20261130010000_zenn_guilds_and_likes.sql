-- ZENN BILLIARD — Additive & Idempotent Guild/Club System & Player Likes Migration
-- Safe to run on top of existing schema (profiles.user_id, player_wallets, match_results,
-- 20261128000000, 20261130000000).
-- Does NOT drop/recreate tables, delete existing rows, or alter existing coin balances.

-- 1. Additive Likes & Progression Columns on public.profiles
ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS likes_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS xp integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS level integer NOT NULL DEFAULT 1;

-- 2. Extend Anti-Tamper Profile Guard to Protect likes_count, xp & level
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

-- 3. Player Likes Table (1 Authoritative Like per Liker -> Target Pair)
CREATE TABLE IF NOT EXISTS public.player_likes (
  liker_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (liker_id, target_id),
  CHECK (liker_id <> target_id)
);

CREATE INDEX IF NOT EXISTS idx_player_likes_target ON public.player_likes (target_id);

ALTER TABLE public.player_likes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can view player_likes" ON public.player_likes;
CREATE POLICY "Authenticated users can view player_likes"
  ON public.player_likes FOR SELECT
  TO authenticated
  USING (true);

GRANT SELECT ON public.player_likes TO authenticated;

-- 4. Guilds / Clubs Core Tables
CREATE TABLE IF NOT EXISTS public.guilds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_code text NOT NULL UNIQUE CHECK (guild_code ~ '^[0-9]{9}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 3 AND 12),
  tag text NOT NULL CHECK (char_length(tag) BETWEEN 1 AND 4),
  emblem_id text NOT NULL DEFAULT 'emblem_lion_sovereign',
  slogan text NOT NULL DEFAULT 'Welcome to the table!',
  location text NOT NULL DEFAULT 'Indonesia',
  guild_type text NOT NULL DEFAULT 'competitive' CHECK (guild_type IN ('competitive', 'casual')),
  acceptance_mode text NOT NULL DEFAULT 'auto' CHECK (acceptance_mode IN ('auto', 'manual')),
  min_level integer NOT NULL DEFAULT 1 CHECK (min_level >= 1 AND min_level <= 100),
  min_tier text CHECK (min_tier IS NULL OR min_tier IN ('Silver', 'Gold', 'Platinum', 'Diamond', 'Master', 'Grandmaster')),
  leader_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  capacity integer NOT NULL DEFAULT 5 CHECK (capacity IN (5, 10, 15)),
  activity_points integer NOT NULL DEFAULT 0 CHECK (activity_points >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_guilds_name_lower ON public.guilds (lower(name));
CREATE INDEX IF NOT EXISTS idx_guilds_leaderboard ON public.guilds (activity_points DESC, created_at ASC);

CREATE TABLE IF NOT EXISTS public.guild_members (
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('leader', 'acting_leader', 'admin', 'member')),
  activity_points integer NOT NULL DEFAULT 0 CHECK (activity_points >= 0),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_guild_members_guild ON public.guild_members (guild_id, role, activity_points DESC);

CREATE TABLE IF NOT EXISTS public.guild_join_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (guild_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_guild_join_requests_lookup ON public.guild_join_requests (guild_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.guild_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  invited_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  invited_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (guild_id, invited_user_id)
);

CREATE INDEX IF NOT EXISTS idx_guild_invites_target ON public.guild_invites (invited_user_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.guild_activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id uuid NOT NULL REFERENCES public.guilds(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  match_id text NOT NULL,
  game_mode text NOT NULL DEFAULT 'quick_match',
  won boolean NOT NULL DEFAULT false,
  points_delta integer NOT NULL DEFAULT 0 CHECK (points_delta >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (guild_id, match_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_guild_activity_logs_guild ON public.guild_activity_logs (guild_id, created_at DESC);

ALTER TABLE public.guilds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guild_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guild_join_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guild_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guild_activity_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can view guilds" ON public.guilds;
CREATE POLICY "Authenticated users can view guilds"
  ON public.guilds FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Authenticated users can view guild_members" ON public.guild_members;
CREATE POLICY "Authenticated users can view guild_members"
  ON public.guild_members FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Members/managers can view relevant join requests" ON public.guild_join_requests;
CREATE POLICY "Members/managers can view relevant join requests"
  ON public.guild_join_requests FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.guild_members gm
      WHERE gm.guild_id = guild_join_requests.guild_id
        AND gm.user_id = auth.uid()
        AND gm.role IN ('leader', 'acting_leader', 'admin')
    )
  );

DROP POLICY IF EXISTS "Users and managers can view relevant guild invites" ON public.guild_invites;
CREATE POLICY "Users and managers can view relevant guild invites"
  ON public.guild_invites FOR SELECT
  TO authenticated
  USING (
    invited_user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.guild_members gm
      WHERE gm.guild_id = guild_invites.guild_id
        AND gm.user_id = auth.uid()
        AND gm.role IN ('leader', 'acting_leader', 'admin')
    )
  );

DROP POLICY IF EXISTS "Authenticated users can view guild activity logs" ON public.guild_activity_logs;
CREATE POLICY "Authenticated users can view guild activity logs"
  ON public.guild_activity_logs FOR SELECT
  TO authenticated
  USING (true);

GRANT SELECT ON public.guilds TO authenticated;
GRANT SELECT ON public.guild_members TO authenticated;
GRANT SELECT ON public.guild_join_requests TO authenticated;
GRANT SELECT ON public.guild_invites TO authenticated;
GRANT SELECT ON public.guild_activity_logs TO authenticated;

-- 5. Helper: Generate Unique 9-Digit Numeric Guild Code
CREATE OR REPLACE FUNCTION public.zenn_generate_guild_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code text;
  v_try integer := 0;
BEGIN
  WHILE v_try < 30 LOOP
    v_try := v_try + 1;
    v_code := (100000000 + floor(random() * 899999999)::bigint)::text;
    IF NOT EXISTS (SELECT 1 FROM public.guilds WHERE guild_code = v_code) THEN
      RETURN v_code;
    END IF;
  END LOOP;
  RETURN lpad((floor(random() * 899999999 + 100000000))::bigint::text, 9, '0');
END;
$$;

-- 6. Real Match Activity & XP Trigger (Strictly Tied to Completed match_results Rows)
CREATE OR REPLACE FUNCTION public.zenn_handle_match_result_guild_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_xp_gain integer;
  v_new_xp integer;
  v_new_level integer;
  v_guild_id uuid;
  v_guild_pts integer;
  v_match_ref text;
  v_ins_count integer := 0;
BEGIN
  v_xp_gain := CASE WHEN NEW.won THEN 65 ELSE 25 END;

  PERFORM set_config('zenn.bypass_guard', '1', true);

  UPDATE public.profiles
    SET xp = COALESCE(xp, 0) + v_xp_gain,
        level = GREATEST(1, 1 + FLOOR((COALESCE(xp, 0) + v_xp_gain) / 150.0)::integer)
  WHERE user_id = NEW.player_id
  RETURNING xp, level INTO v_new_xp, v_new_level;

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

DROP TRIGGER IF EXISTS trg_zenn_match_result_guild_activity ON public.match_results;
CREATE TRIGGER trg_zenn_match_result_guild_activity
  AFTER INSERT ON public.match_results
  FOR EACH ROW
  EXECUTE FUNCTION public.zenn_handle_match_result_guild_activity();

-- 7. Guild Detail & Search RPCs
CREATE OR REPLACE FUNCTION public.get_guild_detail(p_guild_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_guild public.guilds%ROWTYPE;
  v_my_role text;
  v_member_count integer := 0;
  v_online_count integer := 0;
  v_members jsonb := '[]'::jsonb;
  v_requests jsonb := '[]'::jsonb;
  v_logs jsonb := '[]'::jsonb;
  v_leader_name text := 'Leader';
  v_has_pending boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT * INTO v_guild FROM public.guilds WHERE id = p_guild_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'GUILD_NOT_FOUND', 'error', 'Guild not found');
  END IF;

  SELECT role INTO v_my_role
  FROM public.guild_members
  WHERE guild_id = p_guild_id AND user_id = v_uid;

  IF v_my_role IS NOT NULL THEN
    UPDATE public.guild_members
      SET last_seen_at = now()
    WHERE guild_id = p_guild_id AND user_id = v_uid;
  END IF;

  SELECT COUNT(*)::integer,
         COUNT(*) FILTER (WHERE last_seen_at >= now() - interval '10 minutes')::integer
  INTO v_member_count, v_online_count
  FROM public.guild_members
  WHERE guild_id = p_guild_id;

  SELECT COALESCE(display_name, 'Leader') INTO v_leader_name
  FROM public.profiles
  WHERE user_id = v_guild.leader_id;

  SELECT EXISTS (
    SELECT 1 FROM public.guild_join_requests
    WHERE guild_id = p_guild_id AND user_id = v_uid AND status = 'pending'
  ) INTO v_has_pending;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'user_id', gm.user_id,
      'player_id', COALESCE(p.player_id, ''),
      'display_name', COALESCE(p.display_name, 'Player'),
      'avatar_url', COALESCE(p.avatar_url, ''),
      'equipped_avatar', COALESCE(p.equipped_avatar, 'avatar_ace'),
      'equipped_frame', COALESCE(p.equipped_frame, 'frame_bronze'),
      'active_background', COALESCE(p.active_background, 'bg_starter'),
      'level', GREATEST(1, COALESCE(p.level, 1)),
      'rank_points', COALESCE(p.rank_points, 0),
      'likes_count', COALESCE(p.likes_count, 0),
      'liked_by_me', EXISTS (
        SELECT 1 FROM public.player_likes pl
        WHERE pl.liker_id = v_uid AND pl.target_id = gm.user_id
      ),
      'role', gm.role,
      'activity_points', gm.activity_points,
      'online', (gm.last_seen_at >= now() - interval '10 minutes'),
      'joined_at', gm.joined_at
    )
    ORDER BY
      CASE gm.role WHEN 'leader' THEN 0 WHEN 'acting_leader' THEN 1 WHEN 'admin' THEN 2 ELSE 3 END,
      gm.activity_points DESC,
      gm.joined_at ASC
  ), '[]'::jsonb)
  INTO v_members
  FROM public.guild_members gm
  LEFT JOIN public.profiles p ON p.user_id = gm.user_id
  WHERE gm.guild_id = p_guild_id;

  IF v_my_role IN ('leader', 'acting_leader', 'admin') THEN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', req.id,
        'guild_id', req.guild_id,
        'user_id', req.user_id,
        'player_id', COALESCE(p.player_id, ''),
        'display_name', COALESCE(p.display_name, 'Player'),
        'avatar_url', COALESCE(p.avatar_url, ''),
        'equipped_avatar', COALESCE(p.equipped_avatar, 'avatar_ace'),
        'equipped_frame', COALESCE(p.equipped_frame, 'frame_bronze'),
        'level', GREATEST(1, COALESCE(p.level, 1)),
        'rank_points', COALESCE(p.rank_points, 0),
        'status', req.status,
        'created_at', req.created_at
      )
      ORDER BY req.created_at ASC
    ), '[]'::jsonb)
    INTO v_requests
    FROM public.guild_join_requests req
    LEFT JOIN public.profiles p ON p.user_id = req.user_id
    WHERE req.guild_id = p_guild_id AND req.status = 'pending';
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', al.id,
      'guild_id', al.guild_id,
      'user_id', al.user_id,
      'display_name', COALESCE(p.display_name, 'Player'),
      'match_id', al.match_id,
      'game_mode', al.game_mode,
      'won', al.won,
      'points_delta', al.points_delta,
      'created_at', al.created_at
    )
    ORDER BY al.created_at DESC
  ), '[]'::jsonb)
  INTO v_logs
  FROM (
    SELECT * FROM public.guild_activity_logs
    WHERE guild_id = p_guild_id
    ORDER BY created_at DESC
    LIMIT 30
  ) al
  LEFT JOIN public.profiles p ON p.user_id = al.user_id;

  RETURN jsonb_build_object(
    'ok', true,
    'guild', jsonb_build_object(
      'id', v_guild.id,
      'guild_code', v_guild.guild_code,
      'name', v_guild.name,
      'tag', v_guild.tag,
      'emblem_id', v_guild.emblem_id,
      'slogan', v_guild.slogan,
      'location', v_guild.location,
      'guild_type', v_guild.guild_type,
      'acceptance_mode', v_guild.acceptance_mode,
      'min_level', v_guild.min_level,
      'min_tier', v_guild.min_tier,
      'leader_id', v_guild.leader_id,
      'leader_name', v_leader_name,
      'capacity', v_guild.capacity,
      'member_count', v_member_count,
      'online_count', v_online_count,
      'activity_points', v_guild.activity_points,
      'has_pending_request', v_has_pending,
      'created_at', v_guild.created_at,
      'updated_at', v_guild.updated_at,
      'members', v_members,
      'pending_requests', v_requests,
      'activity_logs', v_logs
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_my_guild_state()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_likes integer := 0;
  v_guild_id uuid;
  v_my_role text;
  v_guild_detail jsonb := NULL;
  v_invites jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT COALESCE(likes_count, 0) INTO v_likes
  FROM public.profiles
  WHERE user_id = v_uid;

  SELECT guild_id, role INTO v_guild_id, v_my_role
  FROM public.guild_members
  WHERE user_id = v_uid;

  IF v_guild_id IS NOT NULL THEN
    v_guild_detail := (public.get_guild_detail(v_guild_id))->'guild';
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', inv.id,
      'guild_id', inv.guild_id,
      'guild_code', g.guild_code,
      'guild_name', g.name,
      'guild_tag', g.tag,
      'emblem_id', g.emblem_id,
      'guild_type', g.guild_type,
      'invited_by_name', COALESCE(p.display_name, 'Leader'),
      'member_count', (SELECT COUNT(*)::integer FROM public.guild_members gm2 WHERE gm2.guild_id = g.id),
      'capacity', g.capacity,
      'status', inv.status,
      'created_at', inv.created_at
    )
    ORDER BY inv.created_at DESC
  ), '[]'::jsonb)
  INTO v_invites
  FROM public.guild_invites inv
  JOIN public.guilds g ON g.id = inv.guild_id
  LEFT JOIN public.profiles p ON p.user_id = inv.invited_by
  WHERE inv.invited_user_id = v_uid AND inv.status = 'pending';

  RETURN jsonb_build_object(
    'ok', true,
    'likes_count', v_likes,
    'my_role', v_my_role,
    'guild', v_guild_detail,
    'incoming_invites', v_invites
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.search_guilds(
  p_query text DEFAULT '',
  p_type text DEFAULT 'all',
  p_acceptance text DEFAULT 'all',
  p_only_open boolean DEFAULT false,
  p_limit integer DEFAULT 30
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_q text := trim(COALESCE(p_query, ''));
  v_q_digits text := regexp_replace(trim(COALESCE(p_query, '')), '[^0-9]', '', 'g');
  v_lim integer := GREATEST(1, LEAST(60, COALESCE(p_limit, 30)));
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_items
  FROM (
    SELECT jsonb_build_object(
      'id', g.id,
      'guild_code', g.guild_code,
      'name', g.name,
      'tag', g.tag,
      'emblem_id', g.emblem_id,
      'slogan', g.slogan,
      'location', g.location,
      'guild_type', g.guild_type,
      'acceptance_mode', g.acceptance_mode,
      'min_level', g.min_level,
      'min_tier', g.min_tier,
      'leader_id', g.leader_id,
      'leader_name', COALESCE(lp.display_name, 'Leader'),
      'capacity', g.capacity,
      'member_count', mc.cnt,
      'online_count', mc.online_cnt,
      'activity_points', g.activity_points,
      'has_pending_request', EXISTS (
        SELECT 1 FROM public.guild_join_requests r
        WHERE r.guild_id = g.id AND r.user_id = v_uid AND r.status = 'pending'
      ),
      'created_at', g.created_at,
      'updated_at', g.updated_at
    ) AS row_obj
    FROM public.guilds g
    LEFT JOIN public.profiles lp ON lp.user_id = g.leader_id
    CROSS JOIN LATERAL (
      SELECT
        COUNT(*)::integer AS cnt,
        COUNT(*) FILTER (WHERE gm.last_seen_at >= now() - interval '10 minutes')::integer AS online_cnt
      FROM public.guild_members gm
      WHERE gm.guild_id = g.id
    ) mc
    WHERE (p_type = 'all' OR g.guild_type = p_type)
      AND (p_acceptance = 'all' OR g.acceptance_mode = p_acceptance)
      AND (NOT p_only_open OR mc.cnt < g.capacity)
      AND (
        v_q = ''
        OR g.name ILIKE '%' || v_q || '%'
        OR g.tag ILIKE '%' || v_q || '%'
        OR (v_q_digits <> '' AND g.guild_code ILIKE '%' || v_q_digits || '%')
      )
    ORDER BY g.activity_points DESC, mc.cnt DESC, g.created_at DESC
    LIMIT v_lim
  ) sub;

  RETURN jsonb_build_object('ok', true, 'guilds', v_items);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_guild_leaderboard(p_limit integer DEFAULT 25)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_lim integer := GREATEST(1, LEAST(50, COALESCE(p_limit, 25)));
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_items
  FROM (
    SELECT jsonb_build_object(
      'id', g.id,
      'guild_code', g.guild_code,
      'name', g.name,
      'tag', g.tag,
      'emblem_id', g.emblem_id,
      'slogan', g.slogan,
      'location', g.location,
      'guild_type', g.guild_type,
      'acceptance_mode', g.acceptance_mode,
      'min_level', g.min_level,
      'min_tier', g.min_tier,
      'leader_id', g.leader_id,
      'leader_name', COALESCE(lp.display_name, 'Leader'),
      'capacity', g.capacity,
      'member_count', (SELECT COUNT(*)::integer FROM public.guild_members gm WHERE gm.guild_id = g.id),
      'activity_points', g.activity_points,
      'created_at', g.created_at,
      'updated_at', g.updated_at
    ) AS row_obj
    FROM public.guilds g
    LEFT JOIN public.profiles lp ON lp.user_id = g.leader_id
    ORDER BY g.activity_points DESC, g.created_at ASC
    LIMIT v_lim
  ) sub;

  RETURN jsonb_build_object('ok', true, 'guilds', v_items);
END;
$$;

-- 8. Atomic Create Guild RPC (5,000 Coins ONLY, Starts at 5 Slots)
CREATE OR REPLACE FUNCTION public.create_guild(
  p_name text,
  p_tag text,
  p_emblem_id text DEFAULT 'emblem_lion_sovereign',
  p_slogan text DEFAULT 'Welcome to the table!',
  p_location text DEFAULT 'Indonesia',
  p_guild_type text DEFAULT 'competitive',
  p_acceptance_mode text DEFAULT 'auto',
  p_min_level integer DEFAULT 1,
  p_min_tier text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_name text := regexp_replace(trim(COALESCE(p_name, '')), '\s+', ' ', 'g');
  v_tag text := left(upper(regexp_replace(COALESCE(p_tag, ''), '[^A-Za-z0-9]', '', 'g')), 4);
  v_slogan text := left(regexp_replace(trim(COALESCE(p_slogan, '')), '\s+', ' ', 'g'), 120);
  v_location text := left(regexp_replace(trim(COALESCE(p_location, 'Indonesia')), '\s+', ' ', 'g'), 48);
  v_type text := CASE WHEN p_guild_type = 'casual' THEN 'casual' ELSE 'competitive' END;
  v_accept text := CASE WHEN p_acceptance_mode = 'manual' THEN 'manual' ELSE 'auto' END;
  v_min_level integer := GREATEST(1, LEAST(100, COALESCE(p_min_level, 1)));
  v_min_tier text := CASE
    WHEN p_min_tier IN ('Silver', 'Gold', 'Platinum', 'Diamond', 'Master', 'Grandmaster') THEN p_min_tier
    ELSE NULL
  END;
  v_cost integer := 5000;
  v_coins integer := 0;
  v_new_coins integer := 0;
  v_guild_code text;
  v_guild public.guilds%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  IF EXISTS (SELECT 1 FROM public.guild_members WHERE user_id = v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_IN_GUILD', 'error', 'You are already in a guild.');
  END IF;

  IF char_length(v_name) < 3 OR char_length(v_name) > 12 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_NAME', 'error', 'Guild name must be 3 to 12 characters.');
  END IF;

  IF char_length(v_tag) < 1 OR char_length(v_tag) > 4 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_TAG', 'error', 'Guild tag must be 1 to 4 alphanumeric characters.');
  END IF;

  IF EXISTS (SELECT 1 FROM public.guilds WHERE lower(name) = lower(v_name)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NAME_TAKEN', 'error', 'This guild name is already taken.');
  END IF;

  INSERT INTO public.player_wallets (user_id, coins)
  VALUES (v_uid, 15000)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(coins, 0) INTO v_coins
  FROM public.player_wallets
  WHERE user_id = v_uid
  FOR UPDATE;

  IF v_coins < v_cost THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INSUFFICIENT_COINS',
      'coins', v_coins,
      'error', 'Insufficient coins. Creating a guild costs 5,000 coins.'
    );
  END IF;

  v_new_coins := v_coins - v_cost;
  UPDATE public.player_wallets
    SET coins = v_new_coins,
        updated_at = now()
  WHERE user_id = v_uid;

  v_guild_code := public.zenn_generate_guild_code();
  IF v_slogan = '' THEN
    v_slogan := 'Welcome to the table!';
  END IF;
  IF v_location = '' THEN
    v_location := 'Indonesia';
  END IF;

  INSERT INTO public.guilds (
    guild_code, name, tag, emblem_id, slogan, location,
    guild_type, acceptance_mode, min_level, min_tier,
    leader_id, capacity, activity_points
  )
  VALUES (
    v_guild_code, v_name, v_tag, COALESCE(NULLIF(p_emblem_id, ''), 'emblem_lion_sovereign'),
    v_slogan, v_location, v_type, v_accept, v_min_level, v_min_tier,
    v_uid, 5, 0
  )
  RETURNING * INTO v_guild;

  INSERT INTO public.guild_members (guild_id, user_id, role, activity_points, last_seen_at)
  VALUES (v_guild.id, v_uid, 'leader', 0, now());

  DELETE FROM public.guild_join_requests WHERE user_id = v_uid;
  UPDATE public.guild_invites SET status = 'declined', updated_at = now()
  WHERE invited_user_id = v_uid AND status = 'pending';

  RETURN jsonb_build_object(
    'ok', true,
    'coins', v_new_coins,
    'coins_spent', v_cost,
    'guild_id', v_guild.id,
    'guild', (public.get_guild_detail(v_guild.id))->'guild'
  );
END;
$$;

-- 9. Atomic Upgrade Capacity RPC (5 -> 10 for 25,000, 10 -> 15 for 25,000, Hard Max 15)
CREATE OR REPLACE FUNCTION public.upgrade_guild_capacity(p_guild_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_guild public.guilds%ROWTYPE;
  v_role text;
  v_next_cap integer;
  v_cost integer := 25000;
  v_coins integer := 0;
  v_new_coins integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT * INTO v_guild FROM public.guilds WHERE id = p_guild_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'GUILD_NOT_FOUND', 'error', 'Guild not found');
  END IF;

  SELECT role INTO v_role FROM public.guild_members WHERE guild_id = p_guild_id AND user_id = v_uid;
  IF v_role IS DISTINCT FROM 'leader' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', 'Only the Guild Leader can upgrade capacity.');
  END IF;

  IF v_guild.capacity >= 15 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MAX_CAPACITY_REACHED', 'error', 'Guild is already at maximum capacity (15 members).');
  ELSIF v_guild.capacity = 5 THEN
    v_next_cap := 10;
  ELSIF v_guild.capacity = 10 THEN
    v_next_cap := 15;
  ELSE
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_CAPACITY', 'error', 'Unsupported capacity step.');
  END IF;

  SELECT COALESCE(coins, 0) INTO v_coins
  FROM public.player_wallets
  WHERE user_id = v_uid
  FOR UPDATE;

  IF v_coins < v_cost THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INSUFFICIENT_COINS',
      'coins', v_coins,
      'error', 'Upgrading capacity costs 25,000 coins.'
    );
  END IF;

  v_new_coins := v_coins - v_cost;
  UPDATE public.player_wallets
    SET coins = v_new_coins,
        updated_at = now()
  WHERE user_id = v_uid;

  UPDATE public.guilds
    SET capacity = v_next_cap,
        updated_at = now()
  WHERE id = p_guild_id;

  RETURN jsonb_build_object(
    'ok', true,
    'coins', v_new_coins,
    'coins_spent', v_cost,
    'capacity', v_next_cap,
    'guild', (public.get_guild_detail(p_guild_id))->'guild'
  );
END;
$$;

-- 10. Join / Apply to Guild RPC
CREATE OR REPLACE FUNCTION public.join_guild(p_guild_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_guild public.guilds%ROWTYPE;
  v_prof public.profiles%ROWTYPE;
  v_member_count integer := 0;
  v_player_tier text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  IF EXISTS (SELECT 1 FROM public.guild_members WHERE user_id = v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_IN_GUILD', 'error', 'You are already a member of a guild.');
  END IF;

  SELECT * INTO v_guild FROM public.guilds WHERE id = p_guild_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'GUILD_NOT_FOUND', 'error', 'Guild not found');
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE user_id = v_uid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'PROFILE_NOT_FOUND', 'error', 'Player profile not found');
  END IF;

  SELECT COUNT(*)::integer INTO v_member_count FROM public.guild_members WHERE guild_id = p_guild_id;
  IF v_member_count >= v_guild.capacity OR v_member_count >= 15 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'GUILD_FULL', 'error', 'Guild capacity is already full.');
  END IF;

  IF GREATEST(1, COALESCE(v_prof.level, 1)) < v_guild.min_level THEN
    RETURN jsonb_build_object('ok', false, 'code', 'LEVEL_TOO_LOW', 'error', 'Your player level does not meet this guild requirement.');
  END IF;

  IF v_guild.min_tier IS NOT NULL THEN
    SELECT tier INTO v_player_tier FROM public.zenn_rank_info_for_points(COALESCE(v_prof.rank_points, 0));
    IF public.zenn_tier_index(v_player_tier) < public.zenn_tier_index(v_guild.min_tier) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'RANK_TOO_LOW', 'error', 'Your Ranked tier does not meet this guild requirement.');
    END IF;
  END IF;

  IF v_guild.acceptance_mode = 'auto' THEN
    INSERT INTO public.guild_members (guild_id, user_id, role, activity_points, last_seen_at)
    VALUES (p_guild_id, v_uid, 'member', 0, now());

    DELETE FROM public.guild_join_requests WHERE user_id = v_uid;
    UPDATE public.guild_invites SET status = 'declined', updated_at = now()
    WHERE invited_user_id = v_uid AND status = 'pending';

    RETURN jsonb_build_object(
      'ok', true,
      'joined', true,
      'pending', false,
      'guild', (public.get_guild_detail(p_guild_id))->'guild'
    );
  ELSE
    INSERT INTO public.guild_join_requests (guild_id, user_id, status, reviewed_by, updated_at)
    VALUES (p_guild_id, v_uid, 'pending', NULL, now())
    ON CONFLICT (guild_id, user_id) DO UPDATE
      SET status = 'pending',
          reviewed_by = NULL,
          updated_at = now();

    RETURN jsonb_build_object(
      'ok', true,
      'joined', false,
      'pending', true
    );
  END IF;
END;
$$;

-- 11. Approve / Reject Guild Join Request RPC
CREATE OR REPLACE FUNCTION public.review_guild_request(p_request_id uuid, p_approve boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_req public.guild_join_requests%ROWTYPE;
  v_guild public.guilds%ROWTYPE;
  v_role text;
  v_member_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT * INTO v_req FROM public.guild_join_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND OR v_req.status <> 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'REQUEST_NOT_FOUND', 'error', 'Join request is no longer pending.');
  END IF;

  SELECT * INTO v_guild FROM public.guilds WHERE id = v_req.guild_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'GUILD_NOT_FOUND', 'error', 'Guild not found');
  END IF;

  SELECT role INTO v_role FROM public.guild_members WHERE guild_id = v_guild.id AND user_id = v_uid;
  IF v_role NOT IN ('leader', 'acting_leader', 'admin') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', 'Only Leader, Acting Leader, or Admin can review join requests.');
  END IF;

  IF NOT p_approve THEN
    UPDATE public.guild_join_requests
      SET status = 'rejected',
          reviewed_by = v_uid,
          updated_at = now()
    WHERE id = p_request_id;
    RETURN jsonb_build_object('ok', true, 'approved', false, 'guild', (public.get_guild_detail(v_guild.id))->'guild');
  END IF;

  IF EXISTS (SELECT 1 FROM public.guild_members WHERE user_id = v_req.user_id) THEN
    UPDATE public.guild_join_requests
      SET status = 'rejected',
          reviewed_by = v_uid,
          updated_at = now()
    WHERE id = p_request_id;
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_IN_GUILD', 'error', 'Player has already joined another guild.');
  END IF;

  SELECT COUNT(*)::integer INTO v_member_count FROM public.guild_members WHERE guild_id = v_guild.id;
  IF v_member_count >= v_guild.capacity OR v_member_count >= 15 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'GUILD_FULL', 'error', 'Guild capacity is already full. Upgrade slots first.');
  END IF;

  INSERT INTO public.guild_members (guild_id, user_id, role, activity_points, last_seen_at)
  VALUES (v_guild.id, v_req.user_id, 'member', 0, now());

  UPDATE public.guild_join_requests
    SET status = 'accepted',
        reviewed_by = v_uid,
        updated_at = now()
  WHERE id = p_request_id;

  DELETE FROM public.guild_join_requests WHERE user_id = v_req.user_id AND id <> p_request_id;

  RETURN jsonb_build_object('ok', true, 'approved', true, 'guild', (public.get_guild_detail(v_guild.id))->'guild');
END;
$$;

-- 12. Invite Player & Respond to Guild Invite RPCs
CREATE OR REPLACE FUNCTION public.invite_to_guild(p_guild_id uuid, p_target_player_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_guild public.guilds%ROWTYPE;
  v_role text;
  v_digits text := regexp_replace(COALESCE(p_target_player_id, ''), '[^0-9]', '', 'g');
  v_target_uid uuid;
  v_member_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT * INTO v_guild FROM public.guilds WHERE id = p_guild_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'GUILD_NOT_FOUND', 'error', 'Guild not found');
  END IF;

  SELECT role INTO v_role FROM public.guild_members WHERE guild_id = p_guild_id AND user_id = v_uid;
  IF v_role NOT IN ('leader', 'acting_leader', 'admin') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', 'Only managers can invite players.');
  END IF;

  SELECT COUNT(*)::integer INTO v_member_count FROM public.guild_members WHERE guild_id = p_guild_id;
  IF v_member_count >= v_guild.capacity OR v_member_count >= 15 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'GUILD_FULL', 'error', 'Guild slots are full.');
  END IF;

  IF length(v_digits) <> 9 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_PLAYER_ID', 'error', 'Enter a valid 9-digit Player ID.');
  END IF;

  SELECT user_id INTO v_target_uid
  FROM public.profiles
  WHERE regexp_replace(COALESCE(player_id, ''), '[^0-9]', '', 'g') = v_digits
  LIMIT 1;

  IF v_target_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'PLAYER_NOT_FOUND', 'error', 'Player ID not found.');
  END IF;

  IF EXISTS (SELECT 1 FROM public.guild_members WHERE user_id = v_target_uid) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_IN_GUILD', 'error', 'This player is already in a guild.');
  END IF;

  INSERT INTO public.guild_invites (guild_id, invited_user_id, invited_by, status, updated_at)
  VALUES (p_guild_id, v_target_uid, v_uid, 'pending', now())
  ON CONFLICT (guild_id, invited_user_id) DO UPDATE
    SET status = 'pending',
        invited_by = v_uid,
        updated_at = now();

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_guild_invite(p_invite_id uuid, p_accept boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_inv public.guild_invites%ROWTYPE;
  v_guild public.guilds%ROWTYPE;
  v_member_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT * INTO v_inv FROM public.guild_invites WHERE id = p_invite_id AND invited_user_id = v_uid FOR UPDATE;
  IF NOT FOUND OR v_inv.status <> 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVITE_NOT_FOUND', 'error', 'Invite is no longer pending.');
  END IF;

  IF NOT p_accept THEN
    UPDATE public.guild_invites SET status = 'declined', updated_at = now() WHERE id = p_invite_id;
    RETURN jsonb_build_object('ok', true, 'accepted', false);
  END IF;

  IF EXISTS (SELECT 1 FROM public.guild_members WHERE user_id = v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_IN_GUILD', 'error', 'You are already in a guild.');
  END IF;

  SELECT * INTO v_guild FROM public.guilds WHERE id = v_inv.guild_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'GUILD_NOT_FOUND', 'error', 'Guild no longer exists.');
  END IF;

  SELECT COUNT(*)::integer INTO v_member_count FROM public.guild_members WHERE guild_id = v_guild.id;
  IF v_member_count >= v_guild.capacity OR v_member_count >= 15 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'GUILD_FULL', 'error', 'This guild is already full.');
  END IF;

  INSERT INTO public.guild_members (guild_id, user_id, role, activity_points, last_seen_at)
  VALUES (v_guild.id, v_uid, 'member', 0, now());

  UPDATE public.guild_invites SET status = 'accepted', updated_at = now() WHERE id = p_invite_id;
  DELETE FROM public.guild_join_requests WHERE user_id = v_uid;

  RETURN jsonb_build_object('ok', true, 'accepted', true, 'guild', (public.get_guild_detail(v_guild.id))->'guild');
END;
$$;

-- 13. Role Management, Acting Leader, Transfer Ownership & Kick RPC
CREATE OR REPLACE FUNCTION public.manage_guild_member(
  p_guild_id uuid,
  p_target_user_id uuid,
  p_action text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_guild public.guilds%ROWTYPE;
  v_actor_role text;
  v_target_role text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  IF v_uid = p_target_user_id THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_TARGET', 'error', 'Cannot perform this action on yourself.');
  END IF;

  SELECT * INTO v_guild FROM public.guilds WHERE id = p_guild_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'GUILD_NOT_FOUND', 'error', 'Guild not found');
  END IF;

  SELECT role INTO v_actor_role FROM public.guild_members WHERE guild_id = p_guild_id AND user_id = v_uid;
  SELECT role INTO v_target_role FROM public.guild_members WHERE guild_id = p_guild_id AND user_id = p_target_user_id;

  IF v_actor_role IS NULL OR v_target_role IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MEMBER_NOT_FOUND', 'error', 'Guild member not found.');
  END IF;

  IF v_target_role = 'leader' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'PROTECTED_LEADER', 'error', 'Cannot demote or kick the Guild Leader.');
  END IF;

  IF p_action = 'promote_admin' THEN
    IF v_actor_role NOT IN ('leader', 'acting_leader') OR v_target_role <> 'member' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', 'Cannot promote this member.');
    END IF;
    UPDATE public.guild_members SET role = 'admin' WHERE guild_id = p_guild_id AND user_id = p_target_user_id;

  ELSIF p_action = 'demote_member' THEN
    IF v_actor_role NOT IN ('leader', 'acting_leader') OR v_target_role <> 'admin' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', 'Cannot demote this member.');
    END IF;
    UPDATE public.guild_members SET role = 'member' WHERE guild_id = p_guild_id AND user_id = p_target_user_id;

  ELSIF p_action = 'set_acting_leader' THEN
    IF v_actor_role <> 'leader' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', 'Only the Guild Leader can appoint an Acting Leader.');
    END IF;
    UPDATE public.guild_members SET role = 'admin'
    WHERE guild_id = p_guild_id AND role = 'acting_leader' AND user_id <> p_target_user_id;

    UPDATE public.guild_members SET role = 'acting_leader'
    WHERE guild_id = p_guild_id AND user_id = p_target_user_id;

  ELSIF p_action = 'clear_acting_leader' THEN
    IF v_actor_role <> 'leader' OR v_target_role <> 'acting_leader' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', 'Only the Guild Leader can revoke Acting Leader status.');
    END IF;
    UPDATE public.guild_members SET role = 'admin'
    WHERE guild_id = p_guild_id AND user_id = p_target_user_id;

  ELSIF p_action = 'transfer_ownership' THEN
    IF v_actor_role <> 'leader' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', 'Only the Guild Leader can transfer ownership.');
    END IF;
    -- Atomically swap so guild NEVER has 0 or 2 Leaders
    UPDATE public.guilds SET leader_id = p_target_user_id, updated_at = now() WHERE id = p_guild_id;
    UPDATE public.guild_members SET role = 'admin' WHERE guild_id = p_guild_id AND user_id = v_uid;
    UPDATE public.guild_members SET role = 'leader' WHERE guild_id = p_guild_id AND user_id = p_target_user_id;

  ELSIF p_action = 'kick' THEN
    IF NOT (
      v_actor_role = 'leader'
      OR (v_actor_role = 'acting_leader' AND v_target_role IN ('admin', 'member'))
      OR (v_actor_role = 'admin' AND v_target_role = 'member')
    ) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', 'Insufficient permission to kick this member.');
    END IF;
    DELETE FROM public.guild_members WHERE guild_id = p_guild_id AND user_id = p_target_user_id;

  ELSE
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_ACTION', 'error', 'Invalid management action.');
  END IF;

  RETURN jsonb_build_object('ok', true, 'guild', (public.get_guild_detail(p_guild_id))->'guild');
END;
$$;

-- 14. Leave & Disband Guild RPCs
CREATE OR REPLACE FUNCTION public.leave_guild(p_guild_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT role INTO v_role FROM public.guild_members WHERE guild_id = p_guild_id AND user_id = v_uid FOR UPDATE;
  IF v_role IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_A_MEMBER', 'error', 'You are not a member of this guild.');
  END IF;

  IF v_role = 'leader' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'LEADER_CANNOT_LEAVE',
      'error', 'Leader must transfer ownership or disband the guild instead.'
    );
  END IF;

  DELETE FROM public.guild_members WHERE guild_id = p_guild_id AND user_id = v_uid;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.disband_guild(p_guild_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT role INTO v_role FROM public.guild_members WHERE guild_id = p_guild_id AND user_id = v_uid FOR UPDATE;
  IF v_role IS DISTINCT FROM 'leader' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', 'Only the Guild Leader can disband the guild.');
  END IF;

  DELETE FROM public.guilds WHERE id = p_guild_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- 15. Server-Validated Player Likes RPC (1 Like per Liker -> Target Pair)
CREATE OR REPLACE FUNCTION public.like_player(p_target_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_inserted integer := 0;
  v_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  IF p_target_user_id IS NULL OR p_target_user_id = v_uid THEN
    RETURN jsonb_build_object('ok', false, 'code', 'CANNOT_LIKE_SELF', 'error', 'You cannot like your own profile.');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE user_id = p_target_user_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'PLAYER_NOT_FOUND', 'error', 'Target player not found.');
  END IF;

  INSERT INTO public.player_likes (liker_id, target_id)
  VALUES (v_uid, p_target_user_id)
  ON CONFLICT (liker_id, target_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  SELECT COUNT(*)::integer INTO v_count
  FROM public.player_likes
  WHERE target_id = p_target_user_id;

  PERFORM set_config('zenn.bypass_guard', '1', true);
  UPDATE public.profiles
    SET likes_count = v_count
  WHERE user_id = p_target_user_id;

  RETURN jsonb_build_object(
    'ok', true,
    'already_liked', (v_inserted = 0),
    'likes_count', v_count,
    'target_user_id', p_target_user_id
  );
END;
$$;

-- 16. Grants
GRANT EXECUTE ON FUNCTION public.get_guild_detail(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_guild_state() TO authenticated;
GRANT EXECUTE ON FUNCTION public.search_guilds(text, text, text, boolean, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_guild_leaderboard(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_guild(text, text, text, text, text, text, text, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upgrade_guild_capacity(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_guild(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_guild_request(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.invite_to_guild(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.respond_guild_invite(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.manage_guild_member(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_guild(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.disband_guild(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.like_player(uuid) TO authenticated;
