-- Which areas of BOOOST the user wants to use ('both', 'workouts', or 'nutrition').
-- Run once in the Supabase SQL editor. Re-running is safe.

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS app_mode TEXT NOT NULL DEFAULT 'both';

UPDATE public.users
    SET app_mode = 'both'
    WHERE app_mode IS NULL
       OR app_mode NOT IN ('both', 'workouts', 'nutrition');

ALTER TABLE public.users
    DROP CONSTRAINT IF EXISTS users_app_mode_check;

ALTER TABLE public.users
    ADD CONSTRAINT users_app_mode_check
    CHECK (app_mode IN ('both', 'workouts', 'nutrition'));
