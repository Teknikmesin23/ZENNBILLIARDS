-- ============================================================================
-- ZENN BILLIARD — Safe Fake / Test / Anonymous Account Cleanup & Server Filter
-- Run manually in Supabase SQL Editor (Project: quvhqhgbxcdrjebniesm).
-- Keeps ALL real Google & Email human accounts intact (e.g. ZENN BILLIARD,
-- SKYLINE PROJECT, and any real player).
-- ============================================================================

-- STEP 1 (PREVIEW ONLY): Inspect which accounts match cleanup vs kept accounts.
SELECT
  p.user_id,
  p.player_id,
  p.display_name,
  u.email,
  COALESCE(u.is_anonymous, false) AS is_anonymous,
  CASE
    WHEN COALESCE(u.is_anonymous, false) = true THEN 'REMOVE (anonymous guest)'
    WHEN p.display_name ~* '^(Guest([_ .-]*[0-9A-Za-z]+)?|Anonymous([_ .-]*[0-9A-Za-z]+)?|ChatInspect|HostChatCheck|ZennVerify|HostRoom[A-Z0-9]*|SKYLINE[ _.-]+OPPONENT[ _.-]+[A-Z0-9]+|ZENN[ _.-]+PLAYER[ _.-]+[A-Z0-9]+|TestPlayer[0-9]*|(Zenn)?Tester[0-9]*|(test|tester|qa|demo|dummy|fake|staging|sandbox|mock|seed|sample|debug|probe|smoke|audit|playwright|cypress|puppeteer|e2e)([_ .-]*[0-9A-Za-z._-]+)?|(chat|host|room|lobby|auth|oauth|ranked|quick|match|shop|profile|rank|ui|zenn|client|player|bot)+(check|inspect|verify|probe|smoke|audit|debug)[0-9]*)$'
      OR p.display_name ~* '\b(opponent|player)\s+[ab12]\b'
      THEN 'REMOVE (fake / QA / test account)'
    ELSE 'KEEP (real player)'
  END AS action
FROM public.profiles p
LEFT JOIN auth.users u ON u.id = p.user_id
ORDER BY action DESC, p.created_at DESC;

-- ============================================================================
-- STEP 2: Permanently delete ONLY anonymous guests & fake/QA/test accounts
-- (Run after reviewing STEP 1 output above.)
-- ============================================================================
BEGIN;

CREATE TEMP TABLE _zenn_fake_users ON COMMIT DROP AS
SELECT p.user_id
FROM public.profiles p
LEFT JOIN auth.users u ON u.id = p.user_id
WHERE COALESCE(u.is_anonymous, false) = true
   OR p.display_name ~* '^(Guest([_ .-]*[0-9A-Za-z]+)?|Anonymous([_ .-]*[0-9A-Za-z]+)?|ChatInspect|HostChatCheck|ZennVerify|HostRoom[A-Z0-9]*|SKYLINE[ _.-]+OPPONENT[ _.-]+[A-Z0-9]+|ZENN[ _.-]+PLAYER[ _.-]+[A-Z0-9]+|TestPlayer[0-9]*|(Zenn)?Tester[0-9]*|(test|tester|qa|demo|dummy|fake|staging|sandbox|mock|seed|sample|debug|probe|smoke|audit|playwright|cypress|puppeteer|e2e)([_ .-]*[0-9A-Za-z._-]+)?|(chat|host|room|lobby|auth|oauth|ranked|quick|match|shop|profile|rank|ui|zenn|client|player|bot)+(check|inspect|verify|probe|smoke|audit|debug)[0-9]*)$'
   OR p.display_name ~* '\b(opponent|player)\s+[ab12]\b';

-- Remove references in dependent tables cleanly
DELETE FROM public.friend_requests
WHERE sender_id IN (SELECT user_id FROM _zenn_fake_users)
   OR recipient_id IN (SELECT user_id FROM _zenn_fake_users);

DELETE FROM public.game_room_players
WHERE user_id IN (SELECT user_id FROM _zenn_fake_users);

DELETE FROM public.match_results
WHERE player_id IN (SELECT user_id FROM _zenn_fake_users)
   OR opponent_user_id IN (SELECT user_id FROM _zenn_fake_users);

DELETE FROM public.player_wallets
WHERE user_id IN (SELECT user_id FROM _zenn_fake_users);

DELETE FROM public.profiles
WHERE user_id IN (SELECT user_id FROM _zenn_fake_users);

DELETE FROM auth.users
WHERE id IN (SELECT user_id FROM _zenn_fake_users);

COMMIT;

-- ============================================================================
-- STEP 3: Server-side RPC so future anonymous Guests NEVER show up in
-- Friends & Nearby Players or Leaderboard, even if they pick custom nicknames.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_real_registered_players(p_limit integer DEFAULT 100)
RETURNS TABLE (
  user_id uuid,
  player_id text,
  display_name text,
  avatar_url text,
  rank_tier text,
  rank_division text,
  rank_points integer,
  created_at timestamptz,
  auth_provider text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT
    p.user_id,
    p.player_id,
    p.display_name,
    p.avatar_url,
    p.rank_tier,
    p.rank_division,
    p.rank_points,
    p.created_at,
    CASE
      WHEN COALESCE(u.raw_app_meta_data->>'provider', '') = 'google' THEN 'google'
      ELSE 'email'
    END AS auth_provider
  FROM public.profiles p
  INNER JOIN auth.users u ON u.id = p.user_id
  WHERE COALESCE(u.is_anonymous, false) = false
    AND u.deleted_at IS NULL
    AND p.display_name !~* '^(Guest([_ .-]*[0-9A-Za-z]+)?|Anonymous([_ .-]*[0-9A-Za-z]+)?|ChatInspect|HostChatCheck|ZennVerify|HostRoom[A-Z0-9]*|SKYLINE[ _.-]+OPPONENT[ _.-]+[A-Z0-9]+|ZENN[ _.-]+PLAYER[ _.-]+[A-Z0-9]+|TestPlayer[0-9]*|(Zenn)?Tester[0-9]*|(test|tester|qa|demo|dummy|fake|staging|sandbox|mock|seed|sample|debug|probe|smoke|audit|playwright|cypress|puppeteer|e2e)([_ .-]*[0-9A-Za-z._-]+)?|(chat|host|room|lobby|auth|oauth|ranked|quick|match|shop|profile|rank|ui|zenn|client|player|bot)+(check|inspect|verify|probe|smoke|audit|debug)[0-9]*)$'
    AND p.display_name !~* '\b(opponent|player)\s+[ab12]\b'
  ORDER BY p.rank_points DESC, p.created_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200);
$$;

REVOKE ALL ON FUNCTION public.get_real_registered_players(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_real_registered_players(integer) TO authenticated;
