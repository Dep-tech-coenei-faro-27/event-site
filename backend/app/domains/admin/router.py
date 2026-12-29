from fastapi import Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import RateLimit, enforce_rate_limit
from app.core.security import verify_password
from app.db.session import get_db
from app.domains.admin import access as access_service
from app.domains.admin import audit_search, permission_levels, reauth, site_settings
from app.domains.admin.audit import AuditAction, audited, read_only_post, record
from app.domains.admin.dependencies import (
    AdminRouter,
    StaffSession,
    ensure_recent_password,
    lines_not_in_use,
    require,
    require_any_staff,
    require_recent_password,
)
from app.domains.admin.models import AdminAuditLog
from app.domains.admin.notifications import notify_access_change
from app.domains.admin.permissions import Permission
from app.domains.admin.schemas import (
    AccessGrantRequest,
    AccessRead,
    AccessRevokeRequest,
    AccessUser,
    AdminProfile,
    AuditActorRead,
    AuditEntryRead,
    AuditFilterOptions,
    AuditPage,
    AuditSearchRequest,
    CandidateRead,
    CandidateSearchRequest,
    PermissionChangeRequest,
    PermissionLevelsRead,
    ReauthRead,
    ReauthRequest,
    SettingRead,
    SettingUpdateRequest,
)
from app.domains.users.models import User

# Every route here names the permission it needs and, if it changes anything, its
# audit action: ``AdminRouter`` refuses to start the app otherwise. Nothing but a name
# in ``Depends(require(...))`` decides who gets in, so a new route cannot forget it.
router = AdminRouter(
    prefix="/admin",
    tags=["admin"],
    dependencies=[Depends(require_any_staff)],
)

AUDIT_PAGE_DEFAULT = 50
AUDIT_PAGE_MAX = 100


def _refuse(error: access_service.AccessError) -> HTTPException:
    return HTTPException(
        status_code=error.status_code,
        detail={"code": error.code, "message": error.message},
    )


def _names(db: Session, ids: set[int | None]) -> dict[int, str]:
    """Names of the accounts with these ids, for the screens (one query)."""
    wanted = {i for i in ids if i is not None}
    if not wanted:
        return {}
    rows = db.execute(select(User.id, User.name).where(User.id.in_(wanted)))
    return {user_id: name for user_id, name in rows}


def _access_read(access, user, names: dict[int, str] | None = None) -> AccessRead:
    names = names or {}
    return AccessRead(
        id=access.id,
        user=AccessUser.model_validate(user),
        department=access.department,
        granted_at=access.granted_at,
        granted_by_user_id=access.granted_by_user_id,
        granted_by_name=names.get(access.granted_by_user_id),
        revoked_at=access.revoked_at,
        revoked_by_user_id=access.revoked_by_user_id,
        revoked_by_name=names.get(access.revoked_by_user_id),
        revoke_reason=access.revoke_reason,
    )


@router.get("/me", response_model=AdminProfile, status_code=status.HTTP_200_OK)
def get_admin_profile(
    staff: StaffSession = Depends(require_any_staff),
    db: Session = Depends(get_db),
) -> AdminProfile:
    """Who the person is and what they may do: 200 for anyone who holds a department,
    403 for any other account, 401 without a session. The frontend decides what to show
    from it, and the server decides again on every request."""
    profile = AdminProfile.model_validate(
        {
            **{
                field: getattr(staff.user, field)
                for field in (
                    "id",
                    "name",
                    "email",
                    "role",
                    "is_verified",
                    "student_verification_status",
                    "phone",
                )
            },
            "departments": sorted(staff.departments),
            "permissions": sorted(staff.permissions),
            "password_confirmed_until": reauth.confirmed_until(
                db, jti=staff.session.payload["jti"], user_id=staff.user.id
            ),
        }
    )
    db.commit()
    return profile


@router.get("/access", response_model=list[AccessRead])
def list_access(
    include_revoked: bool = False,
    staff: StaffSession = Depends(require(Permission.ACCESS_MANAGE)),
    db: Session = Depends(get_db),
) -> list[AccessRead]:
    """Who holds which department (the active ones; ``include_revoked`` adds the
    history)."""
    rows = access_service.list_access(db, include_revoked=include_revoked)
    names = _names(
        db,
        {a.granted_by_user_id for a, _ in rows}
        | {a.revoked_by_user_id for a, _ in rows},
    )
    return [_access_read(access, user, names) for access, user in rows]


