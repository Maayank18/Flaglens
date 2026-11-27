#!/usr/bin/env python3
"""
Idempotent Flagsmith local DevKit seeder.
Runs inside the self-hosted Flagsmith Django container via `manage.py shell` or `python -`.
Creates/verifies:
  - Superuser: admin@flaglens.local / FlagLens2026!
  - Organisation: FlagLens Demo Org + MasterAPIKey
  - Project: FlagLens Storefront
  - Environments: Development, Production
  - Segment: beta_pro_users (plan EQUAL "pro")
  - 5 Demo Flags (Standard, Remote Config, Multivariate 50/50, Segment Override, Stale Rollout)
Outputs a single JSON line prefixed with __FLAGLENS_SEED_OUTPUT__: for bootstrap.mjs.
"""

import json
import os
import sys


def ensure_django():
    if "/app" not in sys.path:
        sys.path.insert(0, "/app")
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "app.settings.local")
    import django
    try:
        django.setup()
    except Exception:
        # Fallback if running under manage.py shell where django is already setup
        pass


ensure_django()

from django.contrib.auth import get_user_model
from rest_framework.test import APIClient
from organisations.models import Organisation, OrganisationRole, UserOrganisation
from api_keys.models import MasterAPIKey
from projects.models import Project
from environments.models import Environment

User = get_user_model()

ADMIN_EMAIL = os.environ.get("FLAGLENS_ADMIN_EMAIL", "admin@flaglens.local")
ADMIN_PASSWORD = os.environ.get("FLAGLENS_ADMIN_PASSWORD", "FlagLens2026!")
ORG_NAME = "FlagLens Demo Org"
MASTER_KEY_NAME = "FlagLens DevKit Master Key"
PROJECT_NAME = "FlagLens Storefront"
EXISTING_KEY = os.environ.get("FLAGLENS_EXISTING_MASTER_KEY", "").strip()


def api_request(client, method, path, data=None, expected=(200, 201)):
    fn = getattr(client, method.lower())
    resp = fn(path, data=data, format="json")
    if resp.status_code not in expected:
        raise RuntimeError(
            f"{method} {path} failed ({resp.status_code}): {getattr(resp, 'data', resp.content)}"
        )
    return resp.data


def ensure_admin_and_org():
    user, created = User.objects.get_or_create(
        email=ADMIN_EMAIL,
        defaults={
            "first_name": "FlagLens",
            "last_name": "Admin",
            "is_active": True,
            "is_staff": True,
            "is_superuser": True,
        },
    )
    if created or not user.check_password(ADMIN_PASSWORD):
        user.set_password(ADMIN_PASSWORD)
        user.is_active = True
        user.is_staff = True
        user.is_superuser = True
        user.save()

    org, _ = Organisation.objects.get_or_create(name=ORG_NAME)
    UserOrganisation.objects.get_or_create(
        user=user,
        organisation=org,
        defaults={"role": OrganisationRole.ADMIN.name},
    )
    return user, org


def ensure_master_api_key(client, org):
    # Check if caller passed an existing working MasterAPIKey from .flaglens.json
    if EXISTING_KEY:
        try:
            key_obj = MasterAPIKey.objects.get_from_key(EXISTING_KEY)
            if key_obj and key_obj.organisation_id == org.id and not key_obj.has_expired:
                return EXISTING_KEY
        except Exception:
            pass

    # Clean up prior FlagLens DevKit keys so plaintext key can be freshly issued on bootstrap
    MasterAPIKey.objects.filter(organisation=org, name=MASTER_KEY_NAME).delete()
    resp = api_request(
        client,
        "POST",
        f"/api/v1/organisations/{org.id}/master-api-keys/",
        {"name": MASTER_KEY_NAME, "is_admin": True},
        expected=(200, 201),
    )
    return resp["key"]


def ensure_project_and_envs(client, org):
    project = Project.objects.filter(organisation=org, name=PROJECT_NAME).first()
    if not project:
        data = api_request(
            client,
            "POST",
            "/api/v1/projects/",
            {"name": PROJECT_NAME, "organisation": org.id},
        )
        project = Project.objects.get(id=data["id"])

    envs = {}
    for env_name in ("Development", "Production"):
        env = Environment.objects.filter(project=project, name=env_name).first()
        if not env:
            data = api_request(
                client,
                "POST",
                "/api/v1/environments/",
                {"name": env_name, "project": project.id},
            )
            env = Environment.objects.get(id=data["id"])
        envs[env_name] = env

    return project, envs


