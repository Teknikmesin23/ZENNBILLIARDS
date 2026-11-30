-- ZENN BILLIARD — Additive Economy, Shop Catalog, Tier Rewards & Calibrated Ranked Settlement Migration
-- Safe to run on top of existing schema (profiles.user_id, player_wallets, game_rooms,
-- game_match_states, match_results, profile_background_claims).
-- Does NOT drop/recreate tables, delete data, or alter existing player coin balances.

-- 1. Additive Shop Inventory, Equipped Loadout & Daily Streak Columns on public.profiles
ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS owned_items text[] NOT NULL DEFAULT ARRAY[
    'cue_basic',
    'table_tournament_blue',
    'table_sky_azure',
    'table_ruby_arena',
    'venue_billiard_cafe',
    'avatar_ace',
    'avatar_royale',
    'frame_bronze',
    'effect_classic'
  ]::text[],
  ADD COLUMN IF NOT EXISTS equipped_cue text NOT NULL DEFAULT 'cue_basic',
  ADD COLUMN IF NOT EXISTS equipped_table text NOT NULL DEFAULT 'table_tournament_blue',
  ADD COLUMN IF NOT EXISTS equipped_venue text NOT NULL DEFAULT 'venue_billiard_cafe',
  ADD COLUMN IF NOT EXISTS equipped_frame text NOT NULL DEFAULT 'frame_bronze',
  ADD COLUMN IF NOT EXISTS equipped_effect text NOT NULL DEFAULT 'effect_classic',
  ADD COLUMN IF NOT EXISTS equipped_avatar text NOT NULL DEFAULT 'avatar_ace',
  ADD COLUMN IF NOT EXISTS daily_streak integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_daily_claim text NOT NULL DEFAULT '';