@router.post(
    "/access/search",
    response_model=list[CandidateRead],
    openapi_extra=read_only_post(),
)
def search_candidates(
    payload: CandidateSearchRequest,
    staff: StaffSession = Depends(require(Permission.ACCESS_MANAGE)),
    db: Session = Depends(get_db),
) -> list[CandidateRead]:
    """Find the account to give access to. It is a ``POST`` so that the name or email
    typed travels in the body: in a URL it would end up in the access logs. Limited per
    account: a stolen session must not walk the whole user list."""
    enforce_rate_limit(
        db,
        (RateLimit("admin_search", settings.RATE_LIMIT_ADMIN_SEARCH_PER_MINUTE, 60),),
        str(staff.user.id),
    )
    try:
        found = access_service.search_candidates(db, payload.q)
    except access_service.AccessError as error:
        raise _refuse(error) from None
    return [
        CandidateRead(
            id=user.id,
            name=user.name,
            email=user.email,
            departments=sorted(departments),
        )
        for user, departments in found
    ]


@router.post(
    "/access",
    response_model=AccessRead,
    status_code=status.HTTP_201_CREATED,
    openapi_extra=audited(AuditAction.ACCESS_GRANT),
)
def grant_access(
    payload: AccessGrantRequest,
    staff: StaffSession = Depends(require(Permission.ACCESS_MANAGE)),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> AccessRead:
    try:
        access = access_service.grant(
            db,
            actor=staff.user,
            user_id=payload.user_id,
            department=payload.department,
        )
        db.commit()
    except access_service.AccessError as error:
        db.rollback()
        raise _refuse(error) from None
    subject = db.get(User, access.user_id)
    notify_access_change(
        db, kind="grant", access=access, subject=subject, actor_name=staff.user.name
    )
    return _access_read(access, subject, {staff.user.id: staff.user.name})


@router.post(
    "/access/{access_id}/revoke",
    response_model=AccessRead,
    openapi_extra=audited(AuditAction.ACCESS_REVOKE),
)
def revoke_access(
    access_id: int,
    payload: AccessRevokeRequest,
    staff: StaffSession = Depends(require(Permission.ACCESS_MANAGE)),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> AccessRead:
    try:
        access = access_service.revoke(
            db, actor=staff.user, access_id=access_id, reason=payload.reason
        )
        db.commit()
    except access_service.AccessError as error:
        db.rollback()
        raise _refuse(error) from None
    subject = db.get(User, access.user_id)
    notify_access_change(
        db, kind="revoke", access=access, subject=subject, actor_name=staff.user.name
    )
    return _access_read(
        access,
        subject,
        _names(db, {access.granted_by_user_id, access.revoked_by_user_id}),
    )


def _permission_levels(request: Request, db: Session) -> PermissionLevelsRead:
    return PermissionLevelsRead(
        levels=permission_levels.all_levels(db),
        soon=lines_not_in_use(request.app),
    )


@router.get("/permissions", response_model=PermissionLevelsRead)
def get_department_permissions(
    request: Request,
    staff: StaffSession = Depends(require(Permission.ACCESS_MANAGE)),
    db: Session = Depends(get_db),
) -> PermissionLevelsRead:
    """What each department may do, line by line (President and Tech always do
    everything and are not listed)."""
    return _permission_levels(request, db)


@router.put(
    "/permissions",
    response_model=PermissionLevelsRead,
    openapi_extra=audited(AuditAction.ACCESS_PERMISSIONS),
)
def change_department_permissions(
    request: Request,
    payload: PermissionChangeRequest,
    staff: StaffSession = Depends(require(Permission.ACCESS_MANAGE)),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> PermissionLevelsRead:
    """Change what departments may do; it counts on their very next request."""
    changes = [
        permission_levels.Change(c.department, c.item, c.was, c.level)
        for c in payload.changes
    ]
    try:
        permission_levels.change_levels(db, actor=staff.user, changes=changes)
        db.commit()
    except access_service.AccessError as error:
        db.rollback()
        raise _refuse(error) from None
    return _permission_levels(request, db)


def _user_target(row: AdminAuditLog) -> int | None:
    """The account an entry is about, when it is about one."""
    if row.target_type == "user" and row.target_id and row.target_id.isdigit():
        return int(row.target_id)
    return None


def _audit_page(db: Session, statement, limit: int) -> AuditPage:
    """One page of ``statement`` (newest first): ``limit`` entries, with the names
    of the people they mention and the id to pass back for the next, older page."""
    rows = list(db.scalars(statement.limit(limit + 1)))
    page = rows[:limit]
    names = _names(
        db,
        {row.actor_user_id for row in page} | {_user_target(row) for row in page},
    )
    return AuditPage(
        items=[
            AuditEntryRead.model_validate(row).model_copy(
                update={
                    "actor_name": names.get(row.actor_user_id),
                    "target_name": names.get(_user_target(row)),
                }
            )
            for row in page
        ],
        next_before_id=page[-1].id if len(rows) > limit else None,
    )


@router.get("/audit", response_model=AuditPage)
def list_audit(
    limit: int = Query(AUDIT_PAGE_DEFAULT, ge=1, le=AUDIT_PAGE_MAX),
    before_id: int | None = Query(None, gt=0),
    action: str | None = Query(None, max_length=64),
    actor_user_id: int | None = Query(None, gt=0),
    target_type: str | None = Query(None, max_length=32),
    target_id: str | None = Query(None, max_length=64),
    staff: StaffSession = Depends(require(Permission.AUDIT_READ)),
    db: Session = Depends(get_db),
) -> AuditPage:
    """The audit log, newest first, ``limit`` at a time (pass ``next_before_id`` back
    as ``before_id``). The filters are ids and names of actions, never personal data."""
    statement = select(AdminAuditLog).order_by(AdminAuditLog.id.desc())
    if before_id is not None:
        statement = statement.where(AdminAuditLog.id < before_id)
    if action is not None:
        statement = statement.where(AdminAuditLog.action == action)
    if actor_user_id is not None:
        statement = statement.where(AdminAuditLog.actor_user_id == actor_user_id)
    if target_type is not None:
        statement = statement.where(AdminAuditLog.target_type == target_type)
    if target_id is not None:
        statement = statement.where(AdminAuditLog.target_id == target_id)
    return _audit_page(db, statement, limit)


@router.post("/audit/search", response_model=AuditPage, openapi_extra=read_only_post())
def search_audit(
    payload: AuditSearchRequest,
    staff: StaffSession = Depends(require(Permission.AUDIT_READ)),
    db: Session = Depends(get_db),
) -> AuditPage:
    """Search the log for what a person remembers: a name, a word, a date (see
    ``audit_search``). Same pages and filters as ``GET /audit``. A ``POST`` so that
    what is typed travels in the body, not in a URL that the access logs keep. Limited
    per account."""
    enforce_rate_limit(
        db,
        (
            RateLimit(
                "admin_audit_search",
                settings.RATE_LIMIT_ADMIN_AUDIT_SEARCH_PER_MINUTE,
                60,
            ),
        ),
        str(staff.user.id),
    )
    try:
        wanted = audit_search.conditions(db, payload.q)
    except audit_search.SearchError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": error.code, "message": error.message},
        ) from None
    audit_search.limit_query_time(db)
    statement = select(AdminAuditLog).where(*wanted)
    if payload.before_id is not None:
        statement = statement.where(AdminAuditLog.id < payload.before_id)
    if payload.action is not None:
        statement = statement.where(AdminAuditLog.action == payload.action)
    if payload.actor_user_id is not None:
        statement = statement.where(
            AdminAuditLog.actor_user_id == payload.actor_user_id
        )
    try:
        return _audit_page(
            db, statement.order_by(AdminAuditLog.id.desc()), payload.limit
        )
    except OperationalError as error:
        if not audit_search.took_too_long(error):
            raise
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "search_too_slow",
                "message": "The search took too long; try fewer words.",
            },
        ) from None


