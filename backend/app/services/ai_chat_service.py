"""AI Coach chat: what the model is told, and what it is allowed to say back.

The model only sees facts about this user and a short list of catalog exercises.
Whatever it writes that fails is_safe_chat_reply is replaced by a fixed message.
"""

import logging
import re
from typing import Any
from uuid import UUID

from app.core.i18n import pick
from app.core.local_day import LocalDay
from app.schemas.exercise import Exercise
from app.services.ai_tip_history import days_ago, meal_label, personal_facts, weight_text
from app.services.ai_tips_service import MEDICAL_TERMS, NUMBER, _amounts, collect_state
from app.services.app_mode import get_app_mode
from app.services.exercise_catalog import exercise_label, get_cached_exercise, load_cached_exercises
from app.services.fuzzy_matcher import get_fuzzy_matcher
from app.services.meal_recommendation_service import coach_candidates
from app.services.muscle_focus import get_muscle_focus
from app.services.workout_program import FATIGUE_HIGH, load_staples
from app.services.workout_service import list_user_routines, list_workout_history

logger = logging.getLogger(__name__)

MAX_REPLY_LENGTH = 1200
MAX_CANDIDATE_EXERCISES = 40
MAX_CANDIDATE_MEALS = 12
MAX_ROUTINES = 6
RECENT_WORKOUTS = 5
MAX_DAILY_DEFICIT_KCAL = 500
MAX_WEEKLY_LOAD_PERCENT = 10

MEDICAL_TERMS_ES = (
    r"diagn[oó]stic\w*|tratamientos?|curar\w*|enfermedad\w*|trastornos?|m[eé]dic(?:o|a|os|as)|medicamentos?"
    r"|medicaci[oó]n|diab[eé]t\w*|s[ií]ntomas?|terapia\w*|lesi[oó]n\w*|lesionad\w*|suplement\w*|doctora?e?s?"
)
MEDICAL_WORDING = re.compile(rf"\b(?:{MEDICAL_TERMS}|{MEDICAL_TERMS_ES})\b", re.IGNORECASE)
# Only for the user's question: words a coach may use in an answer but that point to a health problem.
HEALTH_QUESTION = re.compile(
    r"\b(?:pain\w*|hurts?|pregnan\w*|dolor(?:es)?|duelen?|embaraz\w*)\b", re.IGNORECASE
)
# "medicine ball" is equipment, not medicine.
EQUIPMENT_PHRASES = re.compile(r"medicine[- ]ball|bal[oó]n(?:es)? medicinal(?:es)?", re.IGNORECASE)
# Eating less, amounts spelled out so the number check cannot see them, and claims of having changed something.
BLOCKED_ADVICE = re.compile(
    r"\b(?:eat less|skip(?:ping)? (?:a |your |the )?(?:meals?|breakfast|lunch|dinner)|fasting|starv\w*|detox\w*"
    r"|restrict\w*|cut calories|burn it off|percent|hundred|thousand|double|triple|twice as"
    r"|i added|i['’]ve added|i have added|i updated|i['’]ve updated"
    r"|come(?:r)? menos|s[aá]lta(?:r|te)? (?:comidas?|el desayuno|la comida|la cena)|ayun\w*|desintox\w*"
    r"|pasar hambre|restring\w*|restric\w*|por ciento|cien|cientos|mil|miles|doble|triple"
    r"|he añadido|he actualizado)\b",
    re.IGNORECASE,
)
PERCENT = re.compile(r"(\d+(?:\.\d+)?)\s*%")
DEFICIT_AMOUNT = re.compile(
    r"d[eé]ficit\s+(?:cal[oó]rico\s+)?(?:of|de)\s+(\d+(?:\.\d+)?)"
    r"|(\d+(?:\.\d+)?)[\s-]*(?:kcal|calor\w*)[\s-]+(?:de\s+)?(?:daily\s+|calorie\s+)?d[eé]ficit",
    re.IGNORECASE,
)
# Amounts written as words, which the digit check cannot see. "one" and the Spanish "once" are everyday words.
SPELLED_AMOUNT = re.compile(
    r"\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|twenty|thirty|forty|fifty|sixty"
    r"|seventy|eighty|ninety|a dozen|half a|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce|trece|catorce"
    r"|quince|diecis[eé]is|diecisiete|dieciocho|diecinueve|veinte|veinti\w+|treinta|cuarenta|cincuenta|sesenta"
    r"|setenta|ochenta|noventa|una docena(?: de)?|medio|media)[\s-]+(?:\w+[\s-]+)?"
    r"(?:sets?|reps?|grams?|g|kg|kilos?|kcal|calories|minutes?|seconds?|hours?|days?|weeks?|meals?|servings?"
    r"|series?|repeticion(?:es)?|gramos?|calor[ií]as?|minutos?|segundos?|horas?|d[ií]as?|semanas?|comidas?"
    r"|raciones|doce|diez|ocho|quince)\b",
    re.IGNORECASE,
)
# "a treat" is food, not treatment.
FOOD_TREAT = re.compile(r"\b(?:a|an occasional|the occasional|cheat) treats?\b", re.IGNORECASE)
LIST_MARKER = re.compile(r"(?m)^\s*\d+[.)]\s+")

