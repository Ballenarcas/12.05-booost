from app.services.ai_tips_service import decide_tip, get_current_tip, undo_tip
from app.services.calorie_adjustment_service import decide_adjustment, get_adjustment


class AIFacade:
    def calorie_adjustment(self, **data):
        return get_adjustment(**data)

    def decide_calorie_adjustment(self, **data):
        return decide_adjustment(**data)

    def current_tip(self, **data):
        return get_current_tip(**data)

    def decide_tip(self, **data):
        return decide_tip(**data)

    def undo_tip(self, **data):
        return undo_tip(**data)


ai_facade = AIFacade()
