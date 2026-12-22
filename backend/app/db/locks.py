"""Locks that PostgreSQL holds until the transaction ends."""

from sqlalchemy import func, select
from sqlalchemy.orm import Session


def lock_until_commit(db: Session, name: str) -> None:
    """Makes the transactions that ask for the same ``name`` wait for one another, for
    a change that must first read rows it does not write (a row lock would not cover
    them). Only on PostgreSQL: the other database used by the tests writes one
    transaction at a time."""
    if db.get_bind().dialect.name == "postgresql":
        db.execute(select(func.pg_advisory_xact_lock(func.hashtext(name))))
