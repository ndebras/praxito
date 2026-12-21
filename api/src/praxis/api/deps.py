from typing import Annotated

from fastapi import Depends
from sqlalchemy.orm import Session

from praxis.auth import current_actor
from praxis.db import get_session
from praxis.domain.actor import Actor

Db = Annotated[Session, Depends(get_session)]
CurrentActor = Annotated[Actor, Depends(current_actor)]