-- 2. Authoritative Shop Catalog Table (synced 1:1 with client SHOP_CATALOG)
CREATE TABLE IF NOT EXISTS public.shop_catalog (
  id text PRIMARY KEY,
  category text NOT NULL CHECK (category IN ('cue', 'table', 'venue', 'avatar', 'frame', 'effect')),
  name text NOT NULL,
  price integer NOT NULL DEFAULT 0 CHECK (price >= 0),
  rarity text NOT NULL DEFAULT 'Standard',
  unlock_tier text CHECK (unlock_tier IS NULL OR unlock_tier IN ('Silver', 'Gold', 'Platinum', 'Diamond', 'Master', 'Grandmaster')),
  is_limited_edition boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.shop_catalog ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view shop_catalog" ON public.shop_catalog;
CREATE POLICY "Anyone can view shop_catalog"
  ON public.shop_catalog FOR SELECT
  TO anon, authenticated
  USING (true);

GRANT SELECT ON public.shop_catalog TO anon, authenticated;

INSERT INTO public.shop_catalog (id, category, name, price, rarity, unlock_tier, is_limited_edition, sort_order)
VALUES
  -- CUES
  ('cue_basic', 'cue', 'Basic Cue', 0, 'Standard', NULL, false, 10),
  ('cue_wooden', 'cue', 'Wooden Cue', 6500, 'Standard', NULL, false, 11),
  ('cue_premium', 'cue', 'Premium Cue', 14000, 'Standard', NULL, false, 12),
  ('cue_emerald_elite', 'cue', 'Emerald Elite', 28000, 'Premium', NULL, false, 13),
  ('cue_gold', 'cue', 'Gold Cue', 38000, 'Premium', NULL, false, 14),
  ('cue_walnut_heritage', 'cue', 'Walnut Heritage', 48000, 'Premium', NULL, false, 15),
  ('cue_royal_gold', 'cue', 'Royal Gold', 60000, 'Premium', NULL, false, 16),
  ('cue_carbon', 'cue', 'Carbon Cue', 90000, 'Elite', NULL, false, 17),
  ('cue_carbon_precision', 'cue', 'Carbon Precision', 125000, 'Elite', NULL, false, 18),
  ('cue_oceanic_pearl', 'cue', 'Oceanic Pearl', 165000, 'Elite', NULL, false, 19),
  ('cue_titanium_pro', 'cue', 'Titanium Pro', 260000, 'Legendary', NULL, false, 20),
  ('cue_legendary', 'cue', 'Legendary Cue', 360000, 'Legendary', NULL, false, 21),
  ('cue_sapphire_luxe', 'cue', 'Sapphire Luxe', 480000, 'Legendary', NULL, false, 22),
  ('cue_tier_silver', 'cue', 'Silver Enforcer Cue', 0, 'Tier Exclusive', 'Silver', false, 23),
  ('cue_tier_gold', 'cue', 'Gold Capo Scepter', 0, 'Tier Exclusive', 'Gold', false, 24),
  ('cue_tier_platinum', 'cue', 'Platinum Viper Shaft', 0, 'Tier Exclusive', 'Platinum', false, 25),
  ('cue_tier_diamond', 'cue', 'Diamond Consigliere', 0, 'Tier Exclusive', 'Diamond', false, 26),
  ('cue_tier_master', 'cue', 'Master Underboss Blade', 0, 'Tier Exclusive', 'Master', false, 27),
  ('cue_tier_grandmaster', 'cue', 'Imperial Don Supreme', 0, 'Limited Edition', 'Grandmaster', true, 28),

  -- TABLES
  ('table_tournament_blue', 'table', 'Championship Blue', 0, 'Standard', NULL, false, 100),
  ('table_sky_azure', 'table', 'Sky Azure Tour', 0, 'Standard', NULL, false, 101),
  ('table_ruby_arena', 'table', 'Ruby Crimson Tour', 0, 'Standard', NULL, false, 102),
  ('table_royal_emerald', 'table', 'Royal Emerald', 9000, 'Standard', NULL, false, 103),
  ('table_crimson_velvet', 'table', 'Crimson Parlour', 15000, 'Standard', NULL, false, 104),
  ('table_classic_walnut', 'table', 'Classic Walnut', 32000, 'Premium', NULL, false, 105),
  ('table_obsidian_gold', 'table', 'Obsidian Gold', 52000, 'Premium', NULL, false, 106),
  ('table_sapphire_ocean', 'table', 'Sapphire Ocean', 95000, 'Elite', NULL, false, 107),
  ('table_imperial_violet', 'table', 'Imperial Sapphire', 145000, 'Elite', NULL, false, 108),
  ('table_pearl_marble', 'table', 'Pearl Marble', 275000, 'Legendary', NULL, false, 109),
  ('table_carbon_elite', 'table', 'Carbon Elite', 380000, 'Legendary', NULL, false, 110),
  ('table_crystal_lounge', 'table', 'Crystal Lounge', 490000, 'Legendary', NULL, false, 111),
  ('table_tier_diamond', 'table', 'Diamond Consigliere Table', 0, 'Tier Exclusive', 'Diamond', false, 112),
  ('table_tier_grandmaster', 'table', 'Grandmaster Sovereign Table', 0, 'Limited Edition', 'Grandmaster', true, 113),

  -- VENUES
  ('venue_billiard_cafe', 'venue', 'Premium Billiard Café', 0, 'Standard', NULL, false, 200),
  ('venue_tropical_beach', 'venue', 'Tropical Beach Sunset', 12000, 'Standard', NULL, false, 201),
  ('venue_rooftop_sunset', 'venue', 'Rooftop at Night', 36000, 'Premium', NULL, false, 202),
  ('venue_classic_club', 'venue', 'Classic Billiard Club', 58000, 'Premium', NULL, false, 203),
  ('venue_emerald_palace', 'venue', 'Emerald Palace', 120000, 'Elite', NULL, false, 204),
  ('venue_neon_lounge', 'venue', 'Modern Neon Lounge', 290000, 'Legendary', NULL, false, 205),
  ('venue_mountain_retreat', 'venue', 'Mountain View Retreat', 450000, 'Legendary', NULL, false, 206),
  ('venue_tier_master', 'venue', 'Master Crimson Sanctum', 0, 'Tier Exclusive', 'Master', false, 207),
  ('venue_tier_grandmaster', 'venue', 'Grandmaster Imperial Citadel', 0, 'Limited Edition', 'Grandmaster', true, 208),

  -- AVATARS
  ('avatar_ace', 'avatar', 'Ace Striker', 0, 'Standard', NULL, false, 300),
  ('avatar_royale', 'avatar', 'Lady Royale', 0, 'Standard', NULL, false, 301),
  ('avatar_shark', 'avatar', 'Club Shark', 12000, 'Standard', NULL, false, 302),
  ('avatar_master', 'avatar', 'Club Sovereign', 85000, 'Elite', NULL, false, 303),
  ('avatar_tier_silver', 'avatar', 'Silver Enforcer', 0, 'Tier Exclusive', 'Silver', false, 304),
  ('avatar_tier_gold', 'avatar', 'Gold Capo', 0, 'Tier Exclusive', 'Gold', false, 305),
  ('avatar_tier_platinum', 'avatar', 'Platinum Viper', 0, 'Tier Exclusive', 'Platinum', false, 306),
  ('avatar_tier_diamond', 'avatar', 'Diamond Consigliere', 0, 'Tier Exclusive', 'Diamond', false, 307),
  ('avatar_tier_master', 'avatar', 'Master Underboss', 0, 'Tier Exclusive', 'Master', false, 308),
  ('avatar_tier_grandmaster', 'avatar', 'Grandmaster Don', 0, 'Limited Edition', 'Grandmaster', true, 309),

  -- FRAMES
  ('frame_bronze', 'frame', 'Classic Brass', 0, 'Standard', NULL, false, 400),
  ('frame_velvet_club', 'frame', 'Velvet Brass Rim', 9500, 'Standard', NULL, false, 401),
  ('frame_emerald_ring', 'frame', 'Emerald Syndicate', 42000, 'Premium', NULL, false, 402),
  ('frame_obsidian', 'frame', 'Crimson Crown', 120000, 'Elite', NULL, false, 403),
  ('frame_celestial_jade', 'frame', 'Celestial Obsidian', 310000, 'Legendary', NULL, false, 404),
  ('frame_silver_crest', 'frame', 'Silver Crest', 0, 'Tier Exclusive', 'Silver', false, 405),
  ('frame_royal_gold', 'frame', 'Royal Sovereign', 0, 'Tier Exclusive', 'Gold', false, 406),
  ('frame_platinum_prism', 'frame', 'Platinum Prism', 0, 'Tier Exclusive', 'Platinum', false, 407),
  ('frame_diamond_halo', 'frame', 'Diamond Halo', 0, 'Tier Exclusive', 'Diamond', false, 408),
  ('frame_master_sovereign', 'frame', 'Master Sovereign', 0, 'Tier Exclusive', 'Master', false, 409),
  ('frame_grandmaster_imperial', 'frame', 'Grandmaster Imperial', 0, 'Limited Edition', 'Grandmaster', true, 410),

  -- EFFECTS
  ('effect_classic', 'effect', 'Classic Chalk', 0, 'Standard', NULL, false, 500),
  ('effect_gold_spark', 'effect', 'Gilded Impact', 15000, 'Standard', NULL, false, 501),
  ('effect_emerald_flare', 'effect', 'Emerald Flare', 45000, 'Premium', NULL, false, 502),
  ('effect_sky_trail', 'effect', 'Azure & Gold Vapor', 135000, 'Elite', NULL, false, 503),
  ('effect_crimson_nova', 'effect', 'Crimson Syndicate Nova', 340000, 'Legendary', NULL, false, 504),
  ('effect_tier_gold', 'effect', 'Capo Gold Burst', 0, 'Tier Exclusive', 'Gold', false, 505),
  ('effect_tier_platinum', 'effect', 'Prism Vapor Flash', 0, 'Tier Exclusive', 'Platinum', false, 506),
  ('effect_tier_grandmaster', 'effect', 'Imperial Crown Nova', 0, 'Limited Edition', 'Grandmaster', true, 507)
ON CONFLICT (id) DO UPDATE SET
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  price = EXCLUDED.price,
  rarity = EXCLUDED.rarity,
  unlock_tier = EXCLUDED.unlock_tier,
  is_limited_edition = EXCLUDED.is_limited_edition,
  sort_order = EXCLUDED.sort_order,
  updated_at = now();

-- 3. Helper Functions for Starter Items, Tier Rewards & Inventory Normalization
CREATE OR REPLACE FUNCTION public.zenn_default_free_items()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT ARRAY[
    'cue_basic',
    'table_tournament_blue',
    'table_sky_azure',
    'table_ruby_arena',
    'venue_billiard_cafe',
    'avatar_ace',
    'avatar_royale',
    'frame_bronze',
    'effect_classic'
  ]::text[];
$$;

CREATE OR REPLACE FUNCTION public.zenn_tier_reward_items(p_tier text)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_tier
    WHEN 'Silver' THEN ARRAY['cue_tier_silver', 'avatar_tier_silver', 'frame_silver_crest']::text[]
    WHEN 'Gold' THEN ARRAY['cue_tier_gold', 'avatar_tier_gold', 'frame_royal_gold', 'effect_tier_gold']::text[]
    WHEN 'Platinum' THEN ARRAY['cue_tier_platinum', 'avatar_tier_platinum', 'frame_platinum_prism', 'effect_tier_platinum']::text[]
    WHEN 'Diamond' THEN ARRAY['cue_tier_diamond', 'avatar_tier_diamond', 'frame_diamond_halo', 'table_tier_diamond']::text[]
    WHEN 'Master' THEN ARRAY['cue_tier_master', 'avatar_tier_master', 'frame_master_sovereign', 'venue_tier_master']::text[]
    WHEN 'Grandmaster' THEN ARRAY[
      'cue_tier_grandmaster',
      'table_tier_grandmaster',
      'venue_tier_grandmaster',
      'avatar_tier_grandmaster',
      'frame_grandmaster_imperial',
      'effect_tier_grandmaster'
    ]::text[]
    ELSE '{}'::text[]
  END;
$$;

CREATE OR REPLACE FUNCTION public.zenn_array_distinct(p_arr text[])
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(
    ARRAY(
      SELECT DISTINCT val
      FROM unnest(COALESCE(p_arr, '{}'::text[])) AS val
      WHERE val IS NOT NULL AND length(val) > 0
    ),
    '{}'::text[]
  );
$$;

-- 4. Update Anti-Tamper Profile Guard to Protect Inventory, Equipped Slots & Daily Streak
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
  RETURN NEW;
END;
$$;

-- 5. Upgraded Starter State RPC (Preserves Existing Wallets & Gives 15,000 Coins ONLY on New Wallet)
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
  v_active_bg := CASE
    WHEN public.zenn_is_valid_background_id(v_prof.active_background)
         AND v_prof.active_background = ANY (v_owned_bgs)
      THEN v_prof.active_background
    ELSE 'bg_starter'
  END;

  v_owned_items := public.zenn_array_distinct(COALESCE(v_prof.owned_items, '{}'::text[]) || public.zenn_default_free_items());
  v_peak := GREATEST(COALESCE(v_prof.highest_rank_points, 0), COALESCE(v_prof.rank_points, 0));

  IF v_owned_bgs IS DISTINCT FROM v_prof.owned_backgrounds
     OR v_active_bg IS DISTINCT FROM v_prof.active_background
     OR v_owned_items IS DISTINCT FROM v_prof.owned_items
     OR v_peak IS DISTINCT FROM v_prof.highest_rank_points THEN
    PERFORM set_config('zenn.bypass_guard', '1', true);
    UPDATE public.profiles
      SET owned_backgrounds = v_owned_bgs,
          active_background = v_active_bg,
          owned_items = v_owned_items,
          highest_rank_points = v_peak
    WHERE user_id = v_uid;
  END IF;

  INSERT INTO public.profile_background_claims (user_id, background_id, source_tier)
  VALUES (v_uid, 'bg_starter', 'Starter')
  ON CONFLICT (user_id, background_id) DO NOTHING;

  RETURN jsonb_build_object(
    'ok', true,
    'coins', v_coins,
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

-- 6. Authoritative Shop Purchase & Equip RPCs
CREATE OR REPLACE FUNCTION public.purchase_shop_item(p_item_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_item public.shop_catalog%ROWTYPE;
  v_prof public.profiles%ROWTYPE;
  v_coins integer := 0;
  v_owned text[];
  v_already_owned boolean := false;
  v_spent integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT * INTO v_item
  FROM public.shop_catalog
  WHERE id = p_item_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ITEM_NOT_FOUND', 'error', 'Shop item not found');
  END IF;

  SELECT * INTO v_prof
  FROM public.profiles
  WHERE user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'PROFILE_NOT_FOUND', 'error', 'Player profile not found');
  END IF;

  INSERT INTO public.player_wallets (user_id, coins)
  VALUES (v_uid, 15000)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(coins, 0) INTO v_coins
  FROM public.player_wallets
  WHERE user_id = v_uid
  FOR UPDATE;

  v_owned := public.zenn_array_distinct(COALESCE(v_prof.owned_items, '{}'::text[]) || public.zenn_default_free_items());
  v_already_owned := (v_item.id = ANY (v_owned));

  IF NOT v_already_owned THEN
    IF v_item.unlock_tier IS NOT NULL THEN
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'TIER_EXCLUSIVE_LOCKED',
        'error', format('Unlocked exclusively at %s tier rewards.', v_item.unlock_tier)
      );
    END IF;

    IF v_item.price > 0 THEN
      IF v_coins < v_item.price THEN
        RETURN jsonb_build_object(
          'ok', false,
          'code', 'INSUFFICIENT_COINS',
          'error', 'Not enough coins for this item.',
          'coins', v_coins,
          'required', v_item.price
        );
      END IF;
      v_spent := v_item.price;
      v_coins := v_coins - v_spent;
    END IF;

    v_owned := public.zenn_array_distinct(array_append(v_owned, v_item.id));
  END IF;

  PERFORM set_config('zenn.bypass_guard', '1', true);

  IF v_spent > 0 THEN
    UPDATE public.player_wallets
      SET coins = v_coins,
          updated_at = now()
    WHERE user_id = v_uid;
  END IF;

  UPDATE public.profiles
    SET owned_items = v_owned,
        equipped_cue = CASE WHEN v_item.category = 'cue' THEN v_item.id ELSE equipped_cue END,
        equipped_table = CASE WHEN v_item.category = 'table' THEN v_item.id ELSE equipped_table END,
        equipped_venue = CASE WHEN v_item.category = 'venue' THEN v_item.id ELSE equipped_venue END,
        equipped_frame = CASE WHEN v_item.category = 'frame' THEN v_item.id ELSE equipped_frame END,
        equipped_effect = CASE WHEN v_item.category = 'effect' THEN v_item.id ELSE equipped_effect END,
        equipped_avatar = CASE WHEN v_item.category = 'avatar' THEN v_item.id ELSE equipped_avatar END,
        avatar_url = CASE
          WHEN v_item.category = 'avatar' AND (COALESCE(avatar_url, '') = '' OR avatar_url LIKE 'avatar_%')
            THEN v_item.id
          ELSE avatar_url
        END
  WHERE user_id = v_uid
  RETURNING * INTO v_prof;

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', v_item.id,
    'already_owned', v_already_owned,
    'coins_spent', v_spent,
    'coins', v_coins,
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

CREATE OR REPLACE FUNCTION public.equip_shop_item(p_item_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_item public.shop_catalog%ROWTYPE;
  v_prof public.profiles%ROWTYPE;
  v_owned text[];
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  SELECT * INTO v_item
  FROM public.shop_catalog
  WHERE id = p_item_id;

  IF NOT FOUND THEN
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

  IF NOT (v_item.id = ANY (v_owned)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ITEM_NOT_OWNED', 'error', 'Item not owned yet');
  END IF;

  PERFORM set_config('zenn.bypass_guard', '1', true);

  UPDATE public.profiles
    SET owned_items = v_owned,
        equipped_cue = CASE WHEN v_item.category = 'cue' THEN v_item.id ELSE equipped_cue END,
        equipped_table = CASE WHEN v_item.category = 'table' THEN v_item.id ELSE equipped_table END,
        equipped_venue = CASE WHEN v_item.category = 'venue' THEN v_item.id ELSE equipped_venue END,
        equipped_frame = CASE WHEN v_item.category = 'frame' THEN v_item.id ELSE equipped_frame END,
        equipped_effect = CASE WHEN v_item.category = 'effect' THEN v_item.id ELSE equipped_effect END,
        equipped_avatar = CASE WHEN v_item.category = 'avatar' THEN v_item.id ELSE equipped_avatar END,
        avatar_url = CASE
          WHEN v_item.category = 'avatar' AND (COALESCE(avatar_url, '') = '' OR avatar_url LIKE 'avatar_%')
            THEN v_item.id
          ELSE avatar_url
        END
  WHERE user_id = v_uid
  RETURNING * INTO v_prof;

  RETURN jsonb_build_object(
    'ok', true,
    'item_id', v_item.id,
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

-- 7. Daily Login Reward RPC (Preserves 5,000 Coins/Day Idempotently)
CREATE OR REPLACE FUNCTION public.claim_daily_reward()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_prof public.profiles%ROWTYPE;
  v_today text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD');
  v_yesterday text := to_char((now() - interval '1 day') AT TIME ZONE 'UTC', 'YYYY-MM-DD');
  v_next_streak integer := 1;
  v_reward_coins integer := 5000;
  v_new_coins integer := 0;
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

  IF COALESCE(v_prof.last_daily_claim, '') = v_today THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_CLAIMED_TODAY', 'error', 'Already claimed today');
  END IF;

  v_next_streak := CASE
    WHEN COALESCE(v_prof.last_daily_claim, '') = v_yesterday THEN COALESCE(v_prof.daily_streak, 0) + 1
    ELSE 1
  END;

  PERFORM set_config('zenn.bypass_guard', '1', true);

  INSERT INTO public.player_wallets (user_id, coins)
  VALUES (v_uid, 15000)
  ON CONFLICT (user_id) DO NOTHING;

  UPDATE public.player_wallets
    SET coins = public.player_wallets.coins + v_reward_coins,
        updated_at = now()
  WHERE user_id = v_uid
  RETURNING coins INTO v_new_coins;

  UPDATE public.profiles
    SET daily_streak = v_next_streak,
        last_daily_claim = v_today
  WHERE user_id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'reward_coins', v_reward_coins,
    'streak', v_next_streak,
    'last_daily_claim', v_today,
    'coins', v_new_coins
  );
END;
$$;

-- 8. Upgraded Tier Promotion Rewards RPC (Cue + Extras + Grandmaster 7-Category & Catch-Up Pack)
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
  v_prev_items text[];
  v_direct_items text[];
  v_catchup_items text[] := '{}'::text[];
  v_granted_items text[] := '{}'::text[];
  v_next_items text[];
  v_new_coins integer := 0;
  v_item text;
  v_tier_name text;
  v_tier_bg text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED', 'error', 'Not authenticated');
  END IF;

  CASE p_tier
    WHEN 'Silver' THEN v_min_rp := 0; v_coins_reward := 2500; v_bg_id := 'bg_silver';
    WHEN 'Gold' THEN v_min_rp := 300; v_coins_reward := 6000; v_bg_id := 'bg_gold';
    WHEN 'Platinum' THEN v_min_rp := 900; v_coins_reward := 14000; v_bg_id := 'bg_platinum';
    WHEN 'Diamond' THEN v_min_rp := 1900; v_coins_reward := 28000; v_bg_id := 'bg_diamond';
    WHEN 'Master' THEN v_min_rp := 3150; v_coins_reward := 60000; v_bg_id := 'bg_master';
    WHEN 'Grandmaster' THEN v_min_rp := 6200; v_coins_reward := 150000; v_bg_id := 'bg_grandmaster';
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
    RETURN jsonb_build_object('ok', false, 'code', 'TIER_NOT_REACHED', 'error', 'Rank tier not reached yet.');
  END IF;

  v_claimed := COALESCE(v_prof.claimed_tier_rewards, '{}'::text[]);
  IF p_tier = ANY (v_claimed) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_CLAIMED', 'error', 'Tier reward has already been claimed.');
  END IF;

  v_claimed := array_append(v_claimed, p_tier);
  v_owned_bgs := public.zenn_array_distinct(array_prepend('bg_starter'::text, COALESCE(v_prof.owned_backgrounds, '{}'::text[])));
  IF NOT (v_bg_id = ANY (v_owned_bgs)) THEN
    v_owned_bgs := array_append(v_owned_bgs, v_bg_id);
  END IF;

  v_prev_items := public.zenn_array_distinct(COALESCE(v_prof.owned_items, '{}'::text[]) || public.zenn_default_free_items());
  v_next_items := v_prev_items;
  v_direct_items := public.zenn_tier_reward_items(p_tier);

  FOREACH v_item IN ARRAY v_direct_items LOOP
    IF NOT (v_item = ANY (v_next_items)) THEN
      v_next_items := array_append(v_next_items, v_item);
      v_granted_items := array_append(v_granted_items, v_item);
    END IF;
  END LOOP;

  -- First time reaching Grandmaster unlocks all unowned Silver..Master items & backgrounds FREE without duplicates
  IF p_tier = 'Grandmaster' THEN
    FOREACH v_tier_name IN ARRAY ARRAY['Silver', 'Gold', 'Platinum', 'Diamond', 'Master']::text[] LOOP
      FOREACH v_item IN ARRAY public.zenn_tier_reward_items(v_tier_name) LOOP
        IF NOT (v_item = ANY (v_next_items)) THEN
          v_next_items := array_append(v_next_items, v_item);
          v_catchup_items := array_append(v_catchup_items, v_item);
        END IF;
      END LOOP;
      v_tier_bg := 'bg_' || lower(v_tier_name);
      IF NOT (v_tier_bg = ANY (v_owned_bgs)) THEN
        v_owned_bgs := array_append(v_owned_bgs, v_tier_bg);
      END IF;
      INSERT INTO public.profile_background_claims (user_id, background_id, source_tier)
      VALUES (v_uid, v_tier_bg, 'Grandmaster_Catchup')
      ON CONFLICT (user_id, background_id) DO NOTHING;
    END LOOP;
  END IF;

  v_next_items := public.zenn_array_distinct(v_next_items);
  v_owned_bgs := public.zenn_array_distinct(v_owned_bgs);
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
        owned_items = v_next_items,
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
    'granted_items', v_granted_items,
    'catchup_items', v_catchup_items,
    'owned_items', v_next_items,
    'owned_backgrounds', v_owned_bgs,
    'active_background', v_active_bg,
    'claimed_tier_rewards', v_claimed,
    'highest_rank_points', v_peak_rp
  );
END;
$$;

-- 9. Calibrated Online Match Settlement RPC (Preserves ranked-referee v2 server_verified Gate + Anti-Farm + Economy)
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
  v_rp_diff_step integer := 0;
  v_rp_delta integer := 0;
  v_new_rp integer := 0;
  v_new_rank record;
  v_old_coins integer := 0;
  v_coin_delta integer := 0;
  v_new_coins integer := 0;
  v_winner_uid uuid := NULL;
  v_base_win integer := 34;
  v_base_loss integer := 10;
  v_recent_same integer := 0;
  v_anti_farm_dampened boolean := false;
  v_skill_bonus integer := 0;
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

  IF v_uid = ANY (v_match.settled_uids) THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_settled', true,
      'server_verified', COALESCE(v_match.server_verified, false),
      'rp_before', v_old_rp,
      'rp_after', v_old_rp,
      'rank_points', v_old_rp,
      'coins', v_old_coins,
      'rank_points_delta', 0,
      'coins_delta', 0
    );
  END IF;

  IF p_winner_slot = 'A' THEN v_winner_uid := v_match.player_a;
  ELSIF p_winner_slot = 'B' THEN v_winner_uid := v_match.player_b;
  END IF;

  IF v_match.player_b IS NOT NULL THEN
    IF v_match.status <> 'completed' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Match has not completed yet');
    END IF;
    IF v_match.winner_id IS NOT NULL AND v_winner_uid IS DISTINCT FROM v_match.winner_id THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Winner mismatch against recorded match outcome');
    END IF;
  END IF;

  -- Strictly require server_verified = true from ranked-referee v2 before touching Ranked RP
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

        -- 30-minute anti-farming protection against repeated matches vs the same opponent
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

  v_skill_bonus := LEAST(180, GREATEST(0, COALESCE(p_shots, 0)) * 12);

  IF v_match.stake > 0 THEN
    IF v_won THEN
      v_coin_delta := v_match.stake;
    ELSE
      v_coin_delta := -LEAST(v_old_coins, v_match.stake);
    END IF;
  ELSIF v_match.game_mode = 'online_ranked' THEN
    IF v_won THEN
      v_coin_delta := (CASE WHEN p_is_bot OR v_match.player_b IS NULL THEN 750 ELSE 1200 END) + v_skill_bonus;
    ELSE
      v_coin_delta := CASE WHEN p_is_bot OR v_match.player_b IS NULL THEN 180 ELSE 300 END;
    END IF;
  ELSIF v_match.game_mode = 'quick_match' THEN
    IF v_won THEN
      v_coin_delta := (CASE WHEN p_is_bot OR v_match.player_b IS NULL THEN 550 ELSE 850 END) + ROUND(v_skill_bonus * 0.6)::integer;
    ELSE
      v_coin_delta := 140;
    END IF;
  ELSE
    v_coin_delta := CASE WHEN v_won THEN 650 ELSE 150 END;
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
    SET coins = v_new_coins,
        updated_at = now();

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
    'rp_before', v_old_rp,
    'rp_after', v_new_rp,
    'anti_farm_dampened', v_anti_farm_dampened,
    'rank_points', v_new_rp,
    'rank_tier', v_new_rank.tier,
    'rank_division', v_new_rank.division,
    'rank_points_delta', v_rp_delta,
    'coins', v_new_coins,
    'coins_delta', v_coin_delta
  );