@router.get("/audit/filters", response_model=AuditFilterOptions)
def audit_filters(
    staff: StaffSession = Depends(require(Permission.AUDIT_READ)),
    db: Session = Depends(get_db),
) -> AuditFilterOptions:
    """What the filters of ``/audit`` can offer: every action that has an entry and
    every person who did something, so a menu does not depend on the pages already
    loaded. A command-line entry has no account, so it adds an action but no person."""
    actions = sorted(db.scalars(select(AdminAuditLog.action).distinct()))
    actor_ids = set(
        db.scalars(
            select(AdminAuditLog.actor_user_id)
            .where(AdminAuditLog.actor_user_id.is_not(None))
            .distinct()
        )
    )
    names = _names(db, actor_ids)
    return AuditFilterOptions(
        actions=actions,
        actors=[
            AuditActorRead(id=user_id, name=name)
            for user_id, name in sorted(
                names.items(), key=lambda item: (item[1], item[0])
            )
        ],
    )


SETTING_PERMISSION_MESSAGE = "You do not have permission for this setting."


def _setting_error(error: site_settings.SettingError) -> HTTPException:
    return HTTPException(
        status_code=error.status_code,
        detail={"code": error.code, "message": error.message},
    )


def _setting_read(db: Session, spec: site_settings.SettingSpec, staff: StaffSession):
    return SettingRead(
        **site_settings.describe(db, spec), can_write=spec.write in staff.permissions
    )