def list_paginated(client, path):
    data = api_request(client, "GET", path, expected=(200,))
    if isinstance(data, dict) and "results" in data:
        return data["results"]
    return data


def ensure_segment(client, project):
    segments = list_paginated(client, f"/api/v1/projects/{project.id}/segments/")
    existing = next((s for s in segments if s["name"] == "beta_pro_users"), None)
    if existing:
        return existing

    return api_request(
        client,
        "POST",
        f"/api/v1/projects/{project.id}/segments/",
        {
            "name": "beta_pro_users",
            "description": "Pro subscription users eligible for VIP early access",
            "project": project.id,
            "rules": [
                {
                    "type": "ALL",
                    "rules": [],
                    "conditions": [
                        {
                            "operator": "EQUAL",
                            "property": "plan",
                            "value": "pro",
                        }
                    ],
                }
            ],
        },
    )


def ensure_feature(client, project, spec):
    features = list_paginated(client, f"/api/v1/projects/{project.id}/features/")
    existing = next((f for f in features if f["name"] == spec["name"]), None)
    if existing:
        return existing

    payload = {
        "name": spec["name"],
        "description": spec["description"],
        "type": spec.get("type", "STANDARD"),
        "default_enabled": spec.get("default_enabled", False),
        "initial_value": spec.get("initial_value", None),
        "is_archived": False,
    }
    if spec.get("multivariate_options"):
        payload["multivariate_options"] = spec["multivariate_options"]

    return api_request(
        client,
        "POST",
        f"/api/v1/projects/{project.id}/features/",
        payload,
    )


def ensure_env_feature_state(client, env, feature_id, enabled, value=None, mv_allocations=None):
    states = list_paginated(client, f"/api/v1/environments/{env.api_key}/featurestates/?feature={feature_id}")
    # Filter to environment default (no segment or identity override)
    fs = next(
        (s for s in states if s.get("feature") == feature_id and not s.get("feature_segment") and not s.get("identity")),
        None,
    )
    if not fs:
        raise RuntimeError(f"Missing default FeatureState for feature={feature_id} in env={env.name}")

    patch_payload = {
        "enabled": enabled,
        "feature_state_value": value,
    }
    if mv_allocations is not None and fs.get("multivariate_feature_state_values"):
        existing_mvs = fs["multivariate_feature_state_values"]
        updated_mvs = []
        for mv in existing_mvs:
            opt_id = mv["multivariate_feature_option"]
            pct = mv_allocations.get(opt_id, mv["percentage_allocation"])
            updated_mvs.append(
                {
                    "id": mv["id"],
                    "multivariate_feature_option": opt_id,
                    "percentage_allocation": pct,
                }
            )
        patch_payload["multivariate_feature_state_values"] = updated_mvs

    return api_request(
        client,
        "PATCH",
        f"/api/v1/environments/{env.api_key}/featurestates/{fs['id']}/",
        patch_payload,
        expected=(200,),
    )


def ensure_segment_override(client, env, feature_id, segment_id, enabled, value=None):
    states = list_paginated(client, f"/api/v1/environments/{env.api_key}/featurestates/?feature={feature_id}")
    existing_seg_fs = next(
        (
            s
            for s in states
            if s.get("feature") == feature_id
            and s.get("feature_segment")
            and (
                (isinstance(s["feature_segment"], dict) and s["feature_segment"].get("segment") == segment_id)
                or s.get("segment") == segment_id
            )
        ),
        None,
    )
    if existing_seg_fs:
        api_request(
            client,
            "PATCH",
            f"/api/v1/environments/{env.api_key}/featurestates/{existing_seg_fs['id']}/",
            {"enabled": enabled, "feature_state_value": value},
            expected=(200,),
        )
        return

    # Check existing feature-segments for this env+feature+segment
    existing_fsegs = list_paginated(
        client,
        f"/api/v1/features/feature-segments/?environment={env.id}&feature={feature_id}",
    )
    fseg = next((fs for fs in existing_fsegs if fs.get("segment") == segment_id), None)
    if not fseg:
        fseg = api_request(
            client,
            "POST",
            "/api/v1/features/feature-segments/",
            {
                "feature": feature_id,
                "segment": segment_id,
                "environment": env.id,
                "priority": 0,
            },
        )

    # Refresh states to see if Flagsmith auto-created the FeatureState for the FeatureSegment
    states = list_paginated(client, f"/api/v1/environments/{env.api_key}/featurestates/?feature={feature_id}")
    seg_fs = next(
        (
            s
            for s in states
            if s.get("feature_segment") == fseg["id"]
            or (isinstance(s.get("feature_segment"), dict) and s["feature_segment"].get("id") == fseg["id"])
        ),
        None,
    )
    if seg_fs:
        api_request(
            client,
            "PATCH",
            f"/api/v1/environments/{env.api_key}/featurestates/{seg_fs['id']}/",
            {"enabled": enabled, "feature_state_value": value},
            expected=(200,),
        )
    else:
        api_request(
            client,
            "POST",
            f"/api/v1/environments/{env.api_key}/featurestates/",
            {
                "feature": feature_id,
                "feature_segment": fseg["id"],
                "enabled": enabled,
                "feature_state_value": value,
            },
        )