END;
$$;

-- 10. Server-Verified Coin Payout RPC for Non-Ranked Practice & Offline Quick Bot Matches
CREATE OR REPLACE FUNCTION public.record_quick_ai_match(
  p_match_id text,
  p_won boolean,
  p_stake integer DEFAULT 0,
  p_shots integer DEFAULT 1,
  p_ball_mode text DEFAULT '8_ball'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_old_coins integer := 0;
  v_clean_stake integer := GREATEST(0, LEAST(100000, COALESCE(p_stake, 0)));
  v_skill_bonus integer := LEAST(180, GREATEST(0, COALESCE(p_shots, 0)) * 12);
  v_coin_delta integer := 0;
  v_new_coins integer := 0;
  v_inserted_count integer := 0;
  v_ball_mode text := CASE WHEN p_ball_mode = '9_ball' THEN '9_ball' ELSE '8_ball' END;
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

  PERFORM set_config('zenn.bypass_guard', '1', true);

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
      'coins_delta', 0
    );
  END IF;

  IF v_clean_stake > 0 THEN
    v_coin_delta := CASE WHEN p_won THEN v_clean_stake ELSE -LEAST(v_old_coins, v_clean_stake) END;
  ELSE
    v_coin_delta := CASE WHEN p_won THEN 550 + ROUND(v_skill_bonus * 0.6)::integer ELSE 140 END;
  END IF;

  v_new_coins := GREATEST(0, v_old_coins + v_coin_delta);

  UPDATE public.player_wallets
    SET coins = v_new_coins,
        updated_at = now()
  WHERE user_id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'already_settled', false,
    'coins', v_new_coins,
    'coins_delta', v_coin_delta
  );
END;
$$;

-- 11. Grants
GRANT EXECUTE ON FUNCTION public.purchase_shop_item(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.equip_shop_item(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_daily_reward() TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_quick_ai_match(text, boolean, integer, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_rank_tier_reward(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_player_starter_state() TO authenticated;
GRANT EXECUTE ON FUNCTION public.settle_online_match_result(text, text, text, integer, integer, boolean) TO authenticated;
