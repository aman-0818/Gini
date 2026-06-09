"""
Admin Portal Views — DB-driven, no hardcoded provider logic.
Uses the universal LLM engine and per-model hour quotas.
"""
import json
import logging
import os
import re
import threading
import time

from django.conf import settings
from django.db import transaction
from django.db.models import Sum, Count, Q, F, Max
from django.http import StreamingHttpResponse
from django.utils import timezone

from rest_framework import generics, permissions, status
from rest_framework.decorators import api_view, permission_classes, parser_classes
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.logging_utils import log_audit_event
from .models import (
    LLMProvider, UserLLMPermission, Conversation, Message,
    ConversationSummary, Document, LLMUsageLog, AppConfig, ConversionJob,
    PresentationJob,
)
from .serializers import (
    LLMProviderSerializer, LLMProviderListSerializer, LLMProviderCreateSerializer,
    UserLLMPermissionSerializer, UserLLMPermissionWriteSerializer,
    ConversationSerializer, ConversationListSerializer, ConversationCreateSerializer,
    ChatRequestSerializer, MessageSerializer, DocumentSerializer,
    LLMUsageLogSerializer, AppConfigSerializer, ConversionJobSerializer,
    ConversionRequestSerializer,
    PresentationJobSerializer, PresentationCreateSerializer, PresentationOutlineSerializer,
)
from .llm_engine import call_llm, stream_llm, get_system_prompt
from .llm_queue import llm_request_queue
from .services.pptx_generator import generate_pptx, parse_llm_slides, extract_presentation_metadata, get_available_themes
from .services.document_converter import (
    INPUT_FORMATS, OUTPUT_FORMATS, QUALITY_PRESETS,
    get_file_category, get_available_outputs, convert_document, cleanup_temp_file,
)

logger = logging.getLogger(__name__)

# FIX (ThreadPoolExecutor removed):
# _presentation_executor = ThreadPoolExecutor(max_workers=5) — REMOVED.
# Presentation generation now runs via Celery (admin_portal/tasks.py).
# See docker-compose.yml: celery-worker service handles all 'presentations' queue jobs.


# ===========================================================================
#  Admin Dashboard
# ===========================================================================

@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def admin_dashboard_stats(request):
    """Dashboard stats for admin panel."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    from accounts.models import User
    total_users = User.objects.count()
    total_admins = User.objects.filter(role='admin').count()
    active_users = User.objects.filter(is_active=True).count()
    recent_users = User.objects.order_by('-date_joined')[:5].values(
        'id', 'username', 'email', 'date_joined'
    )

    return Response({
        'total_users': total_users,
        'total_admins': total_admins,
        'active_users': active_users,
        'recent_users': list(recent_users),
    })


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def admin_usage_stats(request):
    """Global LLM usage stats for admin."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    totals = LLMUsageLog.objects.aggregate(
        total_tokens=Sum('total_tokens'),
        total_cost=Sum('cost_usd'),
    )
    by_user = list(
        LLMUsageLog.objects.values('user__username', 'user__email')
        .annotate(total_tokens=Sum('total_tokens'), total_cost=Sum('cost_usd'))
        .order_by('-total_tokens')[:20]
    )
    by_model = list(
        LLMUsageLog.objects.values('model')
        .annotate(
            total_tokens=Sum('total_tokens'),
            total_cost=Sum('cost_usd'),
            provider=Max('provider'),
        )
        .order_by('-total_tokens')[:20]
    )

    return Response({
        'totals': totals,
        'by_user': by_user,
        'by_model': by_model,
    })


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def admin_usage_analytics(request):
    """
    Comprehensive usage analytics for admin dashboard.
    Query params: days (default 30), start, end
    """
    from accounts.models import User
    from django.db.models import Avg, Max, Min
    from django.db.models.functions import TruncDate, TruncHour
    from datetime import timedelta
    import decimal

    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    # Date range
    try:
        days = int(request.query_params.get('days', 30))
    except (ValueError, TypeError):
        days = 30
    start_str = request.query_params.get('start')
    end_str = request.query_params.get('end')

    if start_str and end_str:
        from django.utils.dateparse import parse_datetime
        start_date = parse_datetime(start_str) or (timezone.now() - timedelta(days=days))
        end_date = parse_datetime(end_str) or timezone.now()
    else:
        end_date = timezone.now()
        start_date = end_date - timedelta(days=days)

    logs = LLMUsageLog.objects.filter(created_at__gte=start_date, created_at__lte=end_date)

    # --- Overview totals ---
    totals = logs.aggregate(
        total_requests=Count('id'),
        sum_tokens=Sum('total_tokens'),
        sum_prompt_tokens=Sum('prompt_tokens'),
        sum_completion_tokens=Sum('completion_tokens'),
        sum_cost=Sum('cost_usd'),
        avg_tokens=Avg('total_tokens'),
        avg_latency=Avg('latency_ms'),
        max_latency=Max('latency_ms'),
        min_latency=Min('latency_ms'),
    )
    # Convert Decimal to float for JSON
    for k in totals:
        if isinstance(totals[k], decimal.Decimal):
            totals[k] = float(totals[k])

    # Remap keys for frontend compatibility
    totals = {
        'total_requests': totals['total_requests'],
        'total_tokens': totals['sum_tokens'],
        'total_prompt_tokens': totals['sum_prompt_tokens'],
        'total_completion_tokens': totals['sum_completion_tokens'],
        'total_cost': totals['sum_cost'],
        'avg_tokens_per_request': totals['avg_tokens'],
        'avg_latency': totals['avg_latency'],
        'max_latency': totals['max_latency'],
        'min_latency': totals['min_latency'],
    }

    # Unique users count
    totals['unique_users'] = logs.values('user').distinct().count()
    totals['active_models'] = logs.values('model').distinct().count()

    # --- Daily trend (fill in zero-activity days for a complete timeline) ---
    daily_trend_raw = list(
        logs.annotate(date=TruncDate('created_at'))
        .values('date')
        .annotate(
            requests=Count('id'),
            tokens=Sum('total_tokens'),
            cost=Sum('cost_usd'),
            users=Count('user', distinct=True),
            avg_latency=Avg('latency_ms'),
        )
        .order_by('date')
    )
    # Build a lookup by date
    trend_by_date = {}
    for row in daily_trend_raw:
        d = row['date']
        for k in ('cost',):
            if isinstance(row.get(k), decimal.Decimal):
                row[k] = float(row[k])
        trend_by_date[d] = row

    # Fill every day in the range
    daily_trend = []
    current_day = start_date.date() if hasattr(start_date, 'date') else start_date
    end_day = end_date.date() if hasattr(end_date, 'date') else end_date
    while current_day <= end_day:
        if current_day in trend_by_date:
            entry = trend_by_date[current_day]
            entry['date'] = current_day.isoformat()
            daily_trend.append(entry)
        else:
            daily_trend.append({
                'date': current_day.isoformat(),
                'requests': 0,
                'tokens': 0,
                'cost': 0.0,
                'users': 0,
                'avg_latency': None,
            })
        current_day += timedelta(days=1)

    # --- By model (with detailed stats, merged across providers) ---
    by_model = list(
        logs.values('model')
        .annotate(
            requests=Count('id'),
            total_tokens=Sum('total_tokens'),
            prompt_tokens=Sum('prompt_tokens'),
            completion_tokens=Sum('completion_tokens'),
            total_cost=Sum('cost_usd'),
            avg_latency=Avg('latency_ms'),
            unique_users=Count('user', distinct=True),
            last_used=Max('created_at'),
            provider=Max('provider'),
        )
        .order_by('-total_tokens')
    )
    for row in by_model:
        for k in ('total_cost',):
            if isinstance(row.get(k), decimal.Decimal):
                row[k] = float(row[k])
        if row.get('last_used'):
            row['last_used'] = row['last_used'].isoformat()

    # --- By user (with detailed stats) ---
    by_user = list(
        logs.filter(user__isnull=False)
        .values('user__id', 'user__username', 'user__email')
        .annotate(
            requests=Count('id'),
            total_tokens=Sum('total_tokens'),
            prompt_tokens=Sum('prompt_tokens'),
            completion_tokens=Sum('completion_tokens'),
            total_cost=Sum('cost_usd'),
            avg_latency=Avg('latency_ms'),
            models_used=Count('model', distinct=True),
            last_active=Max('created_at'),
        )
        .order_by('-total_tokens')[:50]
    )
    for row in by_user:
        for k in ('total_cost',):
            if isinstance(row.get(k), decimal.Decimal):
                row[k] = float(row[k])
        if row.get('last_active'):
            row['last_active'] = row['last_active'].isoformat()

    # --- Hourly distribution (activity heatmap) ---
    hourly = list(
        logs.annotate(hour=TruncHour('created_at'))
        .values('hour')
        .annotate(requests=Count('id'))
        .order_by('hour')
    )
    # Compress into hour-of-day summary
    hour_of_day = {}
    for row in hourly:
        h = row['hour'].hour if row['hour'] else 0
        hour_of_day[h] = hour_of_day.get(h, 0) + row['requests']
    activity_by_hour = [{'hour': h, 'requests': hour_of_day.get(h, 0)} for h in range(24)]

    # --- Top conversations by token usage ---
    top_conversations = list(
        logs.filter(user__isnull=False)
        .values('user__username')
        .annotate(
            conversations=Count('id'),
            tokens=Sum('total_tokens'),
        )
        .order_by('-tokens')[:10]
    )

    # --- Cost breakdown by provider type ---
    cost_by_provider = list(
        logs.values('provider')
        .annotate(
            total_cost=Sum('cost_usd'),
            total_tokens=Sum('total_tokens'),
            requests=Count('id'),
        )
        .order_by('-total_cost')
    )
    for row in cost_by_provider:
        for k in ('total_cost',):
            if isinstance(row.get(k), decimal.Decimal):
                row[k] = float(row[k])

    # --- Per-user model breakdown ---
    # For each user, show how much they used each model (merged across providers)
    user_model_breakdown = list(
        logs.filter(user__isnull=False)
        .values('user__id', 'user__username', 'model')
        .annotate(
            requests=Count('id'),
            total_tokens=Sum('total_tokens'),
            total_cost=Sum('cost_usd'),
            avg_latency=Avg('latency_ms'),
            last_used=Max('created_at'),
            provider=Max('provider'),
        )
        .order_by('user__username', '-total_tokens')
    )
    for row in user_model_breakdown:
        for k in ('total_cost',):
            if isinstance(row.get(k), decimal.Decimal):
                row[k] = float(row[k])
        if row.get('last_used'):
            row['last_used'] = row['last_used'].isoformat()

    # --- Model popularity ranking ---
    model_popularity = list(
        logs.values('model')
        .annotate(
            request_count=Count('id'),
            unique_users=Count('user', distinct=True),
            total_tokens=Sum('total_tokens'),
            total_cost=Sum('cost_usd'),
            provider=Max('provider'),
        )
        .order_by('-request_count')
    )
    for row in model_popularity:
        for k in ('total_cost',):
            if isinstance(row.get(k), decimal.Decimal):
                row[k] = float(row[k])

    return Response({
        'period': {
            'start': start_date.isoformat(),
            'end': end_date.isoformat(),
            'days': days,
        },
        'totals': totals,
        'daily_trend': daily_trend,
        'by_model': by_model,
        'by_user': by_user,
        'activity_by_hour': activity_by_hour,
        'top_conversations': top_conversations,
        'cost_by_provider': cost_by_provider,
        'user_model_breakdown': user_model_breakdown,
        'model_popularity': model_popularity,
    })


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def my_usage_stats(request):
    """Current user's LLM usage."""
    logs = LLMUsageLog.objects.filter(user=request.user)
    totals = logs.aggregate(
        total_prompt_tokens=Sum('prompt_tokens'),
        total_completion_tokens=Sum('completion_tokens'),
        total_tokens=Sum('total_tokens'),
        total_cost=Sum('cost_usd'),
    )
    by_provider = list(
        logs.values('provider')
        .annotate(total_tokens=Sum('total_tokens'), total_cost=Sum('cost_usd'))
        .order_by('-total_tokens')
    )
    return Response({'totals': totals, 'by_provider': by_provider})


