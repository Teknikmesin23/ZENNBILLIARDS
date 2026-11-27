-- ============================================================================
-- ZENN BILLIARD — Initial Supabase PostgreSQL Migration
-- Covers: profiles, 9-digit Player ID, coins, stats, user_settings, shop_items,
--         coin_transactions, friendships, rooms, room_invites, matches,
--         match_history, Storage avatars bucket, Realtime, and strict RLS.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Shop Items Catalog (Authoritative Server/DB Pricing & Ownership Validation)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.shop_items (
  id text PRIMARY KEY,
  category text NOT NULL CHECK (category IN ('cue', 'table', 'venue', 'avatar', 'frame', 'effect')),
  name text NOT NULL,
  price integer NOT NULL CHECK (price >= 0)
);

INSERT INTO public.shop_items (id, category, name, price) VALUES
  -- Cues
  ('cue_basic', 'cue', 'Basic Cue', 0),
  ('cue_wooden', 'cue', 'Wooden Cue', 250),
  ('cue_premium', 'cue', 'Premium Cue', 600),
  ('cue_emerald_elite', 'cue', 'Emerald Elite', 950),
  ('cue_gold', 'cue', 'Gold Cue', 1200),
  ('cue_royal_gold', 'cue', 'Royal Gold', 1550),
  ('cue_carbon', 'cue', 'Carbon Cue', 1800),
  ('cue_carbon_precision', 'cue', 'Carbon Precision', 2250),
  ('cue_titanium_pro', 'cue', 'Titanium Pro', 2650),
  ('cue_legendary', 'cue', 'Legendary Cue', 3000),
  ('cue_sapphire_luxe', 'cue', 'Sapphire Luxe', 3600),
  -- Tables
  ('table_tournament_blue', 'table', 'Championship Blue', 0),
  ('table_sky_azure', 'table', 'Sky Azure Tour', 0),
  ('table_ruby_arena', 'table', 'Ruby Crimson Tour', 0),
  ('table_royal_emerald', 'table', 'Royal Emerald', 550),
  ('table_crimson_velvet', 'table', 'Crimson Parlour', 800),
  ('table_classic_walnut', 'table', 'Classic Walnut', 1100),
  ('table_obsidian_gold', 'table', 'Obsidian Gold', 1400),
  ('table_imperial_violet', 'table', 'Imperial Sapphire', 1800),
  ('table_pearl_marble', 'table', 'Pearl Marble', 2200),
  ('table_crystal_lounge', 'table', 'Crystal Lounge', 2800),
  -- Venues
  ('venue_billiard_cafe', 'venue', 'Premium Billiard Café', 0),
  ('venue_tropical_beach', 'venue', 'Tropical Beach Lounge', 900),
  ('venue_rooftop_sunset', 'venue', 'Rooftop Sunset', 1350),
  ('venue_classic_club', 'venue', 'Classic Club', 1650),
  ('venue_emerald_palace', 'venue', 'Emerald Palace', 2400),
  -- Avatars
  ('avatar_ace', 'avatar', 'Ace Striker', 0),
  ('avatar_royale', 'avatar', 'Lady Royale', 0),
  ('avatar_shark', 'avatar', 'Club Shark', 450),
  ('avatar_master', 'avatar', 'Grandmaster', 1100),
  -- Frames
  ('frame_bronze', 'frame', 'Classic Brass', 0),
  ('frame_silver_crest', 'frame', 'Silver Crest', 0),
  ('frame_royal_gold', 'frame', 'Royal Sovereign', 550),
  ('frame_platinum_prism', 'frame', 'Platinum Prism', 900),
  ('frame_diamond_halo', 'frame', 'Diamond Halo', 1350),
  ('frame_obsidian', 'frame', 'Crimson Crown', 1500),
  ('frame_master_sovereign', 'frame', 'Master Sovereign', 2200),
  -- Ball Effects
  ('effect_classic', 'effect', 'Classic Chalk', 0),
  ('effect_gold_spark', 'effect', 'Gilded Impact', 700),
  ('effect_sky_trail', 'effect', 'Azure & Gold Vapor', 1100)
ON CONFLICT (id) DO UPDATE
SET category = EXCLUDED.category,
    name = EXCLUDED.name,
    price = EXCLUDED.price;

-- ----------------------------------------------------------------------------
-- 2. Player Profiles (Public Gameplay Profile — NO Email Stored Here)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  uid text PRIMARY KEY DEFAULT (auth.uid())::text,
  player_id text NOT NULL UNIQUE CHECK (player_id ~ '^[0-9]{3}-[0-9]{3}-[0-9]{3}$'),
  username text NOT NULL CHECK (char_length(username) BETWEEN 2 AND 24),
  auth_provider text NOT NULL DEFAULT 'guest' CHECK (auth_provider IN ('google', 'email', 'guest')),
  location jsonb,
  avatar text NOT NULL DEFAULT 'avatar_ace',
  custom_avatar_url text NOT NULL DEFAULT '',
  frame text NOT NULL DEFAULT 'frame_bronze',
  equipped_cue text NOT NULL DEFAULT 'cue_basic',
  equipped_table text NOT NULL DEFAULT 'table_tournament_blue',
  equipped_venue text NOT NULL DEFAULT 'venue_billiard_cafe',
  equipped_effect text NOT NULL DEFAULT 'effect_classic',
  owned_items text[] NOT NULL DEFAULT ARRAY[
    'cue_basic',
    'table_tournament_blue',
    'table_sky_azure',
    'table_ruby_arena',
    'venue_billiard_cafe',
    'avatar_ace',
    'avatar_royale',
    'frame_bronze',
    'frame_silver_crest',
    'effect_classic'
  ]::text[],
  level integer NOT NULL DEFAULT 1 CHECK (level >= 1 AND level <= 500),
  xp integer NOT NULL DEFAULT 0 CHECK (xp >= 0),
  coins integer NOT NULL DEFAULT 15000 CHECK (coins >= 0),
  rating integer NOT NULL DEFAULT 1000 CHECK (rating >= 100),
  rank_points integer NOT NULL DEFAULT 0 CHECK (rank_points >= 0),
  highest_rank_points integer NOT NULL DEFAULT 0 CHECK (highest_rank_points >= 0),
  wins integer NOT NULL DEFAULT 0 CHECK (wins >= 0),
  losses integer NOT NULL DEFAULT 0 CHECK (losses >= 0),
  matches integer NOT NULL DEFAULT 0 CHECK (matches >= 0),
  stats jsonb NOT NULL DEFAULT '{
    "eightBall": {"matches": 0, "wins": 0, "losses": 0},
    "nineBall": {"matches": 0, "wins": 0, "losses": 0},
    "ranked": {"matches": 0, "wins": 0, "losses": 0},
    "vsPlayers": {"matches": 0, "wins": 0, "losses": 0},
    "vsBots": {"matches": 0, "wins": 0, "losses": 0}
  }'::jsonb,
  daily_streak integer NOT NULL DEFAULT 0 CHECK (daily_streak >= 0),
  last_daily_claim text NOT NULL DEFAULT '',
  online boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profiles_player_id ON public.profiles (player_id);
