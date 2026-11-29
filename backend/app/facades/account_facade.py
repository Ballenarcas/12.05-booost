from uuid import UUID

from app.core.auth import revoke_user_sessions
from app.facades.social_facade import remove_user_media
from app.services import account_service


class AccountFacade:
    def delete(self, user_id: UUID, password: str) -> None:
        key = str(user_id)
        # The password, not only the session, confirms it: a phone left unlocked must not be enough.
        account_service.check_password(key, password)
        avatars, photos = account_service.stored_media(key)
        account_service.delete_account_rows(key)
        # The rows are gone, so a leftover file is unreachable; removing it is best effort.
        remove_user_media(avatars, photos)
        revoke_user_sessions(key)


account_facade = AccountFacade()