def _readable_setting(key: str, staff: StaffSession) -> site_settings.SettingSpec:
    try:
        spec = site_settings.spec_for(key)
    except site_settings.SettingError as error:
        raise _setting_error(error) from None
    if spec.read not in staff.permissions:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=SETTING_PERMISSION_MESSAGE
        )
    return spec


def _writable_setting(
    key: str, staff: StaffSession, db: Session
) -> site_settings.SettingSpec:
    spec = _readable_setting(key, staff)
    if spec.write not in staff.permissions:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=SETTING_PERMISSION_MESSAGE
        )
    if spec.sensitive:
        ensure_recent_password(db, staff)
    return spec


# What each setting needs is in ``site_settings.SETTINGS`` (its own read and write
# permission), so these routes only ask for a department and then check the key.
@router.get("/settings", response_model=list[SettingRead])
def list_settings(
    staff: StaffSession = Depends(require_any_staff), db: Session = Depends(get_db)
) -> list[SettingRead]:
    """The settings this person may read."""
    return [
        _setting_read(db, spec, staff)
        for spec in site_settings.SETTINGS.values()
        if spec.read in staff.permissions
    ]


@router.get("/settings/{key}", response_model=SettingRead)
def get_setting(
    key: str,
    staff: StaffSession = Depends(require_any_staff),
    db: Session = Depends(get_db),
) -> SettingRead:
    return _setting_read(db, _readable_setting(key, staff), staff)


@router.put(
    "/settings/{key}",
    response_model=SettingRead,
    openapi_extra=audited(AuditAction.SETTINGS_UPDATE),
)
def update_setting(
    key: str,
    payload: SettingUpdateRequest,
    staff: StaffSession = Depends(require_any_staff),
    db: Session = Depends(get_db),
) -> SettingRead:
    spec = _writable_setting(key, staff, db)
    try:
        site_settings.set_setting(db, actor=staff.user, key=key, value=payload.value)
        db.commit()
    except site_settings.SettingError as error:
        db.rollback()
        raise _setting_error(error) from None
    site_settings.clear_cache()
    return _setting_read(db, spec, staff)


@router.delete(
    "/settings/{key}",
    response_model=SettingRead,
    openapi_extra=audited(AuditAction.SETTINGS_UPDATE),
)
def reset_setting(
    key: str,
    staff: StaffSession = Depends(require_any_staff),
    db: Session = Depends(get_db),
) -> SettingRead:
    """Remove the stored value: the environment variable (or the default) rules."""
    spec = _writable_setting(key, staff, db)
    try:
        site_settings.reset_setting(db, actor=staff.user, key=key)
        db.commit()
    except site_settings.SettingError as error:
        db.rollback()
        raise _setting_error(error) from None
    site_settings.clear_cache()
    return _setting_read(db, spec, staff)


@router.post(
    "/reauth",
    response_model=ReauthRead,
    openapi_extra=audited(AuditAction.REAUTH_FAILED),
)
def confirm_password(
    payload: ReauthRequest,
    staff: StaffSession = Depends(require_any_staff),
    db: Session = Depends(get_db),
) -> ReauthRead:
    """Type the password again to unlock the sensitive actions for a few minutes, in
    this session only. Attempts are limited per account (every one counts, right or
    wrong) and a wrong password is written to the audit log."""
    enforce_rate_limit(
        db,
        (reauth.reauth_limit(settings.RATE_LIMIT_ADMIN_REAUTH_PER_15_MINUTES),),
        str(staff.user.id),
    )
    if not verify_password(payload.password, staff.user.password_hash):
        record(db, AuditAction.REAUTH_FAILED, actor=staff.user, target_type="session")
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "password_incorrect", "message": "Wrong password."},
        )
    jti = staff.session.payload["jti"]
    reauth.confirm(db, jti=jti, user_id=staff.user.id)
    db.commit()
    until = reauth.confirmed_until(db, jti=jti, user_id=staff.user.id)
    db.commit()
    return ReauthRead(
        valid_until=until,
        valid_for_seconds=int(reauth.REAUTH_VALID_FOR.total_seconds()),
    )