# ===========================================================================
#  Admin — User Management
# ===========================================================================

@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def admin_user_list(request):
    """List all users with their permissions and session info."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    from accounts.models import User, SessionLog
    from django.db.models import Prefetch, Count

    # Prefetch only last 5 sessions per user + annotate total count in one query
    recent_sessions_qs = SessionLog.objects.order_by('-started_at')[:5]
    users = User.objects.prefetch_related(
        'llm_permissions__llm_provider',
        Prefetch('session_logs', queryset=recent_sessions_qs, to_attr='_prefetched_sessions'),
    ).annotate(session_total_count=Count('session_logs')).order_by('-date_joined')

    result = []
    for u in users:
        recent_sessions = getattr(u, '_prefetched_sessions', [])
        session_total = u.session_total_count
        perms = u.llm_permissions.all()  # Already prefetched with llm_provider
        perm_names = [p.llm_provider.name for p in perms]

        # Build per-model quota info
        model_quotas = []
        for p in perms:
            model_quotas.append({
                'provider_id': p.llm_provider.id,
                'provider_name': p.llm_provider.name,
                'provider_display_name': p.llm_provider.display_name,
                'quota_minutes': p.quota_minutes,
                'used_seconds': p.used_seconds,
                'remaining_seconds': p.get_remaining_seconds(),
                'is_active': p.is_active,
            })

        result.append({
            'id': u.id,
            'username': u.username,
            'email': u.email or '',
            'first_name': u.first_name,
            'last_name': u.last_name,
            'role': u.role,
            'ad_id': u.ad_id,
            'is_active': u.is_active,
            'date_joined': u.date_joined.isoformat(),
            'llm_permissions': perm_names,
            'model_quotas': model_quotas,
            'session_quota_minutes': u.session_quota_minutes,
            'session_used_seconds': u.session_used_seconds,
            'session_remaining_seconds': u.get_session_remaining_seconds(),
            'session_started_at': u.session_started_at.isoformat() if u.session_started_at else None,
            'session_total_count': session_total,
            'cost_quota_usd': str(u.cost_quota_usd) if u.cost_quota_usd is not None else None,
            'cost_used_usd': str(u.cost_used_usd) if u.cost_used_usd else '0',
            'has_document_converter': u.has_document_converter,
            'has_presentation_creator': u.has_presentation_creator,
            'presentation_quality_tiers': u.presentation_quality_tiers or [],
            'session_logs': [
                {
                    'id': sl.id,
                    'started_at': sl.started_at.isoformat(),
                    'ended_at': sl.ended_at.isoformat() if sl.ended_at else None,
                    'duration_seconds': sl.duration_seconds,
                }
                for sl in recent_sessions
            ],
        })

    return Response(result)


@api_view(['POST'])
@permission_classes([permissions.IsAuthenticated])
def admin_user_search(request):
    """Search Azure AD for users."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    query = request.data.get('query', '').strip()
    if not query or len(query) < 2:
        return Response({'error': 'Query must be at least 2 characters'}, status=400)

    # Try Azure AD Graph
    if getattr(settings, 'AZURE_AD_GRAPH_ENABLED', False):
        try:
            from accounts.graph_client import GraphClient
            client = GraphClient()
            results = client.search_users(query, limit=20)
            return Response({'results': results})
        except Exception as e:
            logger.warning(f"Azure AD Graph search failed: {e}")
            return Response({'error': f'Azure AD search failed: {e}'}, status=502)

    return Response({'error': 'User directory search not configured'}, status=501)


def _normalize_session_quota_input(data):
    """Parse days/hours/minutes into total minutes."""
    days = data.get('session_quota_days')
    hours = data.get('session_quota_hours')
    minutes = data.get('session_quota_minutes')

    if days is None and hours is None and minutes is None:
        return None

    total = 0
    if days is not None:
        total += int(days) * 1440
    if hours is not None:
        total += int(hours) * 60
    if minutes is not None:
        total += int(minutes)

    return total if total > 0 else None


@api_view(['POST'])
@permission_classes([permissions.IsAuthenticated])
def admin_user_sync(request):
    """Create or update a user from AD search results."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    from accounts.models import User

    ad_id = request.data.get('ad_id', '').strip()
    role = request.data.get('role', 'user')
    llm_permissions = request.data.get('llm_permissions', [])
    session_quota = _normalize_session_quota_input(request.data)
    cost_quota_raw = request.data.get('cost_quota_usd')

    if not ad_id:
        return Response({'error': 'ad_id is required'}, status=400)

    # Lookup or create user
    user = None
    for field in ['ad_id', 'email', 'username']:
        try:
            user = User.objects.get(**{field: ad_id})
            break
        except User.DoesNotExist:
            continue

    created = False
    if not user:
        # Try Graph API to get user details
        user_data = {}
        if getattr(settings, 'AZURE_AD_GRAPH_ENABLED', False):
            try:
                from accounts.graph_client import GraphClient
                client = GraphClient()
                results = client.search_users(ad_id)
                if results:
                    user_data = results[0]
            except Exception:
                pass

        username = user_data.get('username') or ad_id.split('@')[0]
        try:
            user = User.objects.create(
                username=username,
                email=user_data.get('email') or ad_id if '@' in ad_id else '',
                ad_id=user_data.get('ad_id') or ad_id,
                first_name=user_data.get('first_name') or '',
                last_name=user_data.get('last_name') or '',
                role=role,
                is_active=True,
            )
            created = True
        except Exception as exc:
            # Handle duplicate key or other DB errors gracefully
            logger.exception(f"Failed to create user {username}: {exc}")
            # Retry lookup — the sequence may have been out of sync
            user = (
                User.objects.filter(username=username).first()
                or User.objects.filter(email__iexact=ad_id).first()
            )
            if not user:
                return Response(
                    {'error': f'Failed to create user: {exc}'},
                    status=500,
                )

    # Update role and quota
    user.role = role
    if session_quota is not None:
        if user.session_quota_minutes != session_quota:
            user.session_used_seconds = 0
        user.session_quota_minutes = session_quota
    elif session_quota is None and ('session_quota_hours' in request.data or 'session_quota_days' in request.data or 'session_quota_minutes' in request.data):
        user.session_quota_minutes = None

    # Cost quota
    if cost_quota_raw is not None:
        from decimal import Decimal, InvalidOperation
        try:
            user.cost_quota_usd = Decimal(str(cost_quota_raw)) if cost_quota_raw else None
        except (InvalidOperation, ValueError):
            pass

    # Feature flags
    has_document_converter = request.data.get('has_document_converter')
    if has_document_converter is not None:
        user.has_document_converter = bool(has_document_converter)

    has_presentation_creator = request.data.get('has_presentation_creator')
    if has_presentation_creator is not None:
        user.has_presentation_creator = bool(has_presentation_creator)

    presentation_quality_tiers = request.data.get('presentation_quality_tiers')
    if presentation_quality_tiers is not None:
        user.presentation_quality_tiers = presentation_quality_tiers

    cloud_role = request.data.get('cloud_role')
    valid_cloud_roles = ['none', 'cloud_admin', 'cloud_operator', 'cloud_viewer']
    if cloud_role is not None and cloud_role in valid_cloud_roles:
        user.cloud_role = cloud_role

    user.save()

    # Update LLM permissions
    if llm_permissions:
        current_perms = set(
            UserLLMPermission.objects.filter(user=user)
            .values_list('llm_provider__name', flat=True)
        )
        desired_perms = set(llm_permissions)

        # Add new permissions
        for perm_name in desired_perms - current_perms:
            try:
                provider = LLMProvider.objects.get(name=perm_name)
                UserLLMPermission.objects.create(
                    user=user,
                    llm_provider=provider,
                    granted_by=request.user,
                )
            except LLMProvider.DoesNotExist:
                pass

        # Remove revoked permissions
        UserLLMPermission.objects.filter(
            user=user,
            llm_provider__name__in=current_perms - desired_perms,
        ).delete()

    log_audit_event(
        action='user_created' if created else 'user_updated',
        performed_by=request.user,
        action_target=user.username,
        description=f"{'Created' if created else 'Updated'} user {user.username} with role={role}",
        request=request,
    )

    return Response({
        'message': f"User {'created' if created else 'updated'} successfully",
        'user': {
            'id': user.id,
            'username': user.username,
            'email': user.email,
            'role': user.role,
            'ad_id': user.ad_id,
            'is_active': user.is_active,
            'session_quota_minutes': user.session_quota_minutes,
            'cost_quota_usd': str(user.cost_quota_usd) if user.cost_quota_usd is not None else None,
            'cost_used_usd': str(user.cost_used_usd),
        },
    })


@api_view(['PATCH', 'DELETE'])
@permission_classes([permissions.IsAuthenticated])
def admin_user_toggle(request, user_id):
    """Update or delete a user."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    from accounts.models import User, SessionLog

    try:
        user = User.objects.get(pk=user_id)
    except User.DoesNotExist:
        return Response({'error': 'User not found'}, status=404)

    if request.method == 'DELETE':
        if user.pk == request.user.pk:
            return Response({'error': 'Cannot delete your own account'}, status=400)
        username = user.username
        user.delete()
        log_audit_event(
            action='user_deleted',
            performed_by=request.user,
            action_target=username,
            description=f"Deleted user {username}",
            request=request,
        )
        return Response({'message': f'User {username} deleted'})

    # PATCH
    data = request.data

    if 'is_active' in data:
        user.is_active = data['is_active']
    if 'role' in data:
        user.role = data['role']
    if 'has_document_converter' in data:
        user.has_document_converter = data['has_document_converter']
    if 'has_presentation_creator' in data:
        user.has_presentation_creator = data['has_presentation_creator']
    if 'presentation_quality_tiers' in data:
        tiers = data['presentation_quality_tiers']
        valid_tiers = {'pro', 'gini_pro'}
        if isinstance(tiers, list):
            user.presentation_quality_tiers = [t for t in tiers if t in valid_tiers]

    session_quota = _normalize_session_quota_input(data)
    if session_quota is not None:
        if user.session_quota_minutes != session_quota:
            user.session_used_seconds = 0
        user.session_quota_minutes = session_quota
    elif 'session_quota_hours' in data or 'session_quota_minutes' in data or 'session_quota_days' in data:
        hours_val = data.get('session_quota_hours')
        days_val = data.get('session_quota_days')
        mins_val = data.get('session_quota_minutes')
        if hours_val is None and mins_val is None and days_val is None:
            user.session_quota_minutes = None

    # Cost quota
    if 'cost_quota_usd' in data:
        from decimal import Decimal, InvalidOperation
        raw = data['cost_quota_usd']
        try:
            user.cost_quota_usd = Decimal(str(raw)) if raw is not None and str(raw).strip() != '' else None
        except (InvalidOperation, ValueError):
            pass

    user.save()

    # Update LLM permissions
    if 'llm_permissions' in data:
        llm_permissions = data['llm_permissions']
        current_perms = set(
            UserLLMPermission.objects.filter(user=user)
            .values_list('llm_provider__name', flat=True)
        )
        desired_perms = set(llm_permissions)

        for perm_name in desired_perms - current_perms:
            try:
                provider = LLMProvider.objects.get(name=perm_name)
                UserLLMPermission.objects.create(
                    user=user, llm_provider=provider, granted_by=request.user,
                )
            except LLMProvider.DoesNotExist:
                pass

        UserLLMPermission.objects.filter(
            user=user,
            llm_provider__name__in=current_perms - desired_perms,
        ).delete()

    # Update per-model quotas if provided
    if 'model_quotas' in data:
        for mq in data['model_quotas']:
            pid = mq.get('provider_id')
            quota_minutes = mq.get('quota_minutes')
            try:
                perm = UserLLMPermission.objects.get(
                    user=user, llm_provider_id=pid
                )
                if quota_minutes is not None:
                    perm.quota_minutes = quota_minutes
                else:
                    perm.quota_minutes = None
                perm.save()
            except UserLLMPermission.DoesNotExist:
                pass

    log_audit_event(
        action='user_updated',
        performed_by=request.user,
        action_target=user.username,
        description=f"Updated user {user.username}",
        request=request,
    )

    # Build response
    perms = UserLLMPermission.objects.filter(user=user).select_related('llm_provider')
    perm_names = [p.llm_provider.name for p in perms]
    model_quotas = []
    for p in perms:
        model_quotas.append({
            'provider_id': p.llm_provider.id,
            'provider_name': p.llm_provider.name,
            'provider_display_name': p.llm_provider.display_name,
            'quota_minutes': p.quota_minutes,
            'used_seconds': p.used_seconds,
            'remaining_seconds': p.get_remaining_seconds(),
            'is_active': p.is_active,
        })
    session_logs = SessionLog.objects.filter(user=user).order_by('-started_at')[:5]

    return Response({
        'message': 'User updated successfully',
        'user': {
            'id': user.id,
            'username': user.username,
            'email': user.email or '',
            'role': user.role,
            'ad_id': user.ad_id,
            'is_active': user.is_active,
            'date_joined': user.date_joined.isoformat(),
            'llm_permissions': perm_names,
            'model_quotas': model_quotas,
            'session_quota_minutes': user.session_quota_minutes,
            'session_used_seconds': user.session_used_seconds,
            'session_remaining_seconds': user.get_session_remaining_seconds(),
            'session_started_at': user.session_started_at.isoformat() if user.session_started_at else None,
            'session_total_count': SessionLog.objects.filter(user=user).count(),
            'cost_quota_usd': str(user.cost_quota_usd) if user.cost_quota_usd is not None else None,
            'cost_used_usd': str(user.cost_used_usd) if user.cost_used_usd else '0',
            'has_document_converter': user.has_document_converter,
            'has_presentation_creator': user.has_presentation_creator,
            'presentation_quality_tiers': user.presentation_quality_tiers or [],
            'session_logs': [
                {
                    'id': sl.id,
                    'started_at': sl.started_at.isoformat(),
                    'ended_at': sl.ended_at.isoformat() if sl.ended_at else None,
                    'duration_seconds': sl.duration_seconds,
                }
                for sl in session_logs
            ],
        },
    })


