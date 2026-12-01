#!/usr/bin/env python3
"""Create Premium demo accounts with two weeks of workouts and meals, for showing BOOOST live.

Each account has its own AI and coach limits, so several accounts spread a busy demo day's load.
The password comes from DEMO_PASSWORD (12+ characters) and is never stored in the repo.

Usage, with the backend venv active and the project .env filled in:
    $env:DEMO_PASSWORD = "<your demo password>"
    python scripts/create_demo_accounts.py --count 5

Creates demo1@booost.test ... demoN@booost.test. An email that already exists is skipped, so a
second run never duplicates history.
"""

import argparse
import os
import random
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import UUID

backend_dir = Path(__file__).resolve().parent.parent / "backend"
sys.path.insert(0, str(backend_dir))
os.chdir(backend_dir)  # the settings read ../.env relative to the backend folder

from fastapi import HTTPException  # noqa: E402

from app.facades.nutrition_facade import nutrition_facade  # noqa: E402
from app.facades.onboarding_facade import onboarding_facade  # noqa: E402
from app.facades.premium_facade import premium_facade  # noqa: E402
from app.facades.workout_facade import workout_facade  # noqa: E402
from app.schemas.nutrition import MealCreateRequest  # noqa: E402
from app.schemas.user import UserOnboardingRequest  # noqa: E402
from app.schemas.workout import RoutineCreate, RoutineExerciseCreate  # noqa: E402
from app.schemas.workout_log import ExerciseLogItem, SetLogItem, WorkoutLogCreate  # noqa: E402
from app.services import workout_service  # noqa: E402

# Routine name, weekday, and (catalog exercise name, starting kg) for each exercise.
ROUTINES = [
    ("Empuje", "mon", [("Barbell Bench Press", 60), ("Dumbbell Incline Bench Press", 22), ("Cable Pushdown", 25)]),
    ("Tirón", "wed", [("Barbell Bent Over Row", 50), ("Cable Bar Lateral Pulldown", 45), ("Barbell Curl", 25)]),
    ("Pierna", "fri", [("Barbell Full Squat", 70), ("Barbell Romanian Deadlift", 60)]),
]

# (meal type, name, kcal, protein g, carbs g, fat g, hour of the day)
MEALS = [
    ("Breakfast", "Avena con proteína y arándanos", 420, 36, 54, 8, 8),
    ("Breakfast", "Huevos revueltos con tostada", 480, 32, 34, 20, 8),
    ("Lunch", "Pollo con arroz y brócoli", 640, 54, 68, 14, 14),
    ("Lunch", "Salmón con quinoa y espárragos", 670, 46, 48, 26, 14),
    ("Snack", "Yogur griego con nueces", 340, 24, 28, 14, 18),
    ("Snack", "Batido de proteína", 250, 32, 16, 3, 18),
    ("Dinner", "Ternera con boniato asado", 710, 58, 60, 22, 21),
    ("Dinner", "Poke de atún con aguacate", 610, 44, 65, 18, 21),
]

DAYS_OF_HISTORY = 14


def find_exercise_id(name: str) -> str:
    matches, _ = workout_service.list_exercises(query=name, limit=50)
    for exercise in matches:
        if exercise.name.lower() == name.lower():
            return exercise.id
    raise SystemExit(f"Exercise '{name}' is not in the catalog; change it in ROUTINES.")


def create_account(number: int, password: str, exercise_ids: dict[str, str]) -> None:
    email = f"demo{number}@booost.test"
    try:
        account = onboarding_facade.register(UserOnboardingRequest(
            name="Demo", surname=f"Feria {number}", email=email, password=password,
            age=24 + number, gender="Male" if number % 2 else "Female",
            weight=78 if number % 2 else 62, height=180 if number % 2 else 166,
            objective="Hypertrophy", app_mode="both",
        ))
    except HTTPException as error:
        if error.status_code == 409:
            print(f"{email}: already exists, skipped")
            return
        raise
    user_id = UUID(account.user_id)
    premium_facade.purchase(account.user_id, "annual")

    routines = [
        (workout_facade.create_routine(user_id, RoutineCreate(
            name=name, scheduled_day=day,
            exercises=[RoutineExerciseCreate(exercise_id=exercise_ids[ex], target_sets=3, target_reps=10) for ex, _ in exercises],
        )), exercises)
        for name, day, exercises in ROUTINES
    ]

    rng = random.Random(number)
    now = datetime.now(timezone.utc)
    workouts = 0
    for days_ago in range(DAYS_OF_HISTORY, 0, -2):  # a workout every other day, ending yesterday
        routine, exercises = routines[workouts % len(routines)]
        progress = 2.5 * (workouts // len(routines))  # a little heavier each round
        started = (now - timedelta(days=days_ago)).replace(hour=18, minute=0, second=0, microsecond=0)
        workout_facade.save_log(user_id, WorkoutLogCreate(
            routine_id=UUID(routine.id), name=routine.name,
            duration_seconds=55 * 60, started_at=started, completed_at=started + timedelta(minutes=55),
            fatigue_level=rng.randint(4, 7),
            exercises=[
                ExerciseLogItem(exercise_id=exercise_ids[ex], sets=[
                    SetLogItem(set_number=s, weight_kg=kg + progress, reps=10 - s + rng.randint(0, 1),
                               rpe=7 + s * 0.5, is_completed=True)
                    for s in (1, 2, 3)
                ])
                for ex, kg in exercises
            ],
        ))
        workouts += 1

    meals = 0
    for days_ago in range(DAYS_OF_HISTORY, -1, -1):
        day = now - timedelta(days=days_ago)
        for meal_type in ("Breakfast", "Lunch", "Snack", "Dinner"):
            _, name, kcal, protein, carbs, fat, hour = rng.choice([m for m in MEALS if m[0] == meal_type])
            eaten = day.replace(hour=hour, minute=0, second=0, microsecond=0)
            if eaten > now:  # today only gets the meals already eaten
                continue
            nutrition_facade.create_meal(MealCreateRequest(
                user_id=account.user_id, name=name, calories=kcal, meal_type=meal_type,
                proteins=protein, carbs=carbs, fats=fat, consumed_at=eaten,
            ))
            meals += 1
    print(f"{email}: created, Premium, {workouts} workouts, {meals} meals")


def main() -> None:
    parser = argparse.ArgumentParser(description="Create Premium demo accounts with history.")
    parser.add_argument("--count", type=int, default=5, help="How many accounts to create (default 5).")
    args = parser.parse_args()
    password = os.environ.get("DEMO_PASSWORD", "")
    if len(password) < 12:
        raise SystemExit("Set DEMO_PASSWORD to a password of at least 12 characters.")
    exercise_ids = {name: find_exercise_id(name) for _, _, exercises in ROUTINES for name, _ in exercises}
    for number in range(1, args.count + 1):
        create_account(number, password, exercise_ids)


if __name__ == "__main__":
    main()
