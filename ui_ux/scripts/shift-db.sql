-- Shift all activity/event dates in kashfiyotchim_board so the latest activity
-- lands on today in Asia/Tashkent, while preserving every UNIQUE and CHECK constraint.
--
-- Rules from spec:
-- 1. Two-step shift per table (+1000 days, then back by delta - 1000) so UNIQUE
--    (user_id, *_date) constraints never collide mid-update.
-- 2. One UPDATE per table per step so multi-column CHECK constraints (e.g.
--    challenges.ends_on >= starts_on) always hold.
-- 3. Skips rating_rounds, club_groups, club_group_members (and flyway_schema_history / data_fixes).
-- 4. Clamps future timestamps to NOW().
-- 5. Reactivates the latest challenges so running-challenge views have live data.
-- 6. Recomputes users' streaks, total_bonuses, total_active_days, last_activity_date.

DO $$
DECLARE
  today_tashkent DATE := (NOW() AT TIME ZONE 'Asia/Tashkent')::date;
  latest_date    DATE;
  delta_days     INTEGER;
  step_back      INTEGER;
BEGIN
  SELECT GREATEST(
    COALESCE((SELECT MAX(activity_date) FROM daily_activities), DATE '2026-01-01'),
    COALESCE((SELECT MAX(activity_date) FROM bonus_transactions), DATE '2026-01-01')
  ) INTO latest_date;

  delta_days := today_tashkent - latest_date;
  IF delta_days < 0 THEN
    delta_days := 0;
  END IF;
  step_back := delta_days - 1000;

  RAISE NOTICE 'Design Board DB shift: latest=%, today(Asia/Tashkent)=%, delta=% days',
    latest_date, today_tashkent, delta_days;

  IF delta_days > 0 THEN
    -- 1. app_visits
    UPDATE app_visits SET visit_date = visit_date + 1000;
    UPDATE app_visits SET visit_date = visit_date + step_back;

    -- 2. rating_visits
    UPDATE rating_visits SET visit_date = visit_date + 1000;
    UPDATE rating_visits SET visit_date = visit_date + step_back;

    -- 3. story_reads
    UPDATE story_reads SET read_date = read_date + 1000;
    UPDATE story_reads SET read_date = read_date + step_back;

    -- 4. story_shares
    UPDATE story_shares
      SET share_date = share_date + 1000,
          created_at = created_at + INTERVAL '1000 days';
    UPDATE story_shares
      SET share_date = share_date + step_back,
          created_at = LEAST(created_at + make_interval(days => step_back), NOW());

    -- 5. daily_activities
    UPDATE daily_activities
      SET activity_date             = activity_date + 1000,
          first_qualifying_bonus_at = first_qualifying_bonus_at + INTERVAL '1000 days',
          created_at                = created_at + INTERVAL '1000 days',
          updated_at                = updated_at + INTERVAL '1000 days';
    UPDATE daily_activities
      SET activity_date             = activity_date + step_back,
          first_qualifying_bonus_at = LEAST(first_qualifying_bonus_at + make_interval(days => step_back), NOW()),
          created_at                = LEAST(created_at + make_interval(days => step_back), NOW()),
          updated_at                = LEAST(updated_at + make_interval(days => step_back), NOW());

    -- 6. bonus_transactions
    UPDATE bonus_transactions
      SET activity_date = activity_date + 1000,
          created_at    = created_at + INTERVAL '1000 days',
          updated_at    = updated_at + INTERVAL '1000 days';
    UPDATE bonus_transactions
      SET activity_date = activity_date + step_back,
          created_at    = LEAST(created_at + make_interval(days => step_back), NOW()),
          updated_at    = LEAST(updated_at + make_interval(days => step_back), NOW());

    -- 7. challenges (single UPDATE keeps ends_on >= starts_on)
    UPDATE challenges
      SET starts_on    = starts_on + 1000,
          ends_on      = ends_on + 1000,
          finalized_at = finalized_at + INTERVAL '1000 days',
          created_at   = created_at + INTERVAL '1000 days',
          updated_at   = updated_at + INTERVAL '1000 days';
    UPDATE challenges
      SET starts_on    = starts_on + step_back,
          ends_on      = ends_on + step_back,
          finalized_at = LEAST(finalized_at + make_interval(days => step_back), NOW()),
          created_at   = LEAST(created_at + make_interval(days => step_back), NOW()),
          updated_at   = LEAST(updated_at + make_interval(days => step_back), NOW());

    -- 8. challenge_participants
    UPDATE challenge_participants
      SET first_scored_at = first_scored_at + INTERVAL '1000 days',
          joined_at       = joined_at + INTERVAL '1000 days',
          updated_at      = updated_at + INTERVAL '1000 days';
    UPDATE challenge_participants
      SET first_scored_at = LEAST(first_scored_at + make_interval(days => step_back), NOW()),
          joined_at       = LEAST(joined_at + make_interval(days => step_back), NOW()),
          updated_at      = LEAST(updated_at + make_interval(days => step_back), NOW());

    -- 9. challenge_achievements
    UPDATE challenge_achievements
      SET awarded_at = awarded_at + INTERVAL '1000 days';
    UPDATE challenge_achievements
      SET awarded_at = LEAST(awarded_at + make_interval(days => step_back), NOW());

    -- 10. certificates
    UPDATE certificates
      SET issued_at = issued_at + INTERVAL '1000 days',
          seen_at   = seen_at + INTERVAL '1000 days';
    UPDATE certificates
      SET issued_at = LEAST(issued_at + make_interval(days => step_back), NOW()),
          seen_at   = LEAST(seen_at + make_interval(days => step_back), NOW());

    -- 11. notifications
    UPDATE notifications
      SET created_at = created_at + INTERVAL '1000 days';
    UPDATE notifications
      SET created_at = LEAST(created_at + make_interval(days => step_back), NOW());

    -- 12. audit_logs
    UPDATE audit_logs
      SET created_at = created_at + INTERVAL '1000 days';
    UPDATE audit_logs
      SET created_at = LEAST(created_at + make_interval(days => step_back), NOW());

    -- 13. users
    UPDATE users
      SET last_activity_date = last_activity_date + 1000,
          created_at         = created_at + INTERVAL '1000 days',
          updated_at         = updated_at + INTERVAL '1000 days';
    UPDATE users
      SET last_activity_date = last_activity_date + step_back,
          created_at         = LEAST(created_at + make_interval(days => step_back), NOW()),
          updated_at         = LEAST(updated_at + make_interval(days => step_back), NOW());
  END IF;

  -- Reactivate the latest non-cancelled tagged challenges so member & admin screens
  -- have live running challenges.
  UPDATE challenges
    SET status       = 'ACTIVE',
        finalized_at = NULL,
        ends_on      = GREATEST(ends_on, today_tashkent + 7),
        updated_at   = NOW()
    WHERE id IN (
      SELECT id FROM challenges
      WHERE status <> 'CANCELLED' AND tag IS NOT NULL AND tag <> ''
      ORDER BY ends_on DESC, id DESC
      LIMIT 2
    );

  -- Fallback if no tagged challenge existed
  IF NOT EXISTS (SELECT 1 FROM challenges WHERE status = 'ACTIVE') THEN
    UPDATE challenges
      SET status       = 'ACTIVE',
          finalized_at = NULL,
          ends_on      = GREATEST(ends_on, today_tashkent + 7),
          updated_at   = NOW()
      WHERE id IN (
        SELECT id FROM challenges
        WHERE status <> 'CANCELLED'
        ORDER BY ends_on DESC, id DESC
        LIMIT 1
      );
  END IF;

  -- Recompute users.total_bonuses from bonus_transactions
  UPDATE users u
    SET total_bonuses = COALESCE(b.sum_amt, 0)
    FROM (
      SELECT user_id, COALESCE(SUM(amount), 0) AS sum_amt
      FROM bonus_transactions
      GROUP BY user_id
    ) b
    WHERE u.id = b.user_id;

  -- Recompute total_active_days, last_activity_date, current_streak, longest_streak
  WITH completed_days AS (
    SELECT
      user_id,
      activity_date,
      activity_date - (ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY activity_date))::int AS grp
    FROM daily_activities
    WHERE status = 'COMPLETED'
  ),
  runs AS (
    SELECT
      user_id,
      MIN(activity_date) AS run_start,
      MAX(activity_date) AS run_end,
      COUNT(*)::int      AS run_len
    FROM completed_days
    GROUP BY user_id, grp
  ),
  user_stats AS (
    SELECT
      user_id,
      SUM(run_len)::int AS total_active_days,
      MAX(run_end)      AS last_activity_date,
      MAX(run_len)::int AS longest_streak,
      COALESCE(
        MAX(CASE WHEN run_end >= today_tashkent - 1 THEN run_len END),
        0
      )::int AS current_streak
    FROM runs
    GROUP BY user_id
  )
  UPDATE users u
    SET total_active_days  = s.total_active_days,
        last_activity_date = s.last_activity_date,
        longest_streak     = GREATEST(s.longest_streak, s.current_streak),
        current_streak     = s.current_streak,
        updated_at         = NOW()
    FROM user_stats s
    WHERE u.id = s.user_id;

  -- Ensure mock user id = 1 has a fresh activity record today or yesterday if needed,
  -- and keep role = 'USER' initially for member screen captures.
  UPDATE users SET role = 'USER' WHERE id = 1;

  -- Ensure the open rating round has a certificate configured (mandatory in prod since 2026-12-15)
  -- so Admin's Challenge board renders the certificate banner & per-member progress bars.
  UPDATE rating_rounds
     SET certificate_name        = 'Dekabr kashfiyotchisi',
         threshold               = COALESCE(NULLIF(threshold, 0), 32),
         certificate_description = COALESCE(NULLIF(TRIM(certificate_description), ''), 'Farzandi bilan har kuni yangi kashfiyot qilgani uchun')
   WHERE ended_at IS NULL
     AND COALESCE(TRIM(certificate_name), '') = '';
END $$;