# ===========================================================================
#  Admin — API Key Management (encrypted storage)
# ===========================================================================

@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def api_key_status(request):
    """List all providers with their API key status (admin only)."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    from .encryption import is_encryption_available, mask_api_key

    providers = LLMProvider.objects.all().order_by('sort_order', 'display_name')
    result = []
    for p in providers:
        key = p.get_api_key()
        result.append({
            'id': p.id,
            'name': p.name,
            'display_name': p.display_name,
            'provider_type': p.provider_type,
            'model_name': p.model_name,
            'api_key_source': p.get_api_key_source() if p.provider_type != 'ollama' else 'ollama',
            'api_key_env_var': p.api_key_env_var,
            'has_api_key': bool(key and key.strip()) if p.provider_type != 'ollama' else True,
            'api_key_preview': mask_api_key(key) if key and p.provider_type != 'ollama' else '',
            'is_active': p.is_active,
        })

    return Response({
        'encryption_available': is_encryption_available(),
        'providers': result,
    })


@api_view(['POST'])
@permission_classes([permissions.IsAuthenticated])
def api_key_set(request, provider_id):
    """Encrypt and store an API key for a provider (admin only)."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    from .encryption import is_encryption_available

    if not is_encryption_available():
        return Response(
            {'error': 'Encryption not configured. Add ENCRYPTION_KEY to .env and restart.'},
            status=400,
        )

    try:
        provider = LLMProvider.objects.get(pk=provider_id)
    except LLMProvider.DoesNotExist:
        return Response({'error': 'Provider not found'}, status=404)

    api_key = request.data.get('api_key', '').strip()
    if not api_key:
        return Response({'error': 'api_key is required'}, status=400)

    try:
        provider.set_api_key(api_key)
    except RuntimeError as e:
        return Response({'error': str(e)}, status=400)

    log_audit_event(
        action='permission_granted',
        performed_by=request.user,
        action_target=provider.name,
        action_target_type='api_key',
        description=f"Set encrypted API key for provider: {provider.display_name}",
        request=request,
    )

    from .encryption import mask_api_key
    return Response({
        'message': f'API key set for {provider.display_name}',
        'api_key_source': 'db',
        'api_key_preview': mask_api_key(api_key),
    })


@api_view(['DELETE'])
@permission_classes([permissions.IsAuthenticated])
def api_key_delete(request, provider_id):
    """Remove the encrypted API key from DB for a provider (admin only)."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    try:
        provider = LLMProvider.objects.get(pk=provider_id)
    except LLMProvider.DoesNotExist:
        return Response({'error': 'Provider not found'}, status=404)

    had_key = bool(provider.encrypted_api_key)
    provider.clear_api_key()

    if had_key:
        log_audit_event(
            action='permission_revoked',
            performed_by=request.user,
            action_target=provider.name,
            action_target_type='api_key',
            description=f"Removed encrypted API key for provider: {provider.display_name}",
            request=request,
        )

    # Check if env fallback exists
    source = provider.get_api_key_source()
    return Response({
        'message': f'Encrypted API key removed for {provider.display_name}',
        'api_key_source': source,
        'has_api_key': source != 'none',
    })


@api_view(['POST'])
@permission_classes([permissions.IsAuthenticated])
def api_key_verify(request, provider_id):
    """Test-verify that the API key works by making a minimal request (admin only)."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    try:
        provider = LLMProvider.objects.get(pk=provider_id)
    except LLMProvider.DoesNotExist:
        return Response({'error': 'Provider not found'}, status=404)

    key = provider.get_api_key()
    if not key or not key.strip():
        return Response({'error': 'No API key configured for this provider'}, status=400)

    # Attempt a lightweight call to verify the key works
    try:
        from .llm_engine import call_llm
        result = call_llm(provider, [{'role': 'user', 'content': 'Say "ok"'}])
        return Response({
            'status': 'success',
            'message': f'API key verified — {provider.display_name} responded successfully',
        })
    except Exception as exc:
        return Response({
            'status': 'error',
            'message': f'Verification failed: {str(exc)}',
        }, status=400)


@api_view(['POST'])
@permission_classes([permissions.IsAuthenticated])
def api_key_migrate_from_env(request):
    """Migrate all existing .env API keys into encrypted DB storage (admin only)."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    from .encryption import is_encryption_available

    if not is_encryption_available():
        return Response(
            {'error': 'Encryption not configured. Add ENCRYPTION_KEY to .env and restart.'},
            status=400,
        )

    migrated = []
    skipped = []
    errors = []

    for provider in LLMProvider.objects.all():
        if provider.provider_type == 'ollama':
            skipped.append({'name': provider.name, 'reason': 'Ollama needs no key'})
            continue
        if provider.encrypted_api_key:
            skipped.append({'name': provider.name, 'reason': 'Already has DB key'})
            continue
        if not provider.api_key_env_var:
            skipped.append({'name': provider.name, 'reason': 'No env var configured'})
            continue

        from decouple import config
        env_key = config(provider.api_key_env_var, default='')
        if not env_key or not env_key.strip():
            skipped.append({'name': provider.name, 'reason': f'{provider.api_key_env_var} is empty'})
            continue

        try:
            provider.set_api_key(env_key)
            migrated.append(provider.name)
        except Exception as exc:
            errors.append({'name': provider.name, 'error': str(exc)})

    if migrated:
        log_audit_event(
            action='permission_granted',
            performed_by=request.user,
            action_target=', '.join(migrated),
            action_target_type='api_key',
            description=f"Migrated {len(migrated)} API key(s) from .env to encrypted DB storage",
            request=request,
        )

    return Response({
        'migrated': migrated,
        'skipped': skipped,
        'errors': errors,
        'message': f'Migrated {len(migrated)} key(s), skipped {len(skipped)}, errors {len(errors)}',
    })


# ===========================================================================
#  Admin — LLM Provider Management
# ===========================================================================

@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def get_llm_providers(request):
    """
    List LLM providers visible to the requesting user.
    Admins see all providers; regular users see only providers they have permission for.
    """
    if request.user.is_admin():
        providers = LLMProvider.objects.filter(is_active=True)
        serializer = LLMProviderSerializer(providers, many=True)
    else:
        permitted_ids = UserLLMPermission.objects.filter(
            user=request.user, is_active=True,
        ).values_list('llm_provider_id', flat=True)
        providers = LLMProvider.objects.filter(id__in=permitted_ids, is_active=True)
        serializer = LLMProviderListSerializer(providers, many=True)

    # Enrich with per-user quota info for non-admin
    data = serializer.data
    if not request.user.is_admin():
        perms = {
            p.llm_provider_id: p
            for p in UserLLMPermission.objects.filter(
                user=request.user, is_active=True
            ).select_related('llm_provider')
        }
        for item in data:
            perm = perms.get(item['id'])
            if perm:
                item['quota_remaining_seconds'] = perm.get_remaining_seconds()
                item['quota_total_seconds'] = (perm.quota_minutes * 60) if perm.quota_minutes else None
                item['used_seconds'] = perm.used_seconds
            else:
                item['quota_remaining_seconds'] = None
                item['quota_total_seconds'] = None
                item['used_seconds'] = 0

    return Response(data)


@api_view(['POST'])
@permission_classes([permissions.IsAuthenticated])
def create_llm_provider(request):
    """Create a new LLM provider (admin only)."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    serializer = LLMProviderCreateSerializer(data=request.data)
    if not serializer.is_valid():
        return Response(serializer.errors, status=400)

    provider = serializer.save()

    log_audit_event(
        action='permission_granted',
        performed_by=request.user,
        action_target=provider.name,
        action_target_type='permission',
        description=f"Created LLM provider: {provider.display_name}",
        request=request,
    )

    return Response(LLMProviderSerializer(provider).data, status=201)


@api_view(['PATCH', 'DELETE'])
@permission_classes([permissions.IsAuthenticated])
def update_llm_provider(request, provider_id):
    """Update or delete an LLM provider (admin only)."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    try:
        provider = LLMProvider.objects.get(pk=provider_id)
    except LLMProvider.DoesNotExist:
        return Response({'error': 'Provider not found'}, status=404)

    if request.method == 'DELETE':
        name = provider.name
        provider.delete()
        log_audit_event(
            action='permission_revoked',
            performed_by=request.user,
            action_target=name,
            action_target_type='permission',
            description=f"Deleted LLM provider: {name}",
            request=request,
        )
        return Response({'message': f'Provider {name} deleted'})

    serializer = LLMProviderCreateSerializer(provider, data=request.data, partial=True)
    if not serializer.is_valid():
        return Response(serializer.errors, status=400)
    serializer.save()
    return Response(LLMProviderSerializer(provider).data)


# ===========================================================================
#  Admin — User Permission Management
# ===========================================================================

@api_view(['GET', 'POST'])
@permission_classes([permissions.IsAuthenticated])
def manage_user_permissions(request, user_id):
    """Get or set per-model permissions for a user."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    from accounts.models import User
    try:
        user = User.objects.get(pk=user_id)
    except User.DoesNotExist:
        return Response({'error': 'User not found'}, status=404)

    if request.method == 'GET':
        perms = UserLLMPermission.objects.filter(user=user).select_related('llm_provider')
        return Response(UserLLMPermissionSerializer(perms, many=True).data)

    # POST — update permissions
    permissions_data = request.data.get('permissions', [])
    for perm_data in permissions_data:
        provider_id = perm_data.get('llm_provider')
        try:
            provider = LLMProvider.objects.get(pk=provider_id)
        except LLMProvider.DoesNotExist:
            continue

        perm, created = UserLLMPermission.objects.get_or_create(
            user=user, llm_provider=provider,
            defaults={'granted_by': request.user},
        )

        if 'quota_minutes' in perm_data:
            perm.quota_minutes = perm_data['quota_minutes']
        if 'is_active' in perm_data:
            perm.is_active = perm_data['is_active']
        if 'expires_at' in perm_data:
            perm.expires_at = perm_data['expires_at']
        if 'reset_usage' in perm_data and perm_data['reset_usage']:
            perm.used_seconds = 0
        perm.save()

    perms = UserLLMPermission.objects.filter(user=user).select_related('llm_provider')
    return Response(UserLLMPermissionSerializer(perms, many=True).data)


