-- Body check-ins: weight, body composition and tape measurements, at most one row per user and day.
-- Every value is optional, but a row always holds at least one. Lengths are stored in cm.
-- Run once in the Supabase SQL editor. Re-running is safe.

CREATE TABLE IF NOT EXISTS public.body_measurements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    measured_on DATE NOT NULL,
    weight_kg NUMERIC(5, 1) CHECK (weight_kg BETWEEN 20 AND 450),
    body_fat_pct NUMERIC(4, 1) CHECK (body_fat_pct BETWEEN 2 AND 75),
    muscle_mass_pct NUMERIC(4, 1) CHECK (muscle_mass_pct BETWEEN 10 AND 80),
    chest_cm NUMERIC(5, 1) CHECK (chest_cm BETWEEN 40 AND 250),
    shoulders_cm NUMERIC(5, 1) CHECK (shoulders_cm BETWEEN 40 AND 250),
    waist_cm NUMERIC(5, 1) CHECK (waist_cm BETWEEN 40 AND 250),
    hips_cm NUMERIC(5, 1) CHECK (hips_cm BETWEEN 40 AND 250),
    arm_left_cm NUMERIC(5, 1) CHECK (arm_left_cm BETWEEN 10 AND 100),
    arm_right_cm NUMERIC(5, 1) CHECK (arm_right_cm BETWEEN 10 AND 100),
    thigh_left_cm NUMERIC(5, 1) CHECK (thigh_left_cm BETWEEN 20 AND 150),
    thigh_right_cm NUMERIC(5, 1) CHECK (thigh_right_cm BETWEEN 20 AND 150),
    calf_cm NUMERIC(5, 1) CHECK (calf_cm BETWEEN 15 AND 100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT body_measurements_user_day_key UNIQUE (user_id, measured_on),
    CONSTRAINT body_measurements_has_value CHECK (
        num_nonnulls(
            weight_kg, body_fat_pct, muscle_mass_pct, chest_cm, shoulders_cm, waist_cm, hips_cm,
            arm_left_cm, arm_right_cm, thigh_left_cm, thigh_right_cm, calf_cm
        ) > 0
    )
);

-- The unique key also serves "this user's check-ins, newest first".

ALTER TABLE public.body_measurements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "body_measurements_service_role" ON public.body_measurements;
CREATE POLICY "body_measurements_service_role" ON public.body_measurements FOR ALL TO service_role USING (true) WITH CHECK (true);

-- The backend owns this table; anon and authenticated never touch Supabase directly.
REVOKE ALL ON public.body_measurements FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.body_measurements TO service_role;

-- Verify afterwards:
--   SELECT tablename, policyname, roles FROM pg_policies WHERE tablename = 'body_measurements';