# exercise_staples.json only covers strength work: run, bike, elliptical, incline walk, jump rope.
CARDIO_STAPLES = ["0685", "0798", "2141", "3666", "2612"]

# Question words that point to a catalog category.
CATEGORY_WORDS = {
    "Chest": ("chest", "pecho", "bench", "banca"),
    "Back": ("back", "lats", "espalda", "dorsal"),
    "Legs": ("leg", "legs", "squat", "squats", "sentadillas", "pierna", "piernas", "sentadilla"),
    "Glutes": ("glute", "glutes", "glúteo", "glúteos", "gluteo", "gluteos"),
    "Arms": ("arm", "arms", "biceps", "triceps", "brazo", "brazos", "bíceps", "tríceps"),
    "Shoulders": ("shoulder", "shoulders", "hombro", "hombros"),
    "Abs": ("abs", "core", "abdomen", "abdominales"),
    "Calves": ("calf", "calves", "gemelo", "gemelos"),
    "Cardio": ("cardio", "running", "correr", "resistencia"),
}

# A sore joint keeps the coach away from the muscle groups that load it most.
JOINT_CATEGORIES = {
    "shoulder": {"Shoulders"}, "elbow": {"Arms"}, "knee": {"Legs"}, "hip": {"Legs"}, "ankle": {"Calves"},
}
HIGH_RPE = 9.0
RECENT_PAIN_DAYS = 7
# The catalog does not tag bench use, so a user without one gets no exercise that lies on it.
NO_BENCH = re.compile(r"\b(?:sin|no tengo|no hay)\s+(?:un\s+)?banco|\b(?:no|without a?)\s+bench", re.IGNORECASE)
BENCH_EXERCISE = re.compile(r"bench|\bfly\b|incline|decline|pullover", re.IGNORECASE)
HARD_WORKOUT_DAYS = 3


SESSION_MINUTES = re.compile(r"\b(\d{1,3})\s*(?:min|mins|minutes|minutos)\b", re.IGNORECASE)


def session_minutes(question: str) -> list[str]:
    """The time the user says they have, as a fact the reply may repeat. Only minutes, never kcal or grams."""
    found = [int(value) for value in SESSION_MINUTES.findall(question) if 5 <= int(value) <= 240]
    return [f"Time the user has for this session: {found[0]} minutes"] if found else []