# ===========================================================================
#  Conversations
# ===========================================================================

class ConversationListView(generics.ListCreateAPIView):
    """List conversations for the current user, or create a new one."""
    permission_classes = [permissions.IsAuthenticated]

    def get_serializer_class(self):
        if self.request.method == 'POST':
            return ConversationCreateSerializer
        return ConversationListSerializer

    def get_queryset(self):
        return Conversation.objects.filter(
            user=self.request.user, is_active=True
        ).select_related('llm_provider').order_by('-updated_at')[:200]

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        provider_id = serializer.validated_data.get('llm_provider')
        provider = None
        if provider_id:
            try:
                provider = LLMProvider.objects.get(pk=provider_id)
            except LLMProvider.DoesNotExist:
                pass

        conversation = Conversation.objects.create(
            user=request.user,
            title=serializer.validated_data.get('title', 'New Chat'),
            llm_provider=provider,
            chat_mode=serializer.validated_data.get('chat_mode', 'general'),
        )
        return Response(
            ConversationListSerializer(conversation).data,
            status=status.HTTP_201_CREATED,
        )


class ConversationDetailView(generics.RetrieveUpdateDestroyAPIView):
    """Get, update, or soft-delete a conversation."""
    serializer_class = ConversationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        from django.db.models import Prefetch
        recent_msgs = Message.objects.order_by('-created_at')[:200]
        return Conversation.objects.filter(
            user=self.request.user
        ).select_related('llm_provider').prefetch_related(
            Prefetch('messages', queryset=recent_msgs, to_attr='_recent_messages')
        )

    def perform_destroy(self, instance):
        instance.is_active = False
        instance.save()


# ===========================================================================
#  Chat — Main Endpoint
# ===========================================================================

class ChatView(APIView):
    """
    Main chat endpoint. Accepts a message, resolves the provider from DB,
    checks per-model quota, calls the universal LLM engine, and tracks usage.
    """
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        serializer = ChatRequestSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=400)

        user = request.user
        message_text = serializer.validated_data['message']
        conversation_id = serializer.validated_data.get('conversation_id')
        chat_mode = serializer.validated_data.get('chat_mode', 'general')
        document_ids = serializer.validated_data.get('document_ids', [])
        presentation_theme = serializer.validated_data.get('presentation_theme', '')
        slide_count = serializer.validated_data.get('slide_count', 10)

        # --- Resolve LLM provider ---
        provider = self._resolve_provider(serializer.validated_data)
        if provider is None:
            return Response({'error': 'LLM provider not found or inactive'}, status=400)

        # --- Check session quota ---
        if user.session_quota_minutes and user.is_session_quota_exceeded():
            return Response({'error': 'Session quota exceeded'}, status=403)

        # --- Check per-model quota ---
        # Superusers/admins bypass permission checks
        permission = None
        if not user.is_admin() and not user.is_superuser:
            with transaction.atomic():
                permission = UserLLMPermission.objects.filter(
                    user=user, llm_provider=provider, is_active=True,
                ).select_for_update().first()
            
            if not permission or not permission.is_usable():
                reason = 'No access to this model'
                if permission and permission.is_quota_exceeded():
                    reason = 'Model quota exceeded'
                elif permission and permission.is_expired():
                    reason = 'Permission expired'
                return Response({'error': reason}, status=403)

        # --- Get or create conversation ---
        conversation = self._get_or_create_conversation(
            user, conversation_id, provider, chat_mode
        )

        # --- Save user message ---
        user_msg = Message.objects.create(
            conversation=conversation,
            role='user',
            content=message_text,
            llm_provider=provider,
            token_count=self._estimate_tokens(message_text),
        )

        # --- Build messages for LLM ---
        document_context = self._get_document_context(document_ids, user)
        system_prompt = get_system_prompt(provider, chat_mode, document_context)
        if chat_mode == 'presentation' and slide_count:
            system_prompt += f"\n\nIMPORTANT: Generate exactly {slide_count} slides total."
        if chat_mode == 'presentation' and presentation_theme:
            system_prompt += f"\n\nUse theme: \"{presentation_theme}\" in the JSON response."
        messages = self._build_messages(conversation, system_prompt, provider)

        # --- Call LLM via queue ---
        try:
            result = llm_request_queue.submit(call_llm, provider, messages)
        except Exception as e:
            logger.error(f"LLM call failed: {e}")
            return Response({'error': 'The AI model failed to respond. Please try again.'}, status=500)

        # --- Save assistant message ---
        ai_content = result.get('content', '')
        ai_msg = Message.objects.create(
            conversation=conversation,
            role='assistant',
            content=ai_content,
            llm_provider=provider,
            token_count=self._estimate_tokens(ai_content),
        )

        # --- Generate PPTX for presentation mode ---
        pptx_url = None
        style_suggestions = None
        pptx_theme = None
        if chat_mode == 'presentation' and ai_content:
            try:
                pptx_theme, style_suggestions = extract_presentation_metadata(ai_content)
                # User-chosen theme overrides the LLM-suggested theme
                effective_theme = presentation_theme or pptx_theme
                slides = parse_llm_slides(ai_content)
                if slides:
                    rel_path = generate_pptx(slides, title=message_text[:50], theme=effective_theme)
                    # Build absolute URL so frontend on any port can download
                    pptx_url = request.build_absolute_uri(f"{settings.MEDIA_URL}{rel_path}")
                    pptx_theme = effective_theme or pptx_theme
                    logger.info("Generated PPTX: %s (%d slides, theme=%s)", rel_path, len(slides), pptx_theme)
                else:
                    logger.warning("No slides parsed from LLM response for presentation mode")
            except Exception as e:
                logger.error("PPTX generation failed: %s", e)

        # Persist PPTX metadata on the message so it survives page reload
        if pptx_url:
            ai_msg.pptx_url = pptx_url
            ai_msg.pptx_theme = pptx_theme or ''
            ai_msg.style_suggestions = style_suggestions or []
            ai_msg.save(update_fields=['pptx_url', 'pptx_theme', 'style_suggestions'])

        # --- Record usage ---
        duration_seconds = (result.get('latency_ms', 0) or 0) / 1000.0
        if permission:
            permission.record_usage(max(1, int(duration_seconds)))

        # Log token usage
        self._log_usage(user, provider, result)

        # --- Auto-title ---
        if conversation.title in ('New Chat', '') and conversation.messages.count() <= 2:
            conversation.title = self._generate_title(message_text)
            conversation.save(update_fields=['title'])

        # --- Auto-summarize in background (avoid blocking the response) ---
        threading.Thread(
            target=self._maybe_summarize,
            args=(conversation, provider),
            daemon=True,
        ).start()

        # Build response
        response_data = {
            'response': ai_content,
            'conversation_id': conversation.id,
            'message_id': ai_msg.id,
            'token_count': result.get('usage', {}).get('total_tokens', 0),
            'summarized': False,
            'pptx_url': pptx_url,
            'style_suggestions': style_suggestions,
            'pptx_theme': pptx_theme,
        }

        # Include quota info
        if permission:
            permission.refresh_from_db()
            response_data['quota_remaining_seconds'] = permission.get_remaining_seconds()
        else:
            response_data['quota_remaining_seconds'] = None

        return Response(response_data)

    # -----------------------------------------------------------------------
    #  Helpers
    # -----------------------------------------------------------------------

    def _resolve_provider(self, data):
        """Resolve LLMProvider from request data (by ID or name)."""
        provider_id = data.get('llm_provider_id')
        provider_name = data.get('llm_provider')

        if provider_id:
            return LLMProvider.objects.filter(pk=provider_id, is_active=True).first()
        if provider_name:
            return LLMProvider.objects.filter(name=provider_name, is_active=True).first()

        # Fallback to default
        return LLMProvider.objects.filter(is_default=True, is_active=True).first()

    def _get_or_create_conversation(self, user, conversation_id, provider, chat_mode):
        if conversation_id:
            try:
                conv = Conversation.objects.get(pk=conversation_id, user=user)
                # Update provider if different
                if conv.llm_provider != provider:
                    conv.llm_provider = provider
                    conv.save(update_fields=['llm_provider'])
                return conv
            except Conversation.DoesNotExist:
                pass

        return Conversation.objects.create(
            user=user,
            title='New Chat',
            llm_provider=provider,
            chat_mode=chat_mode,
        )

    def _get_document_context(self, document_ids, user):
        """Gather extracted text from attached documents."""
        if not document_ids:
            return None

        docs = Document.objects.filter(
            id__in=document_ids,
            user=user,
            extraction_status='completed',
        )
        texts = [d.extracted_text for d in docs if d.extracted_text]
        if not texts:
            return None
        return '\n\n---\n\n'.join(texts)

    @staticmethod
    def _estimate_tokens(text):
        return int(len(text.split()) * 1.3)

    def _build_messages(self, conversation, system_prompt, current_provider=None):
        """Build the messages list for the LLM, including summary and recent messages.

        When the user switches models mid-conversation, a boundary note is
        injected so the new model does not adopt the identity of the previous
        model based on stale assistant messages in the history.
        """
        # --- Inject model identity into the system prompt ---
        identity = system_prompt
        if current_provider:
            model_label = current_provider.display_name or current_provider.model_name
            identity += (
                f"\n\nYou are {model_label}. "
                "Never claim to be a different AI model. "
                "If the user asks who or what model you are, "
                f"identify yourself as {model_label}."
            )

        msgs = [{'role': 'system', 'content': identity}]

        # Include summary if available
        try:
            summary = conversation.summary
            if summary and summary.is_active:
                msgs.append({
                    'role': 'system',
                    'content': f"Previous conversation summary: {summary.summary}",
                })
        except ConversationSummary.DoesNotExist:
            pass

        # --- Smart context window management ---
        # Fixed 6000 token budget for history — covers ~15-20 normal messages
        # comfortably without excessive cost. Output headroom (AI reply) is
        # handled separately by max_tokens on the provider.
        # Token estimation: words * 1.3 approximates GPT-4 tokenizer ratio.
        max_context_tokens = 6000

        # Fetch the last 50 messages from DB (newest first), then apply token budget below.
        # 50 is a safe upper bound — budget trimming will cut it further if needed.
        # Fetching more than 50 would increase DB query time without meaningful benefit,
        # since conversations that long are auto-summarized anyway.
        raw_recent = list(conversation.messages.select_related('llm_provider').order_by('-created_at')[:50])

        # Walk from newest to oldest, accumulating estimated tokens until budget is exhausted.
        # This ensures the most recent messages are always included and older ones are dropped
        # when the conversation grows too long — rather than cutting off at a fixed count.
        selected = []
        token_budget_used = 0
        for msg in raw_recent:
            estimated = int(len(msg.content.split()) * 1.3)
            if token_budget_used + estimated > max_context_tokens and selected:
                # Budget exceeded and we already have some messages — stop here.
                # Always include at least 1 message so empty context never happens.
                break
            selected.append(msg)
            token_budget_used += estimated

        recent_list = list(reversed(selected))

        logger.debug(
            "Context window: %d messages selected, ~%d estimated tokens (budget: %d)",
            len(recent_list), token_budget_used, max_context_tokens
        )

        # Detect model-switch boundary and insert a note
        if current_provider and recent_list:
            boundary_inserted = False
            for i, msg in enumerate(recent_list):
                if not boundary_inserted and msg.llm_provider_id and msg.llm_provider_id != current_provider.id:
                    # Still from old provider — will insert boundary before first new-provider msg
                    pass
                elif not boundary_inserted and msg.llm_provider_id == current_provider.id:
                    # Check if any earlier message was from a different provider
                    has_old = any(
                        m.llm_provider_id and m.llm_provider_id != current_provider.id
                        for m in recent_list[:i]
                    )
                    if has_old:
                        msgs.append({
                            'role': 'system',
                            'content': (
                                f"[The user switched to {current_provider.display_name or current_provider.model_name}. "
                                "The messages above were from a different AI model. "
                                "Respond as yourself from now on.]"
                            ),
                        })
                    boundary_inserted = True
                msgs.append({'role': msg.role, 'content': msg.content})
        else:
            for msg in recent_list:
                msgs.append({'role': msg.role, 'content': msg.content})

        return msgs

    def _estimate_cost(self, provider, prompt_tokens, completion_tokens):
        cost = (
            prompt_tokens * provider.input_cost_per_1m
            + completion_tokens * provider.output_cost_per_1m
        ) / 1_000_000
        return round(cost, 6)

    # ------------------------------------------------------------------
    @staticmethod
    def _generate_title(message_text: str) -> str:
        """
        Derive a clean, readable chat title from the first user message.
        - Strips leading filler phrases ("Can you", "Please", etc.)
        - Title-cases the result
        - Caps at 60 chars on a word boundary
        """
        import re

        text = message_text.strip()

        # Remove markdown code fences / leading symbols
        text = re.sub(r'^```[\w]*\n?', '', text).strip()

        # Strip common leading filler phrases (case-insensitive)
        fillers = (
            r"^(can you |could you |please |i want (you to )?|i need (you to )?|"
            r"help me (to )?|i('d| would) like (you to )?|"
            r"tell me (about |how to )?|explain (to me )?(how |what |why |the )?"
            r"|show me (how to )?|write (me )?(a |an )?|generate (a |an |me )?"
            r"|create (a |an |me )?|make (a |an |me )?|give me (a |an )?"
            r"|what is (a |an |the )?|what are (the )?|how (do i |to |does )?"
            r"|why (is |does |do )?)"
        )
        cleaned = re.sub(fillers, '', text, flags=re.IGNORECASE).strip()

        # Fall back to original if stripping removed everything
        if len(cleaned) < 4:
            cleaned = text

        # Use only the first sentence/line
        first_line = re.split(r'[\n\r]', cleaned)[0].strip()
        first_sentence = re.split(r'(?<=[.!?])\s', first_line)[0].strip()
        candidate = first_sentence if len(first_sentence) >= 6 else first_line

        # Trim to 60 chars on a word boundary
        if len(candidate) > 60:
            trimmed = candidate[:60].rsplit(' ', 1)[0]
            candidate = trimmed.rstrip('.,;:') + '…'

        # Title-case first letter, keep rest as-is
        if candidate:
            candidate = candidate[0].upper() + candidate[1:]

        return candidate or message_text[:60]

    def _log_usage(self, user, provider, result):
        """Log LLM usage synchronously to ensure data integrity."""
        usage = result.get('usage', {})
        prompt_tokens = usage.get('prompt_tokens', 0)
        completion_tokens = usage.get('completion_tokens', 0)
        total_tokens = usage.get('total_tokens', 0)
        cost = self._estimate_cost(provider, prompt_tokens, completion_tokens)

        try:
            LLMUsageLog.objects.create(
                user=user,
                llm_provider=provider,
                provider=provider.provider_type,
                model=result.get('model', provider.model_name),
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                total_tokens=total_tokens,
                cost_usd=cost,
                latency_ms=result.get('latency_ms'),
            )
            # Increment user cost tracker
            if cost > 0:
                from django.db.models import F
                from decimal import Decimal
                from accounts.models import User as UserModel
                UserModel.objects.filter(pk=user.pk).update(
                    cost_used_usd=F('cost_used_usd') + Decimal(str(cost))
                )
        except Exception as e:
            logger.error(f"Failed to log usage: {e}")

    def _maybe_summarize(self, conversation, provider):
        """Auto-summarize if conversation exceeds token threshold."""
        total_tokens = sum(
            m.token_count for m in conversation.messages.all()
        )
        threshold = 18000  # Summarize when conversation exceeds ~18000 tokens

        if total_tokens <= threshold:
            return False

        try:
            all_text = '\n'.join(
                f"{m.role}: {m.content}"
                for m in conversation.messages.order_by('created_at')
            )
            summary_prompt = [
                {'role': 'system', 'content': 'Summarize the following conversation concisely.'},
                {'role': 'user', 'content': all_text[:8000]},
            ]
            result = call_llm(provider, summary_prompt, max_tokens=500)
            summary_text = result.get('content', '')

            if summary_text:
                ConversationSummary.objects.update_or_create(
                    conversation=conversation,
                    defaults={
                        'summary': summary_text,
                        'original_token_count': total_tokens,
                        'is_active': True,
                    },
                )

                # Delete older messages, keep last 10
                keep_ids = list(
                    conversation.messages.order_by('-created_at')[:10]
                    .values_list('id', flat=True)
                )
                conversation.messages.exclude(id__in=keep_ids).delete()
                return True

        except Exception as e:
            logger.error(f"Auto-summarize failed: {e}")

        return False


