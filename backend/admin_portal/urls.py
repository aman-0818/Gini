from django.urls import path
from . import views

urlpatterns = [
    # Dashboard
    path('dashboard/stats/', views.admin_dashboard_stats, name='admin-dashboard-stats'),

    # Admin — User management
    path('users/', views.admin_user_list, name='admin-users'),
    path('users/search/', views.admin_user_search, name='admin-user-search'),
    path('users/sync/', views.admin_user_sync, name='admin-user-sync'),
    path('users/<int:user_id>/', views.admin_user_toggle, name='admin-user-toggle'),
    path('users/<int:user_id>/permissions/', views.manage_user_permissions, name='user-permissions'),

    # LLM Providers (admin)
    path('llm-providers/', views.get_llm_providers, name='llm-providers'),
    path('llm-providers/create/', views.create_llm_provider, name='create-llm-provider'),
    path('llm-providers/<int:provider_id>/', views.update_llm_provider, name='update-llm-provider'),

    # API Key Management (encrypted storage — admin only)
    path('api-keys/', views.api_key_status, name='api-key-status'),
    path('api-keys/<int:provider_id>/set/', views.api_key_set, name='api-key-set'),
    path('api-keys/<int:provider_id>/delete/', views.api_key_delete, name='api-key-delete'),
    path('api-keys/<int:provider_id>/verify/', views.api_key_verify, name='api-key-verify'),
    path('api-keys/migrate/', views.api_key_migrate_from_env, name='api-key-migrate'),

    # Conversations
    path('conversations/', views.ConversationListView.as_view(), name='conversations'),
    path('conversations/<int:pk>/', views.ConversationDetailView.as_view(), name='conversation-detail'),

    # Chat
    path('chat/', views.ChatView.as_view(), name='chat'),
    path('chat/stream/', views.ChatStreamView.as_view(), name='chat-stream'),
    path('chat/retheme/', views.RethemeView.as_view(), name='chat-retheme'),

    # Documents
    path('documents/upload/', views.upload_document, name='upload-document'),
    path('documents/', views.list_documents, name='list-documents'),

    # User — own stats & permissions
    path('stats/', views.dashboard_stats, name='user-stats'),
    path('permissions/me/', views.my_permissions, name='my-permissions'),
    path('usage/me/', views.my_usage_stats, name='my-usage'),

    # Admin — usage & logs
    path('usage/admin/', views.admin_usage_stats, name='admin-usage'),
    path('usage/analytics/', views.admin_usage_analytics, name='admin-usage-analytics'),
    path('logs/sign-in/', views.get_sign_in_logs, name='sign-in-logs'),
    path('logs/audit/', views.get_audit_logs, name='audit-logs'),
    path('logs/stats/', views.get_log_stats, name='log-stats'),
    path('logs/llm/', views.get_llm_usage_logs, name='llm-usage-logs'),

    # Document Converter
    path('converter/access/', views.converter_check_access, name='converter-access'),
    path('converter/formats/', views.converter_formats, name='converter-formats'),
    path('converter/outputs/', views.converter_get_outputs, name='converter-outputs'),
    path('converter/convert/', views.converter_convert, name='converter-convert'),
    path('converter/history/', views.converter_history, name='converter-history'),
    path('converter/<int:job_id>/download/', views.converter_download, name='converter-download'),
    path('converter/<int:job_id>/', views.converter_delete, name='converter-delete'),

    # Presentation Creator
    path('presentations/access/', views.presentation_check_access, name='presentation-access'),
    path('presentations/outline/', views.presentation_generate_outline, name='presentation-outline'),
    path('presentations/create/', views.presentation_create, name='presentation-create'),
    path('presentations/history/', views.presentation_history, name='presentation-history'),
    path('presentations/<int:job_id>/status/', views.presentation_status, name='presentation-status'),
    path('presentations/<int:job_id>/download/', views.presentation_download, name='presentation-download'),
    path('presentations/<int:job_id>/retheme/', views.presentation_retheme, name='presentation-retheme'),
    path('presentations/<int:job_id>/', views.presentation_delete, name='presentation-delete'),

    # Gamma API Key Management
    path('gamma/status/', views.gamma_api_status, name='gamma-status'),
    path('gamma/set/', views.gamma_api_set, name='gamma-set'),
    path('gamma/delete/', views.gamma_api_delete, name='gamma-delete'),

    # Cloud-automation notifications (admin bell)
    path('cloud-notifications/receive/', views.cloud_notification_receive, name='cloud-notif-receive'),
    path('cloud-notifications/', views.cloud_notification_list, name='cloud-notif-list'),
    path('cloud-notifications/<int:notif_id>/read/', views.cloud_notification_read, name='cloud-notif-read'),
    # FIX (notification polling): SSE stream replaces 30s setInterval on the frontend.
    # Frontend uses EventSource('/api/admin/cloud-notifications/stream/') — one persistent
    # connection instead of 200 requests/minute from 100 admin users.
    path('cloud-notifications/stream/', views.cloud_notifications_sse, name='cloud-notif-stream'),
]