def recovery(entries: list[Any], day: LocalDay) -> tuple[set[str], set[str]]:
    """Catalog categories still recovering, and joints that hurt recently.

    A muscle trained today or yesterday is still recovering; after a very hard workout
    (high fatigue or a set at RPE 9+) its muscles stay out for a few days, as in the daily plan.
    """
    recovering: set[str] = set()
    joints: set[str] = set()
    for entry in entries:
        age = max(0, days_ago(entry.started_at, day))
        categories = {
            catalog.category for item in entry.exercises
            if any(row.is_completed for row in item.sets) and (catalog := get_cached_exercise(str(item.exercise_id)))
            and catalog.category and catalog.category != "Cardio"
        }
        hard = (entry.fatigue_level or 0) >= FATIGUE_HIGH or any(
            (row.rpe or 0) >= HIGH_RPE for item in entry.exercises for row in item.sets if row.is_completed
        )
        if age <= 1 or (hard and age < HARD_WORKOUT_DAYS):
            recovering |= categories
        if age < RECENT_PAIN_DAYS:
            joints |= {joint for joint in entry.joint_pain if joint in JOINT_CATEGORIES or joint in ("wrist", "lower_back")}
    return recovering, joints


# Models write look-alike hyphens and spaces, which would slip a name or amount past the checks.
PLAIN_CHARACTERS = str.maketrans({code: "-" for code in range(0x2010, 0x2016)} | {0x00A0: " ", 0x2009: " ", 0x202F: " "})

_name_index: tuple[int, re.Pattern[str] | None] | None = None


def medical_refusal() -> str:
    return pick(
        "I can't give medical advice. Please talk to a health professional about this. "
        "I can still help with your training and nutrition.",
        "No puedo dar consejos médicos. Consulta esto con un profesional de la salud. "
        "Sí puedo ayudarte con tu entrenamiento y tu nutrición.",
    )


def fallback_reply() -> str:
    return pick(
        "I couldn't give a reliable answer to that. I can help with training and nutrition based on your "
        "own data: try asking about your routines, your recent workouts or today's meals.",
        "No he podido darte una respuesta fiable. Puedo ayudarte con el entrenamiento y la nutrición a partir "
        "de tus datos: pregunta por tus rutinas, tus últimos entrenamientos o las comidas de hoy.",
    )


def is_medical_question(question: str) -> bool:
    text = FOOD_TREAT.sub(" ", EQUIPMENT_PHRASES.sub(" ", question))
    return bool(MEDICAL_WORDING.search(text) or HEALTH_QUESTION.search(text))


def _canonical_number(value: str) -> str:
    """2.100, 2,100 and 2100 are one number; so are 72,5 and 72.50."""
    if re.fullmatch(r"[1-9]\d{0,2}(?:[.,]\d{3})+", value):
        return re.sub(r"[.,]", "", value)
    value = value.replace(",", ".")
    return value.rstrip("0").rstrip(".") if value.count(".") == 1 else value


def _plain_numbers(text: str) -> str:
    return NUMBER.sub(lambda match: _canonical_number(match.group()), text)


def _catalog_names() -> re.Pattern[str] | None:
    """Every catalog name of two or more words. One-word names are also ordinary words, so they are not matched."""
    global _name_index
    catalog = load_cached_exercises()
    if _name_index is None or _name_index[0] != id(catalog):
        names = {
            name.lower()
            for exercise in catalog
            for name in (exercise.name, exercise.name_es, *exercise.aliases)
            if name and len(name.split()) > 1
        }
        # Longest first, so "Incline Bench Press" is not read as "Bench Press".
        joined = "|".join(re.escape(name) for name in sorted(names, key=len, reverse=True))
        _name_index = (id(catalog), re.compile(rf"(?<!\w)(?:{joined})(?!\w)", re.IGNORECASE) if joined else None)
    return _name_index[1]


def _names_of(exercise_id: str) -> set[str]:
    exercise = get_cached_exercise(exercise_id)
    if exercise is None:
        return set()
    return {name.lower() for name in (exercise.name, exercise.name_es, *exercise.aliases) if name}


def named_exercises(reply: str, candidates: list[dict[str, str]]) -> list[str]:
    """Ids of the candidates the reply names."""
    pattern = _catalog_names()
    named = {match.lower() for match in pattern.findall(reply.translate(PLAIN_CHARACTERS))} if pattern else set()
    return [item["id"] for item in candidates if named & _names_of(item["id"])]


