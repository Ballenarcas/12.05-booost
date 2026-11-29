-- Account deletion: removes a user and everything they created, in one transaction.
-- Several older tables (meals, workouts, routines, workout_plans, subscriptions...) do not cascade
-- from public.users, so every table is cleared here explicitly, children before parents.
-- Tables a project has not created yet are skipped, so the function works before every migration ran.
-- Stored photos are removed by the backend after this succeeds.
-- Run once in the Supabase SQL editor. Re-running is safe.

CREATE OR REPLACE FUNCTION public.delete_user_account(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    by_user TEXT;
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'p_user_id is required';
    END IF;

    -- Community: their likes and comments anywhere, and everything on their own posts. Deleting rows
    -- one by one runs the counter triggers, so other people's posts keep correct like counts.
    IF to_regclass('public.social_posts') IS NOT NULL THEN
        IF to_regclass('public.social_post_likes') IS NOT NULL THEN
            DELETE FROM public.social_post_likes
            WHERE user_id = p_user_id
               OR post_id IN (SELECT id FROM public.social_posts WHERE user_id = p_user_id);
        END IF;
        IF to_regclass('public.social_comments') IS NOT NULL THEN
            DELETE FROM public.social_comments
            WHERE user_id = p_user_id
               OR post_id IN (SELECT id FROM public.social_posts WHERE user_id = p_user_id);
        END IF;
    END IF;
    IF to_regclass('public.social_follows') IS NOT NULL THEN
        DELETE FROM public.social_follows WHERE follower_id = p_user_id OR followee_id = p_user_id;
    END IF;
    IF to_regclass('public.social_blocks') IS NOT NULL THEN
        DELETE FROM public.social_blocks WHERE blocker_id = p_user_id OR blocked_id = p_user_id;
    END IF;
    IF to_regclass('public.social_posts') IS NOT NULL THEN
        DELETE FROM public.social_posts WHERE user_id = p_user_id;
    END IF;

    -- Children of the user's own rows.
    IF to_regclass('public.meal_ingredients') IS NOT NULL AND to_regclass('public.meals') IS NOT NULL THEN
        DELETE FROM public.meal_ingredients
        WHERE meal_id IN (SELECT id FROM public.meals WHERE user_id = p_user_id);
    END IF;
    IF to_regclass('public.workout_sets') IS NOT NULL AND to_regclass('public.workouts') IS NOT NULL THEN
        DELETE FROM public.workout_sets
        WHERE workout_id IN (SELECT id FROM public.workouts WHERE user_id = p_user_id);
    END IF;
    IF to_regclass('public.routine_exercises') IS NOT NULL AND to_regclass('public.routines') IS NOT NULL THEN
        DELETE FROM public.routine_exercises
        WHERE routine_id IN (SELECT id FROM public.routines WHERE user_id = p_user_id);
    END IF;
    IF to_regclass('public.ai_chat_messages') IS NOT NULL AND to_regclass('public.ai_chat_conversations') IS NOT NULL THEN
        DELETE FROM public.ai_chat_messages
        WHERE conversation_id IN (SELECT id FROM public.ai_chat_conversations WHERE user_id = p_user_id);
    END IF;

    -- Every table keyed by user_id.
    FOREACH by_user IN ARRAY ARRAY[
        'ai_chat_messages',
        'ai_chat_conversations',
        'ai_tips',
        'ai_calorie_adjustments',
        'workout_plans',
        'overtraining_states',
        'favorite_meals',
        'meal_recommendations',
        'hydration_logs',
        'hydration_goal_history',
        'health_activity',
        'health_connections',
        'body_measurements',
        'password_resets',
        'subscriptions',
        'meals',
        'workouts',
        'routines'
    ] LOOP
        IF to_regclass('public.' || by_user) IS NOT NULL AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = by_user AND column_name = 'user_id'
        ) THEN
            EXECUTE format('DELETE FROM public.%I WHERE user_id = $1', by_user) USING p_user_id;
        END IF;
    END LOOP;

    -- Custom exercises, once no workout or routine of theirs uses them.
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'exercises' AND column_name = 'owner_id'
    ) THEN
        DELETE FROM public.exercises WHERE owner_id = p_user_id;
    END IF;

    DELETE FROM public.users WHERE id = p_user_id;
END;
$$;

-- Only the backend may call it.
REVOKE ALL ON FUNCTION public.delete_user_account(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_user_account(UUID) TO service_role;

-- Verify afterwards:
--   SELECT proname, prosecdef FROM pg_proc WHERE proname = 'delete_user_account';