# ===========================================================================
#  Chat — Streaming Endpoint (SSE)
# ===========================================================================

class ChatStreamView(ChatView):
    """
    Server-Sent Events streaming variant of ChatView.
    Returns tokens as they arrive from the LLM instead of buffering the full
    response. Post-processing (usage logging, auto-title, summarize) runs in a
    background thread so the HTTP response is not delayed.

    SSE event types:
      event: token  data: {"text": "<chunk>"}
      event: done   data: {"conversation_id": <id>, "token_count": <n>}
      event: error  data: {"error": "<message>"}
    """

    def post(self, request):
        serializer = ChatRequestSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=400)

        user = request.user
        message_text = serializer.validated_data['message']
        conversation_id = serializer.validated_data.get('conversation_id')
        chat_mode = serializer.validated_data.get('chat_mode', 'general')
        document_ids = serializer.validated_data.get('document_ids', [])

        # Presentation mode can't stream (whole JSON must be parsed at once)
        if chat_mode == 'presentation':
            return super().post(request)

        provider = self._resolve_provider(serializer.validated_data)
        if provider is None:
            return Response({'error': 'LLM provider not found or inactive'}, status=400)

        if user.session_quota_minutes and user.is_session_quota_exceeded():
            return Response({'error': 'Session quota exceeded'}, status=403)

        permission = None
        if not user.is_admin() and not user.is_superuser:
            with transaction.atomic():
                permission = UserLLMPermission.objects.filter(
                    user=user, llm_provider=provider, is_active=True,
                ).select_for_update().first()
            if not permission or not permission.is_usable():
                reason = 'No access to this model'
                if permission and permission.is_quota_exceeded():
                    reason = 'Model quota exceeded'
                elif permission and permission.is_expired():
                    reason = 'Permission expired'
                return Response({'error': reason}, status=403)

        conversation = self._get_or_create_conversation(user, conversation_id, provider, chat_mode)
        Message.objects.create(
            conversation=conversation,
            role='user',
            content=message_text,
            llm_provider=provider,
            token_count=self._estimate_tokens(message_text),
        )

        document_context = self._get_document_context(document_ids, user)
        system_prompt = get_system_prompt(provider, chat_mode, document_context)
        messages = self._build_messages(conversation, system_prompt, provider)

        # Capture locals for the generator closure
        _self = self
        _user = user
        _provider = provider
        _permission = permission
        _conversation = conversation
        _message_text = message_text

        def generate():
            content_parts = []
            final_result = None

            try:
                for item in stream_llm(_provider, messages):
                    if isinstance(item, str) and item:
                        content_parts.append(item)
                        yield f"event: token\ndata: {json.dumps({'text': item})}\n\n"
                    elif isinstance(item, dict):
                        final_result = item
            except Exception as exc:
                logger.error("Streaming LLM error: %s", exc)
                yield f"event: error\ndata: {json.dumps({'error': str(exc)})}\n\n"
                return

            ai_content = ''.join(content_parts)

            token_count = 0
            if final_result:
                token_count = final_result.get('usage', {}).get('total_tokens', 0)

            # Send the done event immediately — the frontend only needs conversation_id
            # and token_count, both of which are already available at this point.
            # We do NOT wait for the AI message DB write before sending done,
            # because that would add an unnecessary DB round-trip delay to every
            # streaming response from the user's perspective.
            yield f"event: done\ndata: {json.dumps({'conversation_id': _conversation.id, 'token_count': token_count})}\n\n"

            # Background thread: save AI message + run all post-processing.
            # This runs after the done event is already sent, so the user sees
            # the response complete instantly. None of this work needs to block
            # the HTTP response — it is all internal bookkeeping.
            def _post_process():
                try:
                    # Save the AI message to DB in background so it persists
                    # for future conversation history loads.
                    Message.objects.create(
                        conversation=_conversation,
                        role='assistant',
                        content=ai_content,
                        llm_provider=_provider,
                        token_count=_self._estimate_tokens(ai_content),
                    )
                    if final_result:
                        duration_seconds = (final_result.get('latency_ms', 0) or 0) / 1000.0
                        if _permission:
                            _permission.record_usage(max(1, int(duration_seconds)))
                        _self._log_usage(_user, _provider, final_result)
                    if _conversation.title in ('New Chat', '') and _conversation.messages.count() <= 2:
                        _conversation.title = _self._generate_title(_message_text)
                        _conversation.save(update_fields=['title'])
                    _self._maybe_summarize(_conversation, _provider)
                except Exception as e:
                    logger.error("Stream post-processing error: %s", e)

            threading.Thread(target=_post_process, daemon=True).start()

        resp = StreamingHttpResponse(generate(), content_type='text/event-stream')
        resp['X-Accel-Buffering'] = 'no'
        resp['Cache-Control'] = 'no-cache'
        return resp


# ===========================================================================
#  Retheme — Re-generate PPTX with a different theme
# ===========================================================================

class RethemeView(APIView):
    """Re-generate a PPTX presentation with a new theme, updating the message."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        message_id = request.data.get('message_id')
        new_theme = request.data.get('theme', '')
        if not message_id:
            return Response({'error': 'message_id required'}, status=400)
        try:
            msg = Message.objects.get(id=message_id, conversation__user=request.user)
        except Message.DoesNotExist:
            return Response({'error': 'Message not found'}, status=404)

        slides = parse_llm_slides(msg.content)
        if not slides:
            return Response({'error': 'No slide data found in this message'}, status=400)

        try:
            rel_path = generate_pptx(slides, title='Presentation', theme=new_theme)
            pptx_url = request.build_absolute_uri(f"{settings.MEDIA_URL}{rel_path}")
            msg.pptx_url = pptx_url
            msg.pptx_theme = new_theme or ''
            msg.save(update_fields=['pptx_url', 'pptx_theme'])
            return Response({'pptx_url': pptx_url, 'pptx_theme': new_theme or ''})
        except Exception as e:
            logger.error("Retheme failed: %s", e)
            return Response({'error': 'Failed to generate presentation'}, status=500)


# ===========================================================================
#  Document Upload
# ===========================================================================

@api_view(['POST'])
@permission_classes([permissions.IsAuthenticated])
def upload_document(request):
    """Upload a document for Q&A. Extracts text immediately."""
    file = request.FILES.get('file')
    if not file:
        return Response({'error': 'No file provided'}, status=400)

    from .document_processor import validate_upload, extract_text

    file_type, error = validate_upload(file)
    if error:
        return Response({'error': error}, status=400)

    conversation_id = request.data.get('conversation_id')
    conversation = None
    if conversation_id:
        try:
            conversation = Conversation.objects.get(pk=conversation_id, user=request.user)
        except Conversation.DoesNotExist:
            pass

    doc = Document.objects.create(
        user=request.user,
        conversation=conversation,
        file=file,
        original_filename=file.name,
        file_type=file_type,
        file_size=file.size,
        extraction_status='processing',
    )

    # Extract text
    try:
        text = extract_text(doc.file.path, file_type)
        doc.extracted_text = text
        doc.extraction_status = 'completed'
        doc.save()
    except Exception as e:
        logger.error(f"Text extraction failed for {file.name}: {e}")
        doc.extraction_status = 'failed'
        doc.extraction_error = str(e)
        doc.save()

    return Response(DocumentSerializer(doc).data, status=201)


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def list_documents(request):
    """List user's uploaded documents."""
    docs = Document.objects.filter(user=request.user)
    return Response(DocumentSerializer(docs, many=True).data)