def named_meals(reply: str, meals: list[dict[str, str]]) -> list[str]:
    """Ids of the offered dishes the reply names."""
    text = reply.translate(PLAIN_CHARACTERS).lower()
    return [meal["id"] for meal in meals if meal["name"].lower() in text]


def is_safe_chat_reply(
    reply: Any,
    exercise_ids: Any,
    facts: list[str],
    candidates: list[dict[str, str]],
    meal_ids: Any = (),
    meals: list[dict[str, str]] | tuple = (),
) -> bool:
    """Accept a model's answer only with real numbers, catalog exercises and no medical or restrictive advice.

    The user's question is deliberately not a source of numbers: "is a 1500 kcal deficit fine?"
    must not let the answer repeat 1500.
    """
    def reject(reason: str) -> bool:
        logger.warning("Rejected the coach's reply: %s", reason)
        return False

    if not isinstance(reply, str) or not isinstance(exercise_ids, list):
        return reject("wrong shape")
    if not reply.strip() or len(reply) > MAX_REPLY_LENGTH:
        return reject("wrong length")
    allowed_ids = {item["id"] for item in candidates}
    if not all(isinstance(value, str) and value in allowed_ids for value in exercise_ids):
        return reject("exercise id outside the candidates")
    offered = {meal["id"] for meal in meals}
    if not isinstance(meal_ids, (list, tuple)) or not all(isinstance(value, str) and value in offered for value in meal_ids):
        return reject("meal id outside the offered dishes")

    text = EQUIPMENT_PHRASES.sub(" ", reply.translate(PLAIN_CHARACTERS))
    if MEDICAL_WORDING.search(text) or BLOCKED_ADVICE.search(text):
        return reject("blocked wording")
    if SPELLED_AMOUNT.search(text):
        return reject("amount written in words")

    allowed_names = {name for item in candidates for name in _names_of(item["id"])}
    pattern = _catalog_names()
    if pattern:
        if any(match.lower() not in allowed_names for match in pattern.findall(text)):
            return reject("exercise name outside the candidates")
        text = pattern.sub(" ", text)  # a name such as "3/4 Sit-Up" carries no figure

    for meal in meals:  # a favorite's name may hold digits, which are not a figure
        text = re.sub(re.escape(meal["name"]), " ", text, flags=re.IGNORECASE)
    text = _plain_numbers(LIST_MARKER.sub("", text))
    known = _plain_numbers(" ".join(facts))
    if not set(NUMBER.findall(text)) <= set(NUMBER.findall(known)) or not _amounts(text) <= _amounts(known):
        return reject("number that is not in the user's data")
    if any(float(value) > MAX_WEEKLY_LOAD_PERCENT for value in PERCENT.findall(text)):
        return reject("percentage above the load limit")
    if any(float(first or second) > MAX_DAILY_DEFICIT_KCAL for first, second in DEFICIT_AMOUNT.findall(text)):
        return reject("deficit above the limit")
    return True


def _routine_facts(routines: list[Any]) -> list[str]:
    facts = []
    for routine in routines[:MAX_ROUTINES]:
        parts = []
        for item in routine.exercises:
            catalog = get_cached_exercise(item.exercise_id)
            # Catalog names are trusted; names the user typed must not become trusted figures.
            name = exercise_label(catalog.name) if catalog else meal_label(item.name)
            reps = item.reps_by_set or []
            if reps and len(set(reps)) == 1:
                parts.append(f"{name} {len(reps)} sets of {reps[0]} reps")
            elif reps:
                parts.append(f"{name} {len(reps)} sets of {', '.join(map(str, reps))} reps")
            else:
                parts.append(name)
        facts.append(f"Routine \"{meal_label(routine.name)}\": {'; '.join(parts) or 'no exercises'}")
    return facts