CREATE INDEX IF NOT EXISTS idx_profiles_leaderboard ON public.profiles (rank_points DESC, wins DESC, rating DESC);
CREATE INDEX IF NOT EXISTS idx_profiles_updated_at ON public.profiles (updated_at DESC);

-- Helper: Generate a unique 9-digit Player ID formatted as XXX-XXX-XXX
CREATE OR REPLACE FUNCTION public.generate_unique_player_id()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  candidate text;
  d1 text;
  d2 text;
  d3 text;
  attempt int := 0;
BEGIN
  WHILE attempt < 25 LOOP
    attempt := attempt + 1;
    d1 := lpad((floor(random() * 900 + 100))::int::text, 3, '0');
    d2 := lpad((floor(random() * 1000))::int::text, 3, '0');
    d3 := lpad((floor(random() * 1000))::int::text, 3, '0');
    candidate := d1 || '-' || d2 || '-' || d3;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE player_id = candidate) THEN
      RETURN candidate;
    END IF;
  END LOOP;
  RETURN lpad((floor(random() * 900 + 100))::int::text, 3, '0')
    || '-' || lpad((floor(random() * 1000))::int::text, 3, '0')
    || '-' || lpad((floor(random() * 1000))::int::text, 3, '0');
END;
$$;

-- Trigger: Enforce starter integrity on INSERT and lock sensitive economy/rank/stat columns on client UPDATE
CREATE OR REPLACE FUNCTION public.enforce_profile_security()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_free_items text[] := ARRAY[
    'cue_basic',
    'table_tournament_blue',
    'table_sky_azure',
    'table_ruby_arena',
    'venue_billiard_cafe',
    'avatar_ace',
    'avatar_royale',
    'frame_bronze',
    'frame_silver_crest',
    'effect_classic'
  ]::text[];
  v_allow_sensitive text := current_setting('app.allow_sensitive_profile_write', true);
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.role() = 'authenticated' AND COALESCE(v_allow_sensitive, 'false') <> 'true' THEN
      NEW.uid := (auth.uid())::text;
      NEW.coins := 15000;
      NEW.level := 1;
      NEW.xp := 0;
      NEW.rating := 1000;
      NEW.rank_points := 0;
      NEW.highest_rank_points := 0;
      NEW.wins := 0;
      NEW.losses := 0;
      NEW.matches := 0;
      NEW.daily_streak := 0;
      NEW.last_daily_claim := '';
      NEW.owned_items := v_free_items;
      NEW.equipped_cue := 'cue_basic';
      NEW.equipped_table := 'table_tournament_blue';
      NEW.equipped_venue := 'venue_billiard_cafe';
      NEW.equipped_effect := 'effect_classic';
      NEW.avatar := 'avatar_ace';
      NEW.frame := 'frame_bronze';
      NEW.stats := '{
        "eightBall": {"matches": 0, "wins": 0, "losses": 0},
        "nineBall": {"matches": 0, "wins": 0, "losses": 0},
        "ranked": {"matches": 0, "wins": 0, "losses": 0},
        "vsPlayers": {"matches": 0, "wins": 0, "losses": 0},
        "vsBots": {"matches": 0, "wins": 0, "losses": 0}
      }'::jsonb;
      IF NEW.player_id IS NULL OR NEW.player_id !~ '^[0-9]{3}-[0-9]{3}-[0-9]{3}$' THEN
        NEW.player_id := public.generate_unique_player_id();
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF auth.role() = 'authenticated' AND COALESCE(v_allow_sensitive, 'false') <> 'true' THEN
      IF NEW.uid IS DISTINCT FROM OLD.uid
        OR NEW.player_id IS DISTINCT FROM OLD.player_id
        OR NEW.auth_provider IS DISTINCT FROM OLD.auth_provider
        OR NEW.coins IS DISTINCT FROM OLD.coins
        OR NEW.owned_items IS DISTINCT FROM OLD.owned_items
        OR NEW.level IS DISTINCT FROM OLD.level
        OR NEW.xp IS DISTINCT FROM OLD.xp
        OR NEW.rating IS DISTINCT FROM OLD.rating
        OR NEW.rank_points IS DISTINCT FROM OLD.rank_points
        OR NEW.highest_rank_points IS DISTINCT FROM OLD.highest_rank_points
        OR NEW.wins IS DISTINCT FROM OLD.wins
        OR NEW.losses IS DISTINCT FROM OLD.losses
        OR NEW.matches IS DISTINCT FROM OLD.matches
        OR NEW.stats IS DISTINCT FROM OLD.stats
        OR NEW.daily_streak IS DISTINCT FROM OLD.daily_streak
        OR NEW.last_daily_claim IS DISTINCT FROM OLD.last_daily_claim THEN
        RAISE EXCEPTION 'Direct modification of protected economy, rank, or match statistics is forbidden'
          USING ERRCODE = '42501';
      END IF;

      -- Ensure equipped items are actually owned (or free starter items)
      IF NOT (NEW.equipped_cue = ANY(OLD.owned_items))
        OR NOT (NEW.equipped_table = ANY(OLD.owned_items))
        OR NOT (NEW.equipped_venue = ANY(OLD.owned_items))
        OR NOT (NEW.equipped_effect = ANY(OLD.owned_items))
        OR NOT (NEW.avatar = ANY(OLD.owned_items))
        OR NOT (NEW.frame = ANY(OLD.owned_items)) THEN
        RAISE EXCEPTION 'Cannot equip an unowned shop item'
          USING ERRCODE = '42501';
      END IF;
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_profile_security ON public.profiles;
CREATE TRIGGER trg_enforce_profile_security
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_profile_security();

-- ----------------------------------------------------------------------------
-- 3. Private User Settings & Email Storage (Strictly Owner-Only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_settings (
  uid text PRIMARY KEY REFERENCES public.profiles(uid) ON DELETE CASCADE,
  email text,
  music_enabled boolean NOT NULL DEFAULT false,
  music_volume numeric NOT NULL DEFAULT 0.35 CHECK (music_volume >= 0 AND music_volume <= 1),
  sfx_enabled boolean NOT NULL DEFAULT true,
  vibration_enabled boolean NOT NULL DEFAULT true,
  graphics_quality text NOT NULL DEFAULT 'high' CHECK (graphics_quality IN ('low', 'medium', 'high')),
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'id')),
  sensitivity numeric NOT NULL DEFAULT 1.0 CHECK (sensitivity >= 0.2 AND sensitivity <= 2.5),
  aim_guide text NOT NULL DEFAULT 'pro' CHECK (aim_guide IN ('standard', 'pro')),
  key_bindings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 4. Friendships
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.friendships (
  friendship_id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  friend_id text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (user_id <> friend_id)
);

CREATE INDEX IF NOT EXISTS idx_friendships_user_id ON public.friendships (user_id);
CREATE INDEX IF NOT EXISTS idx_friendships_friend_id ON public.friendships (friend_id);