# ===========================================================================
#  Logs & Stats
# ===========================================================================

@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def get_sign_in_logs(request):
    """Sign-in logs with pagination and filters (admin only)."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    from accounts.models import SignInLog

    logs = SignInLog.objects.all().order_by('-timestamp')

    # Filters
    status_filter = request.query_params.get('status')
    auth_method = request.query_params.get('auth_method')
    username = request.query_params.get('username')

    if status_filter:
        logs = logs.filter(status=status_filter)
    if auth_method:
        logs = logs.filter(authentication_method=auth_method)
    if username:
        logs = logs.filter(username__icontains=username)

    # Pagination
    try:
        limit = min(int(request.query_params.get('limit', 50)), 200)
    except (ValueError, TypeError):
        limit = 50
    try:
        offset = int(request.query_params.get('offset', 0))
    except (ValueError, TypeError):
        offset = 0
    total = logs.count()

    results = []
    for log in logs[offset:offset + limit]:
        results.append({
            'id': log.id,
            'user_display': log.user.username if log.user else log.username,
            'username': log.username,
            'status': log.status,
            'status_display': log.get_status_display() if hasattr(log, 'get_status_display') else log.status,
            'ip_address': log.ip_address,
            'location': log.location or '',
            'user_agent': log.user_agent or '',
            'authentication_method': log.authentication_method,
            'auth_method_display': log.authentication_method,
            'timestamp': log.timestamp.isoformat(),
            'failure_reason': log.failure_reason or '',
        })

    return Response({'count': total, 'results': results})


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def get_audit_logs(request):
    """Audit logs with pagination and filters (admin only)."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    from accounts.models import AuditLog

    logs = AuditLog.objects.all().order_by('-timestamp')

    action_filter = request.query_params.get('action')
    performed_by = request.query_params.get('performed_by')

    if action_filter:
        logs = logs.filter(action__icontains=action_filter)
    if performed_by:
        logs = logs.filter(performed_by__username__icontains=performed_by)

    try:
        limit = min(int(request.query_params.get('limit', 50)), 200)
    except (ValueError, TypeError):
        limit = 50
    try:
        offset = int(request.query_params.get('offset', 0))
    except (ValueError, TypeError):
        offset = 0
    total = logs.count()

    results = []
    for log in logs[offset:offset + limit]:
        results.append({
            'id': log.id,
            'performed_by_display': log.performed_by.username if log.performed_by else 'System',
            'action': log.action,
            'action_display': log.get_action_display() if hasattr(log, 'get_action_display') else log.action,
            'action_target': log.action_target,
            'action_target_type': log.action_target_type,
            'action_target_type_display': log.action_target_type,
            'description': log.description,
            'timestamp': log.timestamp.isoformat(),
        })

    return Response({'count': total, 'results': results})


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def get_log_stats(request):
    """Combined log statistics (admin only)."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    from accounts.models import SignInLog, AuditLog

    total = SignInLog.objects.count()
    successful = SignInLog.objects.filter(status='success').count()
    failed = SignInLog.objects.filter(status='failed').count()

    auth_methods = {}
    for method_row in SignInLog.objects.values('authentication_method').annotate(cnt=Count('id')):
        auth_methods[method_row['authentication_method']] = method_row['cnt']

    recent_sign_ins = []
    for log in SignInLog.objects.order_by('-timestamp')[:10]:
        recent_sign_ins.append({
            'id': log.id,
            'username': log.username,
            'status': log.status,
            'status_display': log.status,
            'timestamp': log.timestamp.isoformat(),
        })

    recent_audits = []
    for log in AuditLog.objects.order_by('-timestamp')[:10]:
        recent_audits.append({
            'id': log.id,
            'performed_by_display': log.performed_by.username if log.performed_by else 'System',
            'action_display': log.action,
            'action_target': log.action_target,
            'action_target_type_display': log.action_target_type,
            'timestamp': log.timestamp.isoformat(),
        })

    return Response({
        'sign_in_stats': {
            'total': total,
            'successful': successful,
            'failed': failed,
            'auth_methods': auth_methods,
        },
        'recent_sign_ins': recent_sign_ins,
        'recent_audits': recent_audits,
    })


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def get_llm_usage_logs(request):
    """Detailed LLM usage logs (admin only)."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    logs = LLMUsageLog.objects.select_related('user').order_by('-created_at')

    provider_filter = request.query_params.get('provider')
    username_filter = request.query_params.get('username')
    model_filter = request.query_params.get('model')

    if provider_filter:
        logs = logs.filter(provider=provider_filter)
    if username_filter:
        logs = logs.filter(user__username__icontains=username_filter)
    if model_filter:
        logs = logs.filter(model__icontains=model_filter)

    limit = min(int(request.query_params.get('limit', 25)), 200)
    offset = int(request.query_params.get('offset', 0))
    total = logs.count()

    results = []
    for log in logs[offset:offset + limit]:
        results.append({
            'id': log.id,
            'user': log.user.username if log.user else None,
            'provider': log.provider,
            'model': log.model,
            'prompt_tokens': log.prompt_tokens,
            'completion_tokens': log.completion_tokens,
            'total_tokens': log.total_tokens,
            'cost_usd': str(log.cost_usd),
            'latency_ms': log.latency_ms,
            'created_at': log.created_at.isoformat(),
        })

    return Response({'count': total, 'results': results})


# ===========================================================================
#  Dashboard stats (backward compat)
# ===========================================================================

@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def dashboard_stats(request):
    """Simple stats for the dashboard."""
    user = request.user
    total_conversations = Conversation.objects.filter(user=user, is_active=True).count()
    total_messages = Message.objects.filter(conversation__user=user).count()
    providers_used = (
        Conversation.objects.filter(user=user, is_active=True)
        .values('llm_provider__name')
        .distinct()
        .count()
    )

    return Response({
        'total_conversations': total_conversations,
        'total_messages': total_messages,
        'providers_used': providers_used,
    })


# ===========================================================================
#  My Permissions (user-facing)
# ===========================================================================

@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def my_permissions(request):
    """Return the current user's LLM permissions and quota info."""
    # Superusers get automatic access to all active models
    if request.user.is_superuser:
        active_providers = LLMProvider.objects.filter(is_active=True)
        # Create virtual unlimited permissions for superusers
        virtual_perms = []
        for provider in active_providers:
            virtual_perms.append({
                'llm_provider': {
                    'id': provider.id,
                    'name': provider.name,
                    'display_name': provider.display_name,
                    'description': provider.description,
                    'icon_name': provider.icon_name,
                    'provider_type': provider.provider_type,
                    'model_name': provider.model_name,
                    'is_active': provider.is_active,
                    'is_default': provider.is_default,
                    'supports_code': provider.supports_code,
                    'supports_document_upload': provider.supports_document_upload,
                    'supports_streaming': provider.supports_streaming,
                },
                'quota_minutes': None,  # Unlimited
                'used_seconds': 0,
                'is_active': True,
            })
        return Response(virtual_perms)
    
    # Regular users get their assigned permissions
    perms = UserLLMPermission.objects.filter(
        user=request.user, is_active=True
    ).select_related('llm_provider')
    return Response(UserLLMPermissionSerializer(perms, many=True).data)


# ===========================================================================
#  Document Converter
# ===========================================================================

@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def converter_check_access(request):
    """Check if user has access to document converter."""
    has_access = request.user.is_superuser or getattr(request.user, 'has_document_converter', False)
    return Response({'has_access': has_access})


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def converter_formats(request):
    """Return supported input/output formats and quality presets."""
    return Response({
        'input_formats': INPUT_FORMATS,
        'output_formats': OUTPUT_FORMATS,
        'quality_presets': QUALITY_PRESETS,
    })