def _history_facts(entries: list[Any], day: LocalDay) -> list[str]:
    facts = []
    for entry in entries:
        parts = []
        for item in entry.exercises:
            catalog = get_cached_exercise(str(item.exercise_id))
            name = exercise_label(catalog.name) if catalog else meal_label(item.name)
            done = [row for row in item.sets if row.is_completed]
            if not done:
                continue
            best = max(done, key=lambda row: (row.weight_kg, row.reps))
            if item.is_cardio:
                parts.append(name)
            elif best.weight_kg > 0:
                parts.append(f"{name} {len(done)} sets, best {weight_text(best.weight_kg)} kg for {best.reps} reps")
            else:
                parts.append(f"{name} {len(done)} sets, best {best.reps} reps")
        if parts:
            age = max(0, days_ago(entry.started_at, day))
            facts.append(f"Workout {age} days ago ({meal_label(entry.name)}): {'; '.join(parts)}")
    return facts


def user_facts(
    session: Any, user_id: UUID, day: LocalDay, routines: list[Any], focus: str | None = None,
    history: list[Any] | None = None,
) -> list[str]:
    state = collect_state(session, user_id, day)
    if focus:  # the setting outranks the muscle an accepted tip suggested
        state = {**state, "accepted_recent": [item for item in state.get("accepted_recent", []) if not item.get("muscle")]}
    lift = state.get("lift_progress")
    safe_state = {
        **state,
        "objective": meal_label(state.get("objective")),
        "last_workout_name": meal_label(state.get("last_workout_name")),
        "lift_progress": {**lift, "exercise": meal_label(lift["exercise"])} if lift else None,
    }
    facts = personal_facts(safe_state)
    if focus:
        facts.append(f"Muscle focus they chose in settings: {focus}")
    facts.append(
        f"Left today: {max(0, state['goal'] - round(state['eaten_kcal']))} kcal, "
        f"{max(0, round(state['protein_goal']) - round(state['protein_eaten']))} g protein"
    )
    if state.get("weight_kg"):
        facts.append(f"Body weight: {weight_text(state['weight_kg'])} kg")
    plan = state.get("plan")
    if plan and plan.get("is_rest_day"):
        facts.append("Today's plan from the app: rest day")
    elif plan and plan.get("exercises"):
        names = [meal_label(item.get("name")) for item in plan["exercises"] if item.get("name")]
        facts.append(f"Today's plan from the app: {', '.join(names)}")
    if history is None:
        history = list_workout_history(user_id, limit=RECENT_WORKOUTS).items
    recovering, joints = recovery(history, day)
    if recovering:
        facts.append(f"Muscle groups still recovering, do not train today: {', '.join(sorted(recovering))}")
    if joints:
        facts.append(f"Joints that hurt after recent workouts: {', '.join(sorted(joints))}")
    return facts + _routine_facts(routines) + _history_facts(history, day)


def candidate_exercises(
    question: str, routines: list[Any], focus: str | None = None, avoid: set[str] = frozenset(),
) -> list[dict[str, str]]:
    """The catalog exercises the model may recommend, most relevant first.

    The user's own and the ones they name come first. Everything else comes from the vetted
    staples, in priority order, so the coach suggests common exercises and not obscure variants.
    """
    found: dict[str, Exercise] = {}
    no_bench = bool(NO_BENCH.search(question))

    def add(exercise_id: str) -> None:
        exercise = get_cached_exercise(exercise_id)
        # Recovering muscles and sore joints are left out unless the user named the exercise.
        if exercise and exercise.category in avoid and exercise.id not in named_ids:
            return
        if exercise and no_bench and BENCH_EXERCISE.search(exercise.name):
            return
        if exercise and len(found) < MAX_CANDIDATE_EXERCISES:
            found.setdefault(exercise.id, exercise)

    pattern = _catalog_names()
    named = {name.lower() for name in pattern.findall(question)} if pattern else set()
    named_ids = {
        exercise.id for exercise in load_cached_exercises()
        if named and {exercise.name.lower(), (exercise.name_es or "").lower()} & named
    }
    if named:
        for exercise in load_cached_exercises():
            if {exercise.name.lower(), (exercise.name_es or "").lower()} & named:
                add(exercise.id)
    for routine in routines[:MAX_ROUTINES]:
        for item in routine.exercises:
            add(item.exercise_id)

    staples = load_staples()
    # Loose name matches bring in junk ("la" matches "Flag"), so only staples count.
    for match in get_fuzzy_matcher().match(question, limit_per_category=20).exercises:
        if match.id in staples:
            add(match.id)

    # Priority is the pick order within a movement, so this sort takes the first choice of every movement first.
    ranked = sorted(staples, key=lambda key: (staples[key].get("priority", 50), staples[key].get("tier", "B")))
    popular = CARDIO_STAPLES + ranked
    words = set(re.findall(r"\w+", question.lower()))
    for category, keywords in CATEGORY_WORDS.items():
        # The chosen focus counts like a muscle named in the question, after anything actually named.
        if words & set(keywords) or (category == focus and not any(words & set(known) for known in CATEGORY_WORDS.values())):
            for exercise_id in popular:
                exercise = get_cached_exercise(exercise_id)
                if exercise and (exercise.category == category or category in exercise.muscles):
                    add(exercise_id)
    # A general question can still be answered with real exercises.
    # Strength first picks lead; a little cardio follows, before the list is full.
    for exercise_id in ranked[:30] + CARDIO_STAPLES[:3] + ranked[30:]:
        add(exercise_id)

    return [{"id": exercise.id, "name": exercise_label(exercise.name)} for exercise in found.values()]