-- ----------------------------------------------------------------------------
-- 5. Private Rooms & Invites
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rooms (
  room_id text PRIMARY KEY,
  room_code text NOT NULL UNIQUE CHECK (room_code ~ '^[A-Z2-9]{6}$'),
  host_id text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  guest_id text NOT NULL DEFAULT '',
  entry_fee integer NOT NULL DEFAULT 0 CHECK (entry_fee >= 0 AND entry_fee <= 100000),
  game_variant text NOT NULL DEFAULT '8ball' CHECK (game_variant IN ('8ball', '9ball')),
  match_format text NOT NULL DEFAULT '1v1' CHECK (match_format IN ('1v1', '2v2')),
  participants text[] NOT NULL DEFAULT ARRAY[]::text[],
  match_id text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'playing', 'finished', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 minutes')
);

CREATE INDEX IF NOT EXISTS idx_rooms_status_expires ON public.rooms (status, expires_at);
CREATE INDEX IF NOT EXISTS idx_rooms_participants ON public.rooms USING gin (participants);

CREATE TABLE IF NOT EXISTS public.room_invites (
  invite_id text PRIMARY KEY,
  room_id text NOT NULL REFERENCES public.rooms(room_id) ON DELETE CASCADE,
  room_code text NOT NULL,
  host_id text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  host_name text NOT NULL,
  host_avatar text NOT NULL DEFAULT 'avatar_ace',
  target_uid text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  entry_fee integer NOT NULL DEFAULT 0 CHECK (entry_fee >= 0),
  game_variant text NOT NULL DEFAULT '8ball' CHECK (game_variant IN ('8ball', '9ball')),
  match_format text NOT NULL DEFAULT '1v1' CHECK (match_format IN ('1v1', '2v2')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_room_invites_target ON public.room_invites (target_uid, status, created_at DESC);

-- ----------------------------------------------------------------------------
-- 6. Online Matches State
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.matches (
  match_id text PRIMARY KEY,
  room_id text,
  player_a text NOT NULL,
  player_b text NOT NULL,
  player_a2 text,
  player_b2 text,
  participants text[] NOT NULL,
  game_mode text NOT NULL DEFAULT 'private_room' CHECK (game_mode IN ('private_room', 'quick_match', 'online_ranked')),
  game_variant text NOT NULL DEFAULT '8ball' CHECK (game_variant IN ('8ball', '9ball')),
  match_format text NOT NULL DEFAULT '1v1' CHECK (match_format IN ('1v1', '2v2')),
  current_turn text NOT NULL DEFAULT 'A' CHECK (current_turn IN ('A', 'B')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
  winner_id text NOT NULL DEFAULT '',
  win_reason text NOT NULL DEFAULT '',
  entry_fee integer NOT NULL DEFAULT 0 CHECK (entry_fee >= 0),
  seq integer NOT NULL DEFAULT 1,
  balls jsonb NOT NULL,
  rules jsonb NOT NULL,
  last_action jsonb NOT NULL DEFAULT '{}'::jsonb,
  aim_state jsonb,
  rematch_status text NOT NULL DEFAULT 'none' CHECK (rematch_status IN ('none', 'pending', 'accepted', 'declined', 'expired')),
  rematch_requester_uid text,
  rematch_expires_at bigint,
  rematch_next_match_id text,
  settled_uids text[] NOT NULL DEFAULT ARRAY[]::text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_matches_participants ON public.matches USING gin (participants);
CREATE INDEX IF NOT EXISTS idx_matches_status_created ON public.matches (status, created_at DESC);

-- Trigger: Prevent match participants/mode/entry_fee/settled_uids tampering by clients
CREATE OR REPLACE FUNCTION public.enforce_match_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_allow_match text := current_setting('app.allow_sensitive_match_write', true);
BEGIN
  IF auth.role() = 'authenticated' AND COALESCE(v_allow_match, 'false') <> 'true' THEN
    IF NEW.match_id IS DISTINCT FROM OLD.match_id
      OR NEW.room_id IS DISTINCT FROM OLD.room_id
      OR NEW.player_a IS DISTINCT FROM OLD.player_a
      OR NEW.player_b IS DISTINCT FROM OLD.player_b
      OR NEW.player_a2 IS DISTINCT FROM OLD.player_a2
      OR NEW.player_b2 IS DISTINCT FROM OLD.player_b2
      OR NEW.participants IS DISTINCT FROM OLD.participants
      OR NEW.game_mode IS DISTINCT FROM OLD.game_mode
      OR NEW.game_variant IS DISTINCT FROM OLD.game_variant
      OR NEW.match_format IS DISTINCT FROM OLD.match_format
      OR NEW.entry_fee IS DISTINCT FROM OLD.entry_fee
      OR NEW.settled_uids IS DISTINCT FROM OLD.settled_uids THEN
      RAISE EXCEPTION 'Protected match metadata cannot be altered directly'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'completed' AND NEW.winner_id <> '' AND NOT (NEW.winner_id = ANY(OLD.participants)) THEN
      RAISE EXCEPTION 'Winner must be a match participant'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_match_integrity ON public.matches;
CREATE TRIGGER trg_enforce_match_integrity
  BEFORE UPDATE ON public.matches
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_match_integrity();

-- ----------------------------------------------------------------------------
-- 7. Match History & Coin Transactions Audit Trail
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.match_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id text NOT NULL,
  player_uid text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  opponent_name text NOT NULL,
  opponent_avatar text NOT NULL DEFAULT 'avatar_ace',
  result text NOT NULL CHECK (result IN ('win', 'loss')),
  shots integer NOT NULL DEFAULT 0 CHECK (shots >= 0),
  duration integer NOT NULL DEFAULT 0 CHECK (duration >= 0),
  xp_earned integer NOT NULL DEFAULT 0 CHECK (xp_earned >= 0),
  coins_earned integer NOT NULL DEFAULT 0 CHECK (coins_earned >= 0),
  rating_delta integer NOT NULL DEFAULT 0,
  game_mode text NOT NULL DEFAULT 'private_room',
  game_variant text NOT NULL DEFAULT '8ball',
  is_ranked boolean NOT NULL DEFAULT false,
  is_bot_opponent boolean NOT NULL DEFAULT false,
  rank_delta integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_id, player_uid)
);

CREATE INDEX IF NOT EXISTS idx_match_history_player ON public.match_history (player_uid, created_at DESC);

CREATE TABLE IF NOT EXISTS public.coin_transactions (
  transaction_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_uid text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  amount integer NOT NULL,
  type text NOT NULL CHECK (type IN ('daily_reward', 'match_reward', 'match_entry', 'shop_purchase', 'starter_bonus')),
  reference_id text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_coin_tx_user ON public.coin_transactions (user_uid, created_at DESC);

-- ----------------------------------------------------------------------------
-- 8. Row Level Security (RLS)
-- ----------------------------------------------------------------------------
ALTER TABLE public.shop_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friendships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coin_transactions ENABLE ROW LEVEL SECURITY;

-- shop_items: read-only catalog
DROP POLICY IF EXISTS shop_items_read_all ON public.shop_items;
CREATE POLICY shop_items_read_all ON public.shop_items
  FOR SELECT TO anon, authenticated
  USING (true);

-- profiles: authenticated players can browse profiles (for leaderboard/friends/rooms),
-- and create/update only their own row (economy/rank/stats protected by trigger).
DROP POLICY IF EXISTS profiles_select_auth ON public.profiles;
CREATE POLICY profiles_select_auth ON public.profiles
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;
CREATE POLICY profiles_insert_own ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK ((auth.uid())::text = uid);

DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO authenticated
  USING ((auth.uid())::text = uid)
  WITH CHECK ((auth.uid())::text = uid);

-- user_settings: strictly owner-only
DROP POLICY IF EXISTS user_settings_select_own ON public.user_settings;
CREATE POLICY user_settings_select_own ON public.user_settings
  FOR SELECT TO authenticated
  USING ((auth.uid())::text = uid);

DROP POLICY IF EXISTS user_settings_insert_own ON public.user_settings;
CREATE POLICY user_settings_insert_own ON public.user_settings
  FOR INSERT TO authenticated
  WITH CHECK ((auth.uid())::text = uid);

DROP POLICY IF EXISTS user_settings_update_own ON public.user_settings;
CREATE POLICY user_settings_update_own ON public.user_settings
  FOR UPDATE TO authenticated
  USING ((auth.uid())::text = uid)
  WITH CHECK ((auth.uid())::text = uid);

-- friendships: participants only; recipient accepts; either can delete
DROP POLICY IF EXISTS friendships_select_own ON public.friendships;
CREATE POLICY friendships_select_own ON public.friendships
  FOR SELECT TO authenticated
  USING ((auth.uid())::text IN (user_id, friend_id));

DROP POLICY IF EXISTS friendships_insert_sender ON public.friendships;
CREATE POLICY friendships_insert_sender ON public.friendships
  FOR INSERT TO authenticated
  WITH CHECK ((auth.uid())::text = user_id AND status = 'pending');

DROP POLICY IF EXISTS friendships_update_recipient ON public.friendships;
CREATE POLICY friendships_update_recipient ON public.friendships
  FOR UPDATE TO authenticated
  USING ((auth.uid())::text = friend_id)
  WITH CHECK ((auth.uid())::text = friend_id AND status = 'accepted');

DROP POLICY IF EXISTS friendships_delete_party ON public.friendships;
CREATE POLICY friendships_delete_party ON public.friendships
  FOR DELETE TO authenticated
  USING ((auth.uid())::text IN (user_id, friend_id));

-- rooms: waiting rooms visible to authenticated players (lobby), active/playing rooms to participants;
-- all mutations executed via SECURITY DEFINER RPCs (`create_room`, `join_room_by_code`, `leave_room`, `start_room_match`)
DROP POLICY IF EXISTS rooms_select_auth ON public.rooms;
CREATE POLICY rooms_select_auth ON public.rooms
  FOR SELECT TO authenticated
  USING (status = 'waiting' OR (auth.uid())::text = ANY(participants));

-- room_invites: sender & recipient can read; host inserts; target updates status
DROP POLICY IF EXISTS room_invites_select_party ON public.room_invites;
CREATE POLICY room_invites_select_party ON public.room_invites
  FOR SELECT TO authenticated
  USING ((auth.uid())::text IN (host_id, target_uid));

DROP POLICY IF EXISTS room_invites_insert_host ON public.room_invites;
CREATE POLICY room_invites_insert_host ON public.room_invites
  FOR INSERT TO authenticated
  WITH CHECK ((auth.uid())::text = host_id AND status = 'pending');

DROP POLICY IF EXISTS room_invites_update_target ON public.room_invites;
CREATE POLICY room_invites_update_target ON public.room_invites
  FOR UPDATE TO authenticated
  USING ((auth.uid())::text = target_uid)
  WITH CHECK ((auth.uid())::text = target_uid AND status IN ('accepted', 'declined'));

-- matches: only participants can read or push real-time shot/turn/aim updates
DROP POLICY IF EXISTS matches_select_participant ON public.matches;
CREATE POLICY matches_select_participant ON public.matches
  FOR SELECT TO authenticated
  USING ((auth.uid())::text = ANY(participants));

DROP POLICY IF EXISTS matches_update_participant ON public.matches;
CREATE POLICY matches_update_participant ON public.matches
  FOR UPDATE TO authenticated
  USING ((auth.uid())::text = ANY(participants))
  WITH CHECK ((auth.uid())::text = ANY(participants));

-- match_history & coin_transactions: owner read-only (writes happen via SECURITY DEFINER RPCs / service_role)
DROP POLICY IF EXISTS match_history_select_own ON public.match_history;
CREATE POLICY match_history_select_own ON public.match_history
  FOR SELECT TO authenticated
  USING ((auth.uid())::text = player_uid);

DROP POLICY IF EXISTS coin_transactions_select_own ON public.coin_transactions;
CREATE POLICY coin_transactions_select_own ON public.coin_transactions
  FOR SELECT TO authenticated
  USING ((auth.uid())::text = user_uid);

-- ----------------------------------------------------------------------------
-- 9. SECURITY DEFINER RPCs (Atomic Server-Authoritative Business Logic)
-- ----------------------------------------------------------------------------

-- 9a. Claim Daily Reward (+5,000 coins per UTC day)
CREATE OR REPLACE FUNCTION public.claim_daily_reward()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid text := (auth.uid())::text;
  v_today text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD');
  v_yesterday text := to_char((now() - interval '1 day') AT TIME ZONE 'UTC', 'YYYY-MM-DD');
  v_prof public.profiles%ROWTYPE;
  v_next_streak integer;
  v_reward integer := 5000;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'NOT_SIGNED_IN' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE uid = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_prof.last_daily_claim = v_today THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Already claimed today');
  END IF;

  v_next_streak := CASE WHEN v_prof.last_daily_claim = v_yesterday THEN v_prof.daily_streak + 1 ELSE 1 END;

  PERFORM set_config('app.allow_sensitive_profile_write', 'true', true);
  UPDATE public.profiles
  SET coins = coins + v_reward,
      daily_streak = v_next_streak,
      last_daily_claim = v_today,
      updated_at = now()
  WHERE uid = v_uid
  RETURNING * INTO v_prof;

  INSERT INTO public.coin_transactions (user_uid, amount, type, reference_id)
  VALUES (v_uid, v_reward, 'daily_reward', v_today);

  RETURN jsonb_build_object(
    'ok', true,
    'rewardCoins', v_reward,
    'streak', v_next_streak,
    'profile', to_jsonb(v_prof)
  );
END;
$$;

-- 9b. Purchase Shop Item (Price verified strictly from public.shop_items)
CREATE OR REPLACE FUNCTION public.purchase_shop_item(p_item_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid text := (auth.uid())::text;
  v_item public.shop_items%ROWTYPE;
  v_prof public.profiles%ROWTYPE;
  v_already_owned boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'NOT_SIGNED_IN' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO v_item FROM public.shop_items WHERE id = p_item_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Item not found');
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE uid = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Profile not found');
  END IF;

  v_already_owned := (v_item.price = 0) OR (p_item_id = ANY(v_prof.owned_items));
  IF NOT v_already_owned THEN
    IF v_prof.coins < v_item.price THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Not enough coins');
    END IF;
  END IF;

  PERFORM set_config('app.allow_sensitive_profile_write', 'true', true);
  UPDATE public.profiles
  SET coins = CASE WHEN v_already_owned THEN coins ELSE coins - v_item.price END,
      owned_items = CASE WHEN p_item_id = ANY(owned_items) THEN owned_items ELSE array_append(owned_items, p_item_id) END,
      equipped_cue = CASE WHEN v_item.category = 'cue' THEN p_item_id ELSE equipped_cue END,
      equipped_table = CASE WHEN v_item.category = 'table' THEN p_item_id ELSE equipped_table END,
      equipped_venue = CASE WHEN v_item.category = 'venue' THEN p_item_id ELSE equipped_venue END,
      equipped_effect = CASE WHEN v_item.category = 'effect' THEN p_item_id ELSE equipped_effect END,
      avatar = CASE WHEN v_item.category = 'avatar' THEN p_item_id ELSE avatar END,
      frame = CASE WHEN v_item.category = 'frame' THEN p_item_id ELSE frame END,
      updated_at = now()
  WHERE uid = v_uid
  RETURNING * INTO v_prof;

  IF NOT v_already_owned AND v_item.price > 0 THEN
    INSERT INTO public.coin_transactions (user_uid, amount, type, reference_id)
    VALUES (v_uid, -v_item.price, 'shop_purchase', p_item_id);
  END IF;

  RETURN jsonb_build_object('ok', true, 'profile', to_jsonb(v_prof));
END;
$$;

-- 9c. Equip Owned Shop Item
CREATE OR REPLACE FUNCTION public.equip_shop_item(p_item_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid text := (auth.uid())::text;
  v_item public.shop_items%ROWTYPE;
  v_prof public.profiles%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'NOT_SIGNED_IN' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO v_item FROM public.shop_items WHERE id = p_item_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Item not found');
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE uid = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Profile not found');
  END IF;

  IF v_item.price > 0 AND NOT (p_item_id = ANY(v_prof.owned_items)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'You do not own this item yet');
  END IF;

  PERFORM set_config('app.allow_sensitive_profile_write', 'true', true);
  UPDATE public.profiles
  SET owned_items = CASE WHEN p_item_id = ANY(owned_items) THEN owned_items ELSE array_append(owned_items, p_item_id) END,
      equipped_cue = CASE WHEN v_item.category = 'cue' THEN p_item_id ELSE equipped_cue END,
      equipped_table = CASE WHEN v_item.category = 'table' THEN p_item_id ELSE equipped_table END,
      equipped_venue = CASE WHEN v_item.category = 'venue' THEN p_item_id ELSE equipped_venue END,
      equipped_effect = CASE WHEN v_item.category = 'effect' THEN p_item_id ELSE equipped_effect END,
      avatar = CASE WHEN v_item.category = 'avatar' THEN p_item_id ELSE avatar END,
      frame = CASE WHEN v_item.category = 'frame' THEN p_item_id ELSE frame END,
      updated_at = now()
  WHERE uid = v_uid
  RETURNING * INTO v_prof;

  RETURN jsonb_build_object('ok', true, 'profile', to_jsonb(v_prof));
END;
$$;

-- 9d. Create Private Room (6-char uppercase code)
CREATE OR REPLACE FUNCTION public.create_room(
  p_entry_fee integer DEFAULT 0,
  p_game_variant text DEFAULT '8ball',
  p_match_format text DEFAULT '1v1'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid text := (auth.uid())::text;
  v_prof public.profiles%ROWTYPE;
  v_fee integer := GREATEST(0, LEAST(100000, COALESCE(p_entry_fee, 0)));
  v_variant text := CASE WHEN p_game_variant = '9ball' THEN '9ball' ELSE '8ball' END;
  v_format text := CASE WHEN p_match_format = '2v2' THEN '2v2' ELSE '1v1' END;
  v_alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
  v_room_id text;
  v_room public.rooms%ROWTYPE;
  v_attempt int := 0;
  i int;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_SIGNED_IN', 'error', 'Please sign in first.');
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE uid = v_uid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'PROFILE_NOT_FOUND', 'error', 'Player profile not synced yet.');
  END IF;

  IF v_prof.coins < v_fee THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_COINS', 'error', 'Insufficient coins for this room stake.');
  END IF;

  WHILE v_attempt < 10 LOOP
    v_attempt := v_attempt + 1;
    v_code := '';
    FOR i IN 1..6 LOOP
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
    END LOOP;
    v_room_id := 'room_' || v_code;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.rooms WHERE room_id = v_room_id OR room_code = v_code);
  END LOOP;

  IF v_code IS NULL OR EXISTS (SELECT 1 FROM public.rooms WHERE room_code = v_code) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'SERVER_ERROR', 'error', 'Could not allocate unique room code.');
  END IF;

  INSERT INTO public.rooms (
    room_id, room_code, host_id, guest_id, entry_fee, game_variant, match_format, participants, status
  )
  VALUES (
    v_room_id, v_code, v_uid, '', v_fee, v_variant, v_format, ARRAY[v_uid]::text[], 'waiting'
  )
  RETURNING * INTO v_room;

  RETURN jsonb_build_object('ok', true, 'room', to_jsonb(v_room));
END;
$$;

-- 9e. Join Room By 6-Character Code (Row-Locked Atomic Join with Explicit Error Codes)
CREATE OR REPLACE FUNCTION public.join_room_by_code(p_room_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid text := (auth.uid())::text;
  v_code text := upper(regexp_replace(COALESCE(p_room_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_prof public.profiles%ROWTYPE;
  v_room public.rooms%ROWTYPE;
  v_max_seats integer;
  v_already boolean;
  v_next_participants text[];
  v_next_guest text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_SIGNED_IN', 'error', 'Please sign in first before joining an online room.');
  END IF;

  IF length(v_code) <> 6 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_FORMAT', 'error', 'Enter a valid 6 character room code.');
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE uid = v_uid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'PROFILE_NOT_FOUND', 'error', 'Player profile not found.');
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE room_code = v_code FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ROOM_NOT_FOUND', 'error', 'Room not found');
  END IF;

  IF v_room.status IN ('cancelled', 'finished') OR v_room.expires_at < now() THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ROOM_EXPIRED', 'error', 'Room has expired or was closed');
  END IF;

  v_already := v_uid = ANY(v_room.participants);
  IF v_room.status <> 'waiting' AND NOT (v_room.status = 'playing' AND v_already AND v_room.match_id <> '') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'IN_PROGRESS', 'error', 'Match already in progress');
  END IF;

  v_max_seats := CASE WHEN v_room.match_format = '2v2' THEN 4 ELSE 2 END;
  IF NOT v_already AND COALESCE(array_length(v_room.participants, 1), 0) >= v_max_seats THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ROOM_FULL', 'error', 'Room Is Full');
  END IF;

  IF NOT v_already AND v_prof.coins < v_room.entry_fee THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_COINS', 'error', 'Insufficient coins for this room stake.');
  END IF;

  IF NOT v_already THEN
    v_next_participants := array_append(v_room.participants, v_uid);
    v_next_guest := CASE
      WHEN COALESCE(v_room.guest_id, '') <> '' THEN v_room.guest_id
      WHEN array_length(v_next_participants, 1) >= 2 THEN v_next_participants[2]
      ELSE ''
    END;
    UPDATE public.rooms
    SET participants = v_next_participants,
        guest_id = v_next_guest
    WHERE room_id = v_room.room_id
    RETURNING * INTO v_room;
  END IF;

  RETURN jsonb_build_object('ok', true, 'room', to_jsonb(v_room));
END;
$$;

-- 9f. Leave Private Room
CREATE OR REPLACE FUNCTION public.leave_room(p_room_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid text := (auth.uid())::text;
  v_code text := upper(regexp_replace(COALESCE(p_room_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_room public.rooms%ROWTYPE;
  v_remaining text[];
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE room_code = v_code FOR UPDATE;
  IF NOT FOUND OR v_room.status <> 'waiting' THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  IF v_room.host_id = v_uid THEN
    UPDATE public.rooms SET status = 'cancelled' WHERE room_id = v_room.room_id;
    RETURN jsonb_build_object('ok', true, 'cancelled', true);
  ELSIF v_uid = ANY(v_room.participants) THEN
    v_remaining := array_remove(v_room.participants, v_uid);
    UPDATE public.rooms
    SET participants = v_remaining,
        guest_id = COALESCE(v_remaining[2], '')
    WHERE room_id = v_room.room_id;
    RETURN jsonb_build_object('ok', true, 'cancelled', false);
  END IF;

  RETURN jsonb_build_object('ok', false);
END;
$$;

-- 9g. Start Match from Filled Waiting Room
CREATE OR REPLACE FUNCTION public.start_room_match(
  p_room_code text,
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
  v_uid text := (auth.uid())::text;
  v_code text := upper(regexp_replace(COALESCE(p_room_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_room public.rooms%ROWTYPE;
  v_required integer;
  v_p_a text;
  v_p_b text;
  v_p_a2 text;
  v_p_b2 text;
  v_match public.matches%ROWTYPE;
  v_deadline bigint;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Not signed in.');
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE room_code = v_code FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Room not found.');
  END IF;

  IF v_room.host_id <> v_uid THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Only the host can start the match.');
  END IF;

  IF v_room.status <> 'waiting' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Room is not in waiting state.');
  END IF;

  v_required := CASE WHEN v_room.match_format = '2v2' THEN 4 ELSE 2 END;
  IF COALESCE(array_length(v_room.participants, 1), 0) < v_required THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Waiting for all players to join.');
  END IF;

  v_p_a := v_room.participants[1];
  v_p_b := v_room.participants[2];
  v_p_a2 := CASE WHEN v_room.match_format = '2v2' THEN v_room.participants[3] ELSE NULL END;
  v_p_b2 := CASE WHEN v_room.match_format = '2v2' THEN v_room.participants[4] ELSE NULL END;
  v_deadline := (extract(epoch FROM now()) * 1000)::bigint + 31800;

  INSERT INTO public.matches (
    match_id, room_id, player_a, player_b, player_a2, player_b2,
    participants, game_mode, game_variant, match_format,
    current_turn, status, winner_id, win_reason, entry_fee, seq,
    balls, rules, last_action
  )
  VALUES (
    p_match_id, v_room.room_id, v_p_a, v_p_b, v_p_a2, v_p_b2,
    v_room.participants[1:v_required], 'private_room', v_room.game_variant, v_room.match_format,
    'A', 'active', '', '', v_room.entry_fee, 1,
    p_balls, p_rules,
    jsonb_build_object(
      'type', 'init',
      'actorSlot', 'A',
      'seq', 1,
      'turnDeadlineAt', v_deadline,
      'timestamp', (extract(epoch FROM now()) * 1000)::bigint
    )
  )
  RETURNING * INTO v_match;

  UPDATE public.rooms
  SET status = 'playing',
      match_id = p_match_id
  WHERE room_id = v_room.room_id;

  RETURN jsonb_build_object('ok', true, 'match', to_jsonb(v_match));
END;
$$;

-- 9h. Request & Respond to Rematch
CREATE OR REPLACE FUNCTION public.request_match_rematch(
  p_match_id text,
  p_expires_at bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid text := (auth.uid())::text;
  v_match public.matches%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Not signed in');
  END IF;

  SELECT * INTO v_match FROM public.matches WHERE match_id = p_match_id FOR UPDATE;
  IF NOT FOUND OR NOT (v_uid = ANY(v_match.participants)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Match not found');
  END IF;

  IF v_match.status <> 'completed' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Match not completed');
  END IF;

  PERFORM set_config('app.allow_sensitive_match_write', 'true', true);
  UPDATE public.matches
  SET rematch_status = 'pending',
      rematch_requester_uid = v_uid,
      rematch_expires_at = p_expires_at,
      rematch_next_match_id = NULL
  WHERE match_id = p_match_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_match_rematch(
  p_match_id text,
  p_accept boolean,
  p_next_match_id text DEFAULT NULL,
  p_balls jsonb DEFAULT NULL,
  p_rules jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid text := (auth.uid())::text;
  v_match public.matches%ROWTYPE;
  v_deadline bigint;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Not signed in');
  END IF;

  SELECT * INTO v_match FROM public.matches WHERE match_id = p_match_id FOR UPDATE;
  IF NOT FOUND OR NOT (v_uid = ANY(v_match.participants)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Match not found');
  END IF;

  PERFORM set_config('app.allow_sensitive_match_write', 'true', true);

  IF NOT p_accept THEN
    UPDATE public.matches SET rematch_status = 'declined' WHERE match_id = p_match_id;
    RETURN jsonb_build_object('ok', true, 'nextMatchId', NULL);
  END IF;

  IF p_next_match_id IS NULL OR p_balls IS NULL OR p_rules IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Missing rematch payload');
  END IF;

  v_deadline := (extract(epoch FROM now()) * 1000)::bigint + 31800;
  INSERT INTO public.matches (
    match_id, room_id, player_a, player_b, player_a2, player_b2,
    participants, game_mode, game_variant, match_format,
    current_turn, status, winner_id, win_reason, entry_fee, seq,
    balls, rules, last_action
  )
  VALUES (
    p_next_match_id, v_match.room_id, v_match.player_a, v_match.player_b, v_match.player_a2, v_match.player_b2,
    v_match.participants, v_match.game_mode, v_match.game_variant, v_match.match_format,
    'A', 'active', '', '', v_match.entry_fee, 1,
    p_balls, p_rules,
    jsonb_build_object(
      'type', 'init',
      'actorSlot', 'A',
      'seq', 1,
      'turnDeadlineAt', v_deadline,
      'timestamp', (extract(epoch FROM now()) * 1000)::bigint
    )
  );

  UPDATE public.matches
  SET rematch_status = 'accepted',
      rematch_next_match_id = p_next_match_id
  WHERE match_id = p_match_id;

  RETURN jsonb_build_object('ok', true, 'nextMatchId', p_next_match_id);
END;
$$;

-- 9i. Idempotent Non-Ranked Match Settlement (Never alters Ranked Points)
CREATE OR REPLACE FUNCTION public.settle_non_ranked_match(
  p_match_id text,
  p_won boolean,
  p_shots integer,
  p_duration integer,
  p_opponent_name text,
  p_opponent_avatar text,
  p_opponent_rating integer,
  p_is_bot boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid text := (auth.uid())::text;
  v_match public.matches%ROWTYPE;
  v_prof public.profiles%ROWTYPE;
  v_shots integer := GREATEST(0, COALESCE(p_shots, 0));
  v_dur integer := GREATEST(1, COALESCE(p_duration, 1));
  v_opp_rating integer := GREATEST(100, COALESCE(p_opponent_rating, 1000));
  v_coins_earned integer;
  v_net_coins integer;
  v_xp_earned integer;
  v_new_level integer;
  v_new_xp integer;
  v_xp_req integer;
  v_expected double precision;
  v_rating_delta integer;
  v_stats jsonb;
  v_var_key text;
  v_opp_key text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Not signed in');
  END IF;

  SELECT * INTO v_match FROM public.matches WHERE match_id = p_match_id FOR UPDATE;
  IF NOT FOUND OR NOT (v_uid = ANY(v_match.participants)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Match not found');
  END IF;

  IF v_match.game_mode = 'online_ranked' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ranked matches must settle server-side');
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE uid = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Profile not found');
  END IF;

  IF v_uid = ANY(v_match.settled_uids) THEN
    RETURN jsonb_build_object('ok', true, 'alreadySettled', true, 'profile', to_jsonb(v_prof));
  END IF;

  IF p_won THEN
    v_coins_earned := CASE WHEN v_match.entry_fee > 0 THEN v_match.entry_fee * 2 ELSE 150 END;
    v_xp_earned := 80 + LEAST(75, v_shots * 5);
  ELSE
    v_coins_earned := CASE WHEN v_match.entry_fee > 0 THEN 0 ELSE 25 END;
    v_xp_earned := 30 + LEAST(30, v_shots * 3);
  END IF;

  v_net_coins := v_coins_earned - v_match.entry_fee;
  v_new_level := v_prof.level;
  v_new_xp := v_prof.xp + v_xp_earned;
  LOOP
    v_xp_req := 100 + (v_new_level - 1) * 75;
    EXIT WHEN v_new_xp < v_xp_req OR v_new_level >= 500;
    v_new_xp := v_new_xp - v_xp_req;
    v_new_level := v_new_level + 1;
  END LOOP;

  v_expected := 1.0 / (1.0 + power(10.0, (v_opp_rating - v_prof.rating)::double precision / 400.0));
  v_rating_delta := round(32.0 * ((CASE WHEN p_won THEN 1.0 ELSE 0.0 END) - v_expected))::integer;

  v_var_key := CASE WHEN v_match.game_variant = '9ball' THEN 'nineBall' ELSE 'eightBall' END;
  v_opp_key := CASE WHEN p_is_bot THEN 'vsBots' ELSE 'vsPlayers' END;
  v_stats := COALESCE(v_prof.stats, '{}'::jsonb);

  v_stats := jsonb_set(
    v_stats,
    ARRAY[v_var_key],
    jsonb_build_object(
      'matches', COALESCE((v_stats->v_var_key->>'matches')::int, 0) + 1,
      'wins', COALESCE((v_stats->v_var_key->>'wins')::int, 0) + (CASE WHEN p_won THEN 1 ELSE 0 END),
      'losses', COALESCE((v_stats->v_var_key->>'losses')::int, 0) + (CASE WHEN p_won THEN 0 ELSE 1 END)
    ),
    true
  );

  v_stats := jsonb_set(
    v_stats,
    ARRAY[v_opp_key],
    jsonb_build_object(
      'matches', COALESCE((v_stats->v_opp_key->>'matches')::int, 0) + 1,
      'wins', COALESCE((v_stats->v_opp_key->>'wins')::int, 0) + (CASE WHEN p_won THEN 1 ELSE 0 END),
      'losses', COALESCE((v_stats->v_opp_key->>'losses')::int, 0) + (CASE WHEN p_won THEN 0 ELSE 1 END)
    ),
    true
  );

  PERFORM set_config('app.allow_sensitive_profile_write', 'true', true);
  PERFORM set_config('app.allow_sensitive_match_write', 'true', true);

  UPDATE public.matches
  SET settled_uids = array_append(settled_uids, v_uid)
  WHERE match_id = p_match_id;

  UPDATE public.profiles
  SET level = v_new_level,
      xp = v_new_xp,
      coins = GREATEST(0, coins + v_net_coins),
      rating = GREATEST(100, rating + v_rating_delta),
      matches = matches + 1,
      wins = wins + (CASE WHEN p_won THEN 1 ELSE 0 END),
      losses = losses + (CASE WHEN p_won THEN 0 ELSE 1 END),
      stats = v_stats,
      updated_at = now()
  WHERE uid = v_uid
  RETURNING * INTO v_prof;

  INSERT INTO public.match_history (
    match_id, player_uid, opponent_name, opponent_avatar, result,
    shots, duration, xp_earned, coins_earned, rating_delta,
    game_mode, game_variant, is_ranked, is_bot_opponent, rank_delta
  )
  VALUES (
    p_match_id, v_uid, LEFT(COALESCE(p_opponent_name, 'Opponent'), 48),
    LEFT(COALESCE(p_opponent_avatar, 'avatar_ace'), 64),
    CASE WHEN p_won THEN 'win' ELSE 'loss' END,
    v_shots, v_dur, v_xp_earned, v_coins_earned, v_rating_delta,
    v_match.game_mode, v_match.game_variant, false, p_is_bot, 0
  )
  ON CONFLICT (match_id, player_uid) DO NOTHING;

  IF v_net_coins <> 0 THEN
    INSERT INTO public.coin_transactions (user_uid, amount, type, reference_id)
    VALUES (v_uid, v_net_coins, CASE WHEN v_net_coins > 0 THEN 'match_reward' ELSE 'match_entry' END, p_match_id);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'xpEarned', v_xp_earned,
    'coinsEarned', v_coins_earned,
    'ratingDelta', v_rating_delta,
    'profile', to_jsonb(v_prof)
  );
END;
$$;

-- 9j. Record Quick AI / Offline Practice Result (Never alters Ranked Points)
CREATE OR REPLACE FUNCTION public.record_quick_ai_match(
  p_match_id text,
  p_won boolean,
  p_entry_fee integer,
  p_shots integer,
  p_duration integer,
  p_opponent_name text,
  p_opponent_avatar text,
  p_opponent_rating integer,
  p_game_variant text DEFAULT '8ball'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid text := (auth.uid())::text;
  v_prof public.profiles%ROWTYPE;
  v_fee integer := GREATEST(0, LEAST(100000, COALESCE(p_entry_fee, 0)));
  v_shots integer := GREATEST(0, COALESCE(p_shots, 0));
  v_dur integer := GREATEST(1, COALESCE(p_duration, 1));
  v_opp_rating integer := GREATEST(100, COALESCE(p_opponent_rating, 1800));
  v_coins_earned integer;
  v_net_coins integer;
  v_xp_earned integer;
  v_new_level integer;
  v_new_xp integer;
  v_xp_req integer;
  v_expected double precision;
  v_rating_delta integer;
  v_stats jsonb;
  v_var_key text := CASE WHEN p_game_variant = '9ball' THEN 'nineBall' ELSE 'eightBall' END;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Not signed in');
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE uid = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Profile not found');
  END IF;

  IF EXISTS (SELECT 1 FROM public.match_history WHERE match_id = p_match_id AND player_uid = v_uid) THEN
    RETURN jsonb_build_object('ok', true, 'alreadySettled', true, 'profile', to_jsonb(v_prof));
  END IF;

  v_fee := LEAST(v_fee, v_prof.coins);
  IF p_won THEN
    v_coins_earned := CASE WHEN v_fee > 0 THEN v_fee * 2 ELSE 150 END;
    v_xp_earned := 80 + LEAST(75, v_shots * 5);
  ELSE
    v_coins_earned := CASE WHEN v_fee > 0 THEN 0 ELSE 25 END;
    v_xp_earned := 30 + LEAST(30, v_shots * 3);
  END IF;

  v_net_coins := v_coins_earned - v_fee;
  v_new_level := v_prof.level;
  v_new_xp := v_prof.xp + v_xp_earned;
  LOOP
    v_xp_req := 100 + (v_new_level - 1) * 75;
    EXIT WHEN v_new_xp < v_xp_req OR v_new_level >= 500;
    v_new_xp := v_new_xp - v_xp_req;
    v_new_level := v_new_level + 1;
  END LOOP;

  v_expected := 1.0 / (1.0 + power(10.0, (v_opp_rating - v_prof.rating)::double precision / 400.0));
  v_rating_delta := round(32.0 * ((CASE WHEN p_won THEN 1.0 ELSE 0.0 END) - v_expected))::integer;

  v_stats := COALESCE(v_prof.stats, '{}'::jsonb);
  v_stats := jsonb_set(
    v_stats,
    ARRAY[v_var_key],
    jsonb_build_object(
      'matches', COALESCE((v_stats->v_var_key->>'matches')::int, 0) + 1,
      'wins', COALESCE((v_stats->v_var_key->>'wins')::int, 0) + (CASE WHEN p_won THEN 1 ELSE 0 END),
      'losses', COALESCE((v_stats->v_var_key->>'losses')::int, 0) + (CASE WHEN p_won THEN 0 ELSE 1 END)
    ),
    true
  );
  v_stats := jsonb_set(
    v_stats,
    ARRAY['vsBots'],
    jsonb_build_object(
      'matches', COALESCE((v_stats->'vsBots'->>'matches')::int, 0) + 1,
      'wins', COALESCE((v_stats->'vsBots'->>'wins')::int, 0) + (CASE WHEN p_won THEN 1 ELSE 0 END),
      'losses', COALESCE((v_stats->'vsBots'->>'losses')::int, 0) + (CASE WHEN p_won THEN 0 ELSE 1 END)
    ),
    true
  );

  PERFORM set_config('app.allow_sensitive_profile_write', 'true', true);
  UPDATE public.profiles
  SET level = v_new_level,
      xp = v_new_xp,
      coins = GREATEST(0, coins + v_net_coins),
      rating = GREATEST(100, rating + v_rating_delta),
      matches = matches + 1,
      wins = wins + (CASE WHEN p_won THEN 1 ELSE 0 END),
      losses = losses + (CASE WHEN p_won THEN 0 ELSE 1 END),
      stats = v_stats,
      updated_at = now()
  WHERE uid = v_uid
  RETURNING * INTO v_prof;

  INSERT INTO public.match_history (
    match_id, player_uid, opponent_name, opponent_avatar, result,
    shots, duration, xp_earned, coins_earned, rating_delta,
    game_mode, game_variant, is_ranked, is_bot_opponent, rank_delta
  )
  VALUES (
    p_match_id, v_uid, LEFT(COALESCE(p_opponent_name, 'Zenn Bot'), 48),
    LEFT(COALESCE(p_opponent_avatar, 'avatar_master'), 64),
    CASE WHEN p_won THEN 'win' ELSE 'loss' END,
    v_shots, v_dur, v_xp_earned, v_coins_earned, v_rating_delta,
    'quick_match', CASE WHEN p_game_variant = '9ball' THEN '9ball' ELSE '8ball' END,
    false, true, 0
  )
  ON CONFLICT (match_id, player_uid) DO NOTHING;

  IF v_net_coins <> 0 THEN
    INSERT INTO public.coin_transactions (user_uid, amount, type, reference_id)
    VALUES (v_uid, v_net_coins, CASE WHEN v_net_coins > 0 THEN 'match_reward' ELSE 'match_entry' END, p_match_id);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'xpEarned', v_xp_earned,
    'coinsEarned', v_coins_earned,
    'ratingDelta', v_rating_delta,
    'profile', to_jsonb(v_prof)
  );
END;
$$;

-- Grant RPC execution exclusively to authenticated users
REVOKE ALL ON FUNCTION public.claim_daily_reward() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_daily_reward() TO authenticated;

REVOKE ALL ON FUNCTION public.purchase_shop_item(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.purchase_shop_item(text) TO authenticated;

REVOKE ALL ON FUNCTION public.equip_shop_item(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.equip_shop_item(text) TO authenticated;

REVOKE ALL ON FUNCTION public.create_room(integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_room(integer, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.join_room_by_code(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_room_by_code(text) TO authenticated;

REVOKE ALL ON FUNCTION public.leave_room(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.leave_room(text) TO authenticated;

REVOKE ALL ON FUNCTION public.start_room_match(text, text, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.start_room_match(text, text, jsonb, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.request_match_rematch(text, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_match_rematch(text, bigint) TO authenticated;

REVOKE ALL ON FUNCTION public.respond_match_rematch(text, boolean, text, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.respond_match_rematch(text, boolean, text, jsonb, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.settle_non_ranked_match(text, boolean, integer, integer, text, text, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.settle_non_ranked_match(text, boolean, integer, integer, text, text, integer, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.record_quick_ai_match(text, boolean, integer, integer, integer, text, text, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_quick_ai_match(text, boolean, integer, integer, integer, text, text, integer, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 10. Storage Bucket (`avatars`) & RLS Policies
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'avatars',
  'avatars',
  true,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS avatars_public_read ON storage.objects;
CREATE POLICY avatars_public_read ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS avatars_owner_upload ON storage.objects;
CREATE POLICY avatars_owner_upload ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (auth.uid())::text
  );

DROP POLICY IF EXISTS avatars_owner_update ON storage.objects;
CREATE POLICY avatars_owner_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (auth.uid())::text
  );

DROP POLICY IF EXISTS avatars_owner_delete ON storage.objects;
CREATE POLICY avatars_owner_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (auth.uid())::text
  );

-- ----------------------------------------------------------------------------
-- 11. Supabase Realtime Publication
-- ----------------------------------------------------------------------------
ALTER TABLE public.rooms REPLICA IDENTITY FULL;
ALTER TABLE public.room_invites REPLICA IDENTITY FULL;
ALTER TABLE public.matches REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.rooms;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.room_invites;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.matches;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