@api_view(['POST'])
@permission_classes([permissions.IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def converter_get_outputs(request):
    """Get available output formats for a given input file."""
    file = request.FILES.get('file')
    if not file:
        input_format = request.data.get('input_format', '')
    else:
        input_format = file.name.rsplit('.', 1)[-1].lower() if '.' in file.name else ''
    
    if not input_format:
        return Response({'error': 'No file or input_format provided'}, status=400)
    
    category = get_file_category(input_format)
    available_outputs = get_available_outputs(input_format)
    
    return Response({
        'input_format': input_format,
        'category': category,
        'available_outputs': available_outputs,
    })


@api_view(['POST'])
@permission_classes([permissions.IsAuthenticated])
@parser_classes([MultiPartParser, FormParser])
def converter_convert(request):
    """Convert a document to the specified format."""
    user = request.user
    
    # Check access
    if not user.is_superuser and not getattr(user, 'has_document_converter', False):
        return Response({'error': 'Access denied. Document converter not enabled for your account.'}, status=403)
    
    # Validate request
    file = request.FILES.get('file')
    target_format = request.data.get('target_format', '').lower().lstrip('.')
    quality = request.data.get('quality', 'high')
    
    if not file:
        return Response({'error': 'No file provided'}, status=400)
    if not target_format:
        return Response({'error': 'No target_format provided'}, status=400)
    if quality not in QUALITY_PRESETS:
        quality = 'high'
    
    # Extract input format
    original_filename = file.name
    input_format = original_filename.rsplit('.', 1)[-1].lower() if '.' in original_filename else ''
    
    if input_format not in INPUT_FORMATS:
        return Response({'error': f'Unsupported input format: {input_format}'}, status=400)
    
    # Validate target format is available for this input
    available = get_available_outputs(input_format)
    if target_format not in available:
        return Response({
            'error': f'Cannot convert {input_format} to {target_format}',
            'available_formats': list(available.keys()),
        }, status=400)
    
    # Create conversion job
    job = ConversionJob.objects.create(
        user=user,
        original_filename=original_filename,
        original_format=input_format,
        target_format=target_format,
        quality=quality,
        input_file=file,
        file_size=file.size,
        status='processing',
    )
    
    try:
        # Perform conversion
        import os
        import shutil
        from django.core.files.base import ContentFile
        from django.utils import timezone
        
        input_path = job.input_file.path
        success, output_path, message = convert_document(input_path, target_format, quality)
        
        if success and output_path:
            # Read output file and save to model
            with open(output_path, 'rb') as f:
                output_content = f.read()
            
            output_filename = f"{os.path.splitext(original_filename)[0]}.{target_format}"
            job.output_file.save(output_filename, ContentFile(output_content))
            job.output_file_size = len(output_content)
            job.status = 'completed'
            job.completed_at = timezone.now()
            job.save()
            
            # Cleanup temp file
            cleanup_temp_file(output_path)
            
            return Response({
                'success': True,
                'job': ConversionJobSerializer(job, context={'request': request}).data,
            })
        else:
            job.status = 'failed'
            job.error_message = message
            job.save()
            return Response({'error': message}, status=500)
            
    except Exception as e:
        logger.exception("Document conversion failed")
        job.status = 'failed'
        job.error_message = str(e)
        job.save()
        return Response({'error': str(e)}, status=500)


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def converter_history(request):
    """Get user's conversion history."""
    user = request.user
    
    # Check access
    if not user.is_superuser and not getattr(user, 'has_document_converter', False):
        return Response({'error': 'Access denied'}, status=403)
    
    jobs = ConversionJob.objects.filter(user=user).order_by('-created_at')[:50]
    return Response({
        'conversions': ConversionJobSerializer(jobs, many=True, context={'request': request}).data
    })


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def converter_download(request, job_id):
    """Stream the converted file directly — works regardless of DEBUG/nginx config."""
    import mimetypes
    from django.http import FileResponse, Http404

    user = request.user
    try:
        job = ConversionJob.objects.get(id=job_id, user=user)
    except ConversionJob.DoesNotExist:
        raise Http404

    if job.status != 'completed' or not job.output_file:
        raise Http404

    file_path = job.output_file.path
    if not os.path.exists(file_path):
        raise Http404

    mime_type, _ = mimetypes.guess_type(file_path)
    response = FileResponse(
        open(file_path, 'rb'),
        content_type=mime_type or 'application/octet-stream',
        as_attachment=True,
        filename=os.path.basename(file_path),
    )
    return response


@api_view(['DELETE'])
@permission_classes([permissions.IsAuthenticated])
def converter_delete(request, job_id):
    """Delete a conversion job and its files."""
    user = request.user
    
    try:
        job = ConversionJob.objects.get(id=job_id, user=user)
    except ConversionJob.DoesNotExist:
        return Response({'error': 'Conversion not found'}, status=404)
    
    # Delete files
    if job.input_file:
        job.input_file.delete(save=False)
    if job.output_file:
        job.output_file.delete(save=False)
    
    job.delete()
    return Response({'success': True})


# ===========================================================================
#  Presentation Creator — Multi-Model AI Studio
# ===========================================================================

@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def presentation_check_access(request):
    """Check if user has access to the Presentation Creator."""
    has_access = request.user.is_superuser or getattr(request.user, 'has_presentation_creator', False)

    try:
        from .services.gamma_service import is_gamma_available
        from .services.pptx_generator import get_available_themes

        # Check which AI engines are available
        gpt_available = bool(
            LLMProvider.objects.filter(
                provider_type__in=['openai', 'azure_openai', 'azure_ai_foundry'],
                is_active=True,
            ).exclude(encrypted_api_key='', api_key_env_var='').exists()
        )
        claude_available = bool(
            LLMProvider.objects.filter(
                provider_type='anthropic',
                is_active=True,
            ).exclude(encrypted_api_key='', api_key_env_var='').exists()
        )

        return Response({
            'has_access': has_access,
            'engines': {
                'gpt': gpt_available,
                'claude': claude_available,
                'gamma': is_gamma_available(),
            },
            'themes': get_available_themes() if has_access else [],
            'pro_available': gpt_available and claude_available,
        })
    except Exception as e:
        logger.exception("presentation_check_access failed")
        return Response({
            'has_access': has_access,
            'engines': {'gpt': False, 'claude': False, 'gamma': False},
            'themes': [],
            'pro_available': False,
        })


@api_view(['POST'])
@permission_classes([permissions.IsAuthenticated])
def presentation_generate_outline(request):
    """
    Stage 0 of Gini Pro: Generate a structured markdown outline via Claude/GPT.
    The outline is returned to the frontend for user review & editing before
    being sent to Gamma as a rich creative seed.
    """
    user = request.user

    if not user.is_superuser and not getattr(user, 'has_presentation_creator', False):
        return Response({'error': 'Access denied.'}, status=403)

    serializer = PresentationOutlineSerializer(data=request.data)
    if not serializer.is_valid():
        return Response(serializer.errors, status=400)

    prompt = serializer.validated_data['prompt']
    slide_count = serializer.validated_data.get('slide_count', 10)
    theme = serializer.validated_data.get('theme', '')
    document_ids = serializer.validated_data.get('document_ids', [])

    # Gather document context
    document_context = None
    if document_ids:
        docs = Document.objects.filter(
            id__in=document_ids,
            user=user,
            extraction_status='completed',
        )
        texts = [d.extracted_text for d in docs if d.extracted_text]
        if texts:
            document_context = '\n\n---\n\n'.join(texts)

    try:
        from .services.presentation_orchestrator import generate_outline_for_gamma
        result = generate_outline_for_gamma(
            prompt,
            slide_count=slide_count,
            theme=theme,
            document_context=document_context,
        )
        return Response({
            'outline': result['outline'],
            'suggestions': result['suggestions'],
            'model_used': result['model_used'],
        })
    except Exception as e:
        logger.exception("Outline generation failed")
        return Response({'error': str(e)}, status=500)


@api_view(['POST'])
@permission_classes([permissions.IsAuthenticated])
def presentation_create(request):
    """Create a new AI-powered presentation."""
    user = request.user

    # Check access
    if not user.is_superuser and not getattr(user, 'has_presentation_creator', False):
        return Response({'error': 'Access denied. Presentation Creator not enabled for your account.'}, status=403)

    serializer = PresentationCreateSerializer(data=request.data)
    if not serializer.is_valid():
        return Response(serializer.errors, status=400)

    prompt = serializer.validated_data['prompt']
    slide_count = serializer.validated_data.get('slide_count', 10)
    theme = serializer.validated_data.get('theme', '')
    quality_tier = serializer.validated_data.get('quality_tier', 'pro')
    document_ids = serializer.validated_data.get('document_ids', [])

    # Validate quality tier access — superusers bypass, others must have explicit tier permission
    if not user.is_superuser:
        allowed_tiers = getattr(user, 'presentation_quality_tiers', []) or []
        if quality_tier not in allowed_tiers:
            return Response(
                {'error': f'Access denied. You do not have access to the "{quality_tier}" tier.'},
                status=403
            )

    # Gather document context
    document_context = None
    if document_ids:
        docs = Document.objects.filter(
            id__in=document_ids,
            user=user,
            extraction_status='completed',
        )
        texts = [d.extracted_text for d in docs if d.extracted_text]
        if texts:
            document_context = '\n\n---\n\n'.join(texts)

    # Create the job record
    job = PresentationJob.objects.create(
        user=user,
        prompt=prompt,
        document_context=document_context or '',
        slide_count=slide_count,
        theme=theme,
        quality_tier=quality_tier,
        status='generating',
        progress_stage='initializing',
        progress_detail='Setting up AI pipeline...',
    )

    # Generate title from prompt
    title = prompt[:60].rsplit(' ', 1)[0] if len(prompt) > 60 else prompt
    job.title = title
    job.save(update_fields=['title'])

    # Dispatch: try Celery first (production), fall back to daemon thread (local dev).
    # Celery requires Redis running; the thread fallback works with just Django.
    import threading
    from .tasks import generate_presentation_task

    dispatched = False
    try:
        generate_presentation_task.delay(job.pk)
        dispatched = True
    except Exception:
        logger.warning(
            "Celery unavailable for job %d — falling back to background thread", job.pk
        )

    if not dispatched:
        try:
            t = threading.Thread(
                target=generate_presentation_task.apply,
                kwargs={'args': [job.pk]},
                daemon=True,
                name=f"pres-job-{job.pk}",
            )
            t.start()
            dispatched = True
        except Exception as e:
            logger.exception("Thread fallback also failed for job %d", job.pk)
            job.status = 'failed'
            job.error_message = f"Failed to start generation: {str(e)[:200]}"
            job.save(update_fields=['status', 'error_message'])
            return Response(
                {'error': 'Failed to start presentation generation. Please try again.'},
                status=500,
            )

    return Response({
        'job': PresentationJobSerializer(job, context={'request': request}).data,
    }, status=201)


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def presentation_status(request, job_id):
    """Get the status/progress of a presentation job."""
    user = request.user
    try:
        job = PresentationJob.objects.get(pk=job_id, user=user)
    except PresentationJob.DoesNotExist:
        return Response({'error': 'Presentation not found'}, status=404)

    return Response({
        'job': PresentationJobSerializer(job, context={'request': request}).data,
    })


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def presentation_history(request):
    """Get user's presentation creation history."""
    user = request.user
    if not user.is_superuser and not getattr(user, 'has_presentation_creator', False):
        return Response({'error': 'Access denied'}, status=403)

    jobs = PresentationJob.objects.filter(user=user).order_by('-created_at')[:50]
    return Response({
        'presentations': PresentationJobSerializer(jobs, many=True, context={'request': request}).data,
    })


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def presentation_download(request, job_id):
    """Stream a completed PPTX file directly (Pro) or return Gamma export URL (Gini Pro)."""
    import os
    import re
    from django.http import FileResponse

    user = request.user
    try:
        job = PresentationJob.objects.get(pk=job_id, user=user, status='completed')
    except PresentationJob.DoesNotExist:
        return Response({'error': 'Presentation not found or not ready'}, status=404)

    # Pro tier — stream the binary file directly so it works with any DEBUG/nginx setup
    if job.pptx_file:
        try:
            file_path = job.pptx_file.path
        except NotImplementedError:
            # Remote storage (S3 etc.) — fall back to URL redirect
            return Response({'download_url': request.build_absolute_uri(job.pptx_file.url),
                             'title': job.title})

        if not os.path.exists(file_path):
            logger.error("PPTX file missing on disk for job %d: %s", job_id, file_path)
            return Response({'error': 'File not found on server. It may have been deleted.'}, status=404)

        safe_title = re.sub(r'[^\w\s-]', '', job.title or 'presentation')[:60].strip() or 'presentation'
        filename = f"{safe_title}.pptx"

        try:
            return FileResponse(
                open(file_path, 'rb'),
                content_type='application/vnd.openxmlformats-officedocument.presentationml.presentation',
                as_attachment=True,
                filename=filename,
            )
        except Exception as e:
            logger.error("FileResponse failed for job %d: %s", job_id, e)
            return Response({'error': 'Failed to serve file'}, status=500)

    # Gini Pro tier — return the Gamma export/download URL
    if job.export_url:
        return Response({'download_url': job.export_url, 'title': job.title})

    return Response({'error': 'No file available for download'}, status=404)


@api_view(['DELETE'])
@permission_classes([permissions.IsAuthenticated])
def presentation_delete(request, job_id):
    """Delete a presentation job and its files."""
    user = request.user
    try:
        job = PresentationJob.objects.get(pk=job_id, user=user)
    except PresentationJob.DoesNotExist:
        return Response({'error': 'Presentation not found'}, status=404)

    if job.pptx_file:
        job.pptx_file.delete(save=False)
    job.delete()
    return Response({'success': True})


@api_view(['POST'])
@permission_classes([permissions.IsAuthenticated])
def presentation_retheme(request, job_id):
    """Re-apply a different theme to an existing presentation."""
    user = request.user
    try:
        job = PresentationJob.objects.get(pk=job_id, user=user, status='completed')
    except PresentationJob.DoesNotExist:
        return Response({'error': 'Presentation not found or not ready'}, status=404)

    new_theme = request.data.get('theme', '')
    if not new_theme:
        return Response({'error': 'Theme is required'}, status=400)

    try:
        slides = parse_llm_slides(job.raw_content)
        if not slides:
            return Response({'error': 'Cannot re-theme: no slide data available'}, status=400)

        from django.core.files.base import ContentFile
        import os

        pptx_path = generate_pptx(slides, title=job.title[:50], theme=new_theme)
        full_path = os.path.join(settings.MEDIA_ROOT, pptx_path)

        if os.path.exists(full_path):
            # Delete old file
            if job.pptx_file:
                job.pptx_file.delete(save=False)
            with open(full_path, 'rb') as f:
                job.pptx_file.save(
                    os.path.basename(pptx_path),
                    ContentFile(f.read()),
                    save=False,
                )
            job.pptx_theme = new_theme
            job.save(update_fields=['pptx_file', 'pptx_theme'])

        return Response({
            'job': PresentationJobSerializer(job, context={'request': request}).data,
        })
    except Exception as e:
        logger.error("Retheme failed for job %d: %s", job_id, e)
        return Response({'error': f'Re-theme failed: {str(e)}'}, status=500)


# ===========================================================================
#  Gamma API Key Management (admin only)
# ===========================================================================

@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def gamma_api_status(request):
    """Get Gamma API configuration status."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    from .services.gamma_service import is_gamma_available, get_gamma_status
    from .encryption import mask_api_key

    # Check if key is in AppConfig (DB)
    cfg = AppConfig.objects.filter(key='GAMMA_API_KEY').first()
    has_db_key = False
    key_preview = ''

    if cfg and cfg.value.strip():
        has_db_key = True
        # Try to decrypt for preview
        if cfg.is_sensitive and len(cfg.value) > 50:
            try:
                from .encryption import decrypt_api_key
                decrypted = decrypt_api_key(cfg.value)
                if decrypted:
                    key_preview = mask_api_key(decrypted)
            except Exception:
                key_preview = '••••••••'
        else:
            key_preview = mask_api_key(cfg.value)

    # Check if key is in .env
    env_key = getattr(settings, 'GAMMA_API_KEY', '') or ''
    has_env_key = bool(env_key.strip())
    if not key_preview and has_env_key:
        key_preview = mask_api_key(env_key)

    status_info = get_gamma_status()

    return Response({
        'configured': is_gamma_available(),
        'source': 'db' if has_db_key else ('env' if has_env_key else 'none'),
        'key_preview': key_preview,
        'status': status_info,
    })


@api_view(['POST'])
@permission_classes([permissions.IsAuthenticated])
def gamma_api_set(request):
    """Set or update the Gamma API key (stored encrypted in AppConfig)."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    from .encryption import is_encryption_available, encrypt_api_key, mask_api_key

    api_key = request.data.get('api_key', '').strip()
    if not api_key:
        return Response({'error': 'api_key is required'}, status=400)

    # Store in AppConfig
    encrypted_value = api_key
    is_sensitive = False
    if is_encryption_available():
        try:
            encrypted_value = encrypt_api_key(api_key)
            is_sensitive = True
        except Exception as e:
            logger.warning("Failed to encrypt Gamma key, storing plain: %s", e)

    cfg, created = AppConfig.objects.update_or_create(
        key='GAMMA_API_KEY',
        defaults={
            'value': encrypted_value,
            'value_type': 'string',
            'category': 'general',
            'description': 'Gamma API key for AI presentation visuals',
            'is_sensitive': is_sensitive,
        }
    )

    log_audit_event(
        action='permission_granted',
        performed_by=request.user,
        action_target='GAMMA_API_KEY',
        action_target_type='api_key',
        description='Set Gamma API key for Presentation Creator',
        request=request,
    )

    return Response({
        'message': 'Gamma API key saved successfully',
        'key_preview': mask_api_key(api_key),
        'source': 'db',
    })


@api_view(['DELETE'])
@permission_classes([permissions.IsAuthenticated])
def gamma_api_delete(request):
    """Remove the Gamma API key from DB."""
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    deleted = AppConfig.objects.filter(key='GAMMA_API_KEY').delete()[0]

    if deleted:
        log_audit_event(
            action='permission_revoked',
            performed_by=request.user,
            action_target='GAMMA_API_KEY',
            action_target_type='api_key',
            description='Removed Gamma API key',
            request=request,
        )

    return Response({
        'message': 'Gamma API key removed' if deleted else 'No key to remove',
        'deleted': deleted > 0,
    })


# ─────────────────────────────────────────────────────────────────────────────
#  Cloud Automation Notifications
#  Cloud-automation backend POSTs here when an operator raises an approval.
#  Admin users on Gini see them via the notification bell.
# ─────────────────────────────────────────────────────────────────────────────

from .models import CloudNotification
from django.utils import timezone as tz


@api_view(['POST'])
@permission_classes([permissions.AllowAny])
def cloud_notification_receive(request):
    """
    Endpoint called by Cloud-automation backend when an approval request is created.
    Secured by a shared secret token in the X-Cloud-Token header.
    """
    from django.conf import settings as dj_settings
    expected = getattr(dj_settings, 'CLOUD_AUTOMATION_NOTIFY_TOKEN', None)
    if expected:
        token = request.headers.get('X-Cloud-Token', '')
        if token != expected:
            return Response({'error': 'Unauthorized'}, status=401)

    data = request.data
    notif = CloudNotification.objects.create(
        source       = data.get('source', 'cloud-automation'),
        title        = data.get('title', 'New Approval Request'),
        message      = data.get('message', ''),
        severity     = data.get('severity', 'info'),
        request_id   = data.get('request_id'),
        resource_type= data.get('resource_type', ''),
        resource_name= data.get('resource_name', ''),
        requested_by = data.get('requested_by', ''),
        action       = data.get('action', ''),
        extra_data   = data.get('extra_data', {}),
    )

    # FIX (notification polling): publish to Redis so SSE subscribers get it instantly.
    # All connected admin clients (cloud_notifications_sse) will receive this event
    # without polling — zero wasted requests during idle periods.
    try:
        import redis as redis_lib
        _redis_url = getattr(settings, 'REDIS_URL', '')
        if not _redis_url:
            raise ValueError("REDIS_URL not configured — skipping pub/sub publish")
        r = redis_lib.from_url(_redis_url)
        event_payload = json.dumps({
            'id':            notif.id,
            'source':        notif.source,
            'title':         notif.title,
            'message':       notif.message,
            'severity':      notif.severity,
            'request_id':    notif.request_id,
            'resource_type': notif.resource_type,
            'resource_name': notif.resource_name,
            'requested_by':  notif.requested_by,
            'action':        notif.action,
            'is_read':       False,
            'created_at':    notif.created_at.isoformat(),
        })
        r.publish('cloud_notifications', event_payload)
        r.close()
    except Exception as pub_err:
        # Non-fatal: SSE clients will miss this push but can still poll manually
        logger.warning("Failed to publish notification to Redis: %s", pub_err)

    return Response({'id': notif.id, 'status': 'created'}, status=201)


@api_view(['GET'])
@permission_classes([permissions.IsAuthenticated])
def cloud_notification_list(request):
    """
    List cloud notifications for admin users.
    Supports ?unread_only=true query param.
    """
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    unread_only = request.query_params.get('unread_only', 'false').lower() == 'true'
    qs = CloudNotification.objects.all()
    if unread_only:
        qs = qs.filter(is_read=False)

    data = [
        {
            'id':            n.id,
            'source':        n.source,
            'title':         n.title,
            'message':       n.message,
            'severity':      n.severity,
            'request_id':    n.request_id,
            'resource_type': n.resource_type,
            'resource_name': n.resource_name,
            'requested_by':  n.requested_by,
            'action':        n.action,
            'is_read':       n.is_read,
            'created_at':    n.created_at.isoformat(),
        }
        for n in qs[:50]
    ]
    unread_count = CloudNotification.objects.filter(is_read=False).count()
    return Response({'notifications': data, 'unread_count': unread_count})


@api_view(['PATCH'])
@permission_classes([permissions.IsAuthenticated])
def cloud_notification_read(request, notif_id):
    """
    Mark a specific notification as read. Pass notif_id=0 to mark ALL as read.
    """
    if not request.user.is_admin():
        return Response({'error': 'Access denied'}, status=403)

    if notif_id == 0:
        CloudNotification.objects.filter(is_read=False).update(
            is_read=True, read_at=tz.now()
        )
        return Response({'status': 'all marked read'})

    try:
        n = CloudNotification.objects.get(id=notif_id)
        n.is_read = True
        n.read_at = tz.now()
        n.save(update_fields=['is_read', 'read_at'])
        return Response({'status': 'read', 'id': notif_id})
    except CloudNotification.DoesNotExist:
        return Response({'error': 'Not found'}, status=404)


# ─────────────────────────────────────────────────────────────────────────────
#  Cloud Notifications — Server-Sent Events (SSE) stream
#
#  FIX (Notification polling):
#  Old approach: Frontend setInterval(loadNotifications, 30_000)
#    - 100 admin users → 200 HTTP requests/minute to this endpoint, all the time.
#    - Each request opens a DB connection, runs a query, returns ~50 rows.
#    - Most of the time the result is identical to the previous poll (no new notifs).
#
#  New approach: SSE (Server-Sent Events)
#    - Frontend opens ONE persistent connection to this endpoint (EventSource).
#    - Backend pushes a JSON event ONLY when a new notification arrives.
#    - Zero DB queries during idle periods.
#    - Redis pub/sub carries the event from cloud_notification_receive → here.
#
#  Requirements:
#    - Redis must be running (see docker-compose.yml).
#    - Backend must run under ASGI (uvicorn) — SSE is a streaming response
#      and WSGI/waitress holds a thread per open connection (bad at scale).
#      Under uvicorn async, open SSE connections don't consume threads.
# ─────────────────────────────────────────────────────────────────────────────

def cloud_notifications_sse(request):
    """
    SSE endpoint: push cloud notifications to admin clients in real time.
    Frontend connects once; backend pushes events as they arrive via Redis pub/sub.
    Connection stays open until the client disconnects.

    Auth note: EventSource (browser SSE API) does not support custom headers,
    so we accept the JWT via ?token= query parameter and validate it manually.
    """
    from rest_framework_simplejwt.tokens import AccessToken
    from rest_framework_simplejwt.exceptions import TokenError
    from accounts.models import User
    from django.http import HttpResponseForbidden

    # Validate JWT from query param (EventSource can't send Authorization header)
    token_str = request.GET.get('token', '')
    if not token_str:
        return HttpResponseForbidden('Missing token')
    try:
        token = AccessToken(token_str)
        user = User.objects.get(pk=token['user_id'])
    except (TokenError, User.DoesNotExist, KeyError):
        return HttpResponseForbidden('Invalid or expired token')

    if not user.is_active or not user.is_admin():
        return HttpResponseForbidden('Admin access required')

    def event_stream():
        import time
        import redis as redis_lib

        redis_url = getattr(settings, 'REDIS_URL', '')

        # Build and send the initial snapshot (always, regardless of Redis)
        def _snapshot_event():
            initial_qs = CloudNotification.objects.order_by('-created_at')[:50]
            initial_data = [
                {
                    'id': n.id,
                    'source': n.source,
                    'title': n.title,
                    'message': n.message,
                    'severity': n.severity,
                    'request_id': n.request_id,
                    'resource_type': n.resource_type,
                    'resource_name': n.resource_name,
                    'requested_by': n.requested_by,
                    'action': n.action,
                    'is_read': n.is_read,
                    'created_at': n.created_at.isoformat(),
                }
                for n in initial_qs
            ]
            unread_count = CloudNotification.objects.filter(is_read=False).count()
            return (
                f"event: init\n"
                f"data: {json.dumps({'notifications': initial_data, 'unread_count': unread_count})}\n\n"
            )

        yield _snapshot_event()

        # Redis available: stream new notifications in real time via pub/sub
        if redis_url:
            r = redis_lib.from_url(redis_url)
            pubsub = r.pubsub()
            pubsub.subscribe('cloud_notifications')
            try:
                for message in pubsub.listen():
                    if message['type'] == 'message':
                        yield f"event: notification\ndata: {message['data'].decode('utf-8')}\n\n"
            finally:
                pubsub.unsubscribe('cloud_notifications')
                pubsub.close()
                r.close()
        else:
            # Redis not available (local dev): poll the DB every 10s and push
            # any new notifications as they appear. Less efficient than pub/sub
            # but requires no extra infrastructure during development.
            last_id = (
                CloudNotification.objects.order_by('-id').values_list('id', flat=True).first() or 0
            )
            while True:
                time.sleep(10)
                new_qs = CloudNotification.objects.filter(id__gt=last_id).order_by('id')
                for n in new_qs:
                    payload = json.dumps({
                        'id': n.id,
                        'source': n.source,
                        'title': n.title,
                        'message': n.message,
                        'severity': n.severity,
                        'request_id': n.request_id,
                        'resource_type': n.resource_type,
                        'resource_name': n.resource_name,
                        'requested_by': n.requested_by,
                        'action': n.action,
                        'is_read': n.is_read,
                        'created_at': n.created_at.isoformat(),
                        'unread_count': CloudNotification.objects.filter(is_read=False).count(),
                    })
                    yield f"event: notification\ndata: {payload}\n\n"
                    last_id = n.id
                # Send a heartbeat comment to keep the connection alive
                yield ": heartbeat\n\n"

    response = StreamingHttpResponse(event_stream(), content_type='text/event-stream')
    response['Cache-Control'] = 'no-cache'
    response['X-Accel-Buffering'] = 'no'   # Disable nginx buffering for SSE
    return response