def main():
    user, org = ensure_admin_and_org()
    client = APIClient()
    client.force_authenticate(user=user)

    master_key = ensure_master_api_key(client, org)
    project, envs = ensure_project_and_envs(client, org)
    segment = ensure_segment(client, project)

    flag_specs = [
        {
            "name": "ai_smart_search",
            "description": "AI-powered semantic storefront search bar (Dev ON / Prod OFF drift demo)",
            "type": "STANDARD",
            "dev": {"enabled": True, "value": None},
            "prod": {"enabled": False, "value": None},
        },
        {
            "name": "checkout_cta_copy",
            "description": "Remote configuration copy for primary checkout action button",
            "type": "STANDARD",
            "initial_value": "Proceed to Checkout",
            "dev": {"enabled": True, "value": "Instant 1-Click Buy"},
            "prod": {"enabled": True, "value": "Proceed to Checkout"},
        },
        {
            "name": "pricing_layout_exp",
            "description": "50/50 Multivariate pricing layout experiment (annual_first vs monthly_first)",
            "type": "MULTIVARIATE",
            "multivariate_options": [
                {
                    "type": "unicode",
                    "string_value": "annual_first",
                    "default_percentage_allocation": 50,
                },
                {
                    "type": "unicode",
                    "string_value": "monthly_first",
                    "default_percentage_allocation": 50,
                },
            ],
            "dev": {"enabled": True, "value": None},
            "prod": {"enabled": False, "value": None},
        },
        {
            "name": "vip_early_access",
            "description": "VIP Early Access gated to beta_pro_users segment (plan == 'pro')",
            "type": "STANDARD",
            "dev": {"enabled": False, "value": None},
            "prod": {"enabled": False, "value": None},
            "segment_override_dev": {"enabled": True, "value": "VIP_TIER_1"},
        },
        {
            "name": "legacy_holiday_banner",
            "description": "Fully rolled-out seasonal banner ready for AST stale-flag unwrapping",
            "type": "STANDARD",
            "dev": {"enabled": True, "value": None},
            "prod": {"enabled": True, "value": None},
        },
    ]

    seeded_names = []
    for spec in flag_specs:
        feature = ensure_feature(client, project, spec)
        feature_id = feature["id"]

        mv_allocs = None
        if spec.get("type") == "MULTIVARIATE" and feature.get("multivariate_options"):
            mv_allocs = {
                opt["id"]: opt.get("default_percentage_allocation", 50)
                for opt in feature["multivariate_options"]
            }

        ensure_env_feature_state(
            client,
            envs["Development"],
            feature_id,
            spec["dev"]["enabled"],
            spec["dev"]["value"],
            mv_allocs,
        )
        ensure_env_feature_state(
            client,
            envs["Production"],
            feature_id,
            spec["prod"]["enabled"],
            spec["prod"]["value"],
            mv_allocs,
        )

        if "segment_override_dev" in spec:
            ensure_segment_override(
                client,
                envs["Development"],
                feature_id,
                segment["id"],
                spec["segment_override_dev"]["enabled"],
                spec["segment_override_dev"]["value"],
            )

        seeded_names.append(spec["name"])

    output = {
        "apiUrl": "http://localhost:8000/api/v1",
        "adminEmail": ADMIN_EMAIL,
        "organisationId": org.id,
        "organisationName": org.name,
        "projectId": project.id,
        "projectName": project.name,
        "masterApiKey": master_key,
        "defaultEnvironment": "Development",
        "environments": {
            "Development": {
                "id": envs["Development"].id,
                "name": "Development",
                "apiKey": envs["Development"].api_key,
            },
            "Production": {
                "id": envs["Production"].id,
                "name": "Production",
                "apiKey": envs["Production"].api_key,
            },
        },
        "segment": {
            "id": segment["id"],
            "name": segment["name"],
        },
        "seededFlags": seeded_names,
    }
    print("__FLAGLENS_SEED_OUTPUT__:" + json.dumps(output))


if __name__ == "__main__":
    main()
