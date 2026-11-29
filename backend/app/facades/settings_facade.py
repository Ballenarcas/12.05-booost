from app.db.supabase_client import get_supabase
from app.schemas.settings import UserSettingsUpdate
from app.services.app_mode import get_app_mode, set_app_mode
from app.services.muscle_focus import get_muscle_focus, set_muscle_focus
from app.services.settings_service import update_user_settings_db


def _session():
    client = get_supabase(admin=True)
    if client is None:
        raise RuntimeError("Database connection unavailable")
    return client


class SettingsFacade:
    def update(self, user_id: str, settings: UserSettingsUpdate):
        return update_user_settings_db(user_id, settings)

    def muscle_focus(self, user_id: str) -> str | None:
        return get_muscle_focus(_session(), user_id)

    def set_muscle_focus(self, user_id: str, muscle: str | None) -> None:
        set_muscle_focus(_session(), user_id, muscle)

    def app_mode(self, user_id: str) -> str:
        return get_app_mode(_session(), user_id)

    def set_app_mode(self, user_id: str, mode: str) -> str:
        return set_app_mode(_session(), user_id, mode)


settings_facade = SettingsFacade()
