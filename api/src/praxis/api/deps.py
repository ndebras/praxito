from typing import Annotated

from fastapi import Depends, Header
from sqlalchemy.orm import Session

from praxis.auth import current_actor
from praxis.db import get_session
from praxis.domain.actor import Actor

Db = Annotated[Session, Depends(get_session)]
CurrentActor = Annotated[Actor, Depends(current_actor)]
# An id the app gives to what it creates, in case the answer does not reach it: sent again with
# the changes made offline, it is not created twice.
ChangeId = Annotated[str | None, Header(alias="X-Praxito-Id", min_length=8, max_length=64)]