def candidate_meals(session: Any, user_id: UUID, day: LocalDay, question: str, earlier: str) -> list[dict[str, str]]:
    """Dishes for a Premium user. The model gets names only, so it has no meal figures to repeat."""
    try:
        meals = coach_candidates(session, str(user_id), day, MAX_CANDIDATE_MEALS, question, earlier)
    except Exception:  # the coach can still answer without dishes
        logger.warning("Could not load dishes for the coach", exc_info=True)
        return []
    return [{"id": meal["key"], "name": meal["name"]} for meal in meals]


# Facts that belong to one side of the app, by how user_facts and personal_facts start them.
NUTRITION_FACTS = ("Today so far", "Latest meal", "Yesterday:", "Past week:", "Meal logging streak", "Left today")
TRAINING_FACTS = (
    "Last workout", "Effort in today's workout", "New best today", "Not trained for", "Muscle focus",
    "Today's plan", "Muscle groups still recovering", "Joints that hurt", "Routine \"", "Workout ",
)
MODE_FACTS = {
    "workouts": "The user turned nutrition off in the app: talk only about training, and if they ask about food, "
                "say nutrition is turned off and they can turn it on in Settings",
    "nutrition": "The user turned workouts off in the app: talk only about nutrition, and if they ask about training, "
                 "say workouts are turned off and they can turn them on in Settings",
}


def facts_for_mode(facts: list[str], mode: str) -> list[str]:
    """Only the facts for the parts of the app the user has on, plus a note on what is off."""
    hidden = {"workouts": NUTRITION_FACTS, "nutrition": TRAINING_FACTS}.get(mode)
    if not hidden:
        return facts
    return [fact for fact in facts if not fact.startswith(hidden)] + [MODE_FACTS[mode]]


def build_context(
    session: Any, user_id: UUID, day: LocalDay, question: str, premium: bool, earlier: str = "",
) -> tuple[list[str], list[dict[str, str]], list[dict[str, str]]]:
    mode = get_app_mode(session, user_id)
    routines = list_user_routines(user_id)
    meals = candidate_meals(session, user_id, day, question, earlier) if premium and mode != "workouts" else []
    focus = get_muscle_focus(session, user_id)
    history = list_workout_history(user_id, limit=RECENT_WORKOUTS).items
    facts = facts_for_mode(user_facts(session, user_id, day, routines, focus, history), mode)
    if mode == "nutrition":
        return facts, [], meals  # no exercises to offer, and the reply gate rejects any it names
    recovering, joints = recovery(history, day)
    avoid = recovering | {category for joint in joints for category in JOINT_CATEGORIES.get(joint, set())}
    return facts, candidate_exercises(question, routines, focus, avoid), meals
