from rest_framework import serializers
from .models import User, SignInLog, AuditLog
from django.conf import settings
from django.contrib.auth import authenticate


class UserSerializer(serializers.ModelSerializer):
    """Serializer for User model"""
    session_used_seconds = serializers.SerializerMethodField()
    session_remaining_seconds = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = (
            'id',
            'username',
            'email',
            'first_name',
            'last_name',
            'role',
            'cloud_role',
            'ad_id',
            'is_active',
            'date_joined',
            'session_quota_minutes',
            'session_used_seconds',
            'session_remaining_seconds',
            'session_started_at',
        )
        read_only_fields = ('id', 'date_joined')

    def get_session_used_seconds(self, obj):
        return obj.get_session_used_seconds()

    def get_session_remaining_seconds(self, obj):
        return obj.get_session_remaining_seconds()


class UserListSerializer(serializers.ModelSerializer):
    """Serializer for listing users"""
    session_used_seconds = serializers.SerializerMethodField()
    session_remaining_seconds = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = (
            'id',
            'username',
            'email',
            'first_name',
            'last_name',
            'role',
            'cloud_role',
            'ad_id',
            'is_active',
            'date_joined',
            'session_quota_minutes',
            'session_used_seconds',
            'session_remaining_seconds',
            'session_started_at',
            'has_document_converter',
            'has_presentation_creator',
            'presentation_quality_tiers',
        )

    def get_session_used_seconds(self, obj):
        return obj.get_session_used_seconds()

    def get_session_remaining_seconds(self, obj):
        return obj.get_session_remaining_seconds()


class LoginSerializer(serializers.Serializer):
    """Serializer for user login"""
    username = serializers.CharField(required=True)
    password = serializers.CharField(required=True, write_only=True)

    def validate(self, attrs):
        username = attrs.get('username')
        password = attrs.get('password')

        if username and password:
            user = (
                User.objects.filter(username=username).first()
                or User.objects.filter(email__iexact=username).first()
                or User.objects.filter(ad_id__iexact=username).first()
            )
            if not user:
                raise serializers.ValidationError('User not provisioned in the platform')
            if not user.is_active:
                raise serializers.ValidationError('User account is disabled')

            # Check if Azure AD is enabled
            azure_enabled = getattr(settings, 'AZURE_AD_ENABLED', False)
            allow_local_auth = bool(getattr(settings, 'ALLOW_LOCAL_AUTH', False))
            
            if azure_enabled:
                # Azure AD is enabled: allow admins and users with ALLOW_LOCAL_AUTH
                allow_local_admin = bool(getattr(settings, 'AZURE_AD_ALLOW_LOCAL_ADMIN', False))
                is_admin = user.is_admin()
                
                # Allow login if:
                # 1. User is admin and AZURE_AD_ALLOW_LOCAL_ADMIN is True, OR
                # 2. ALLOW_LOCAL_AUTH is True (for all users)
                if not ((is_admin and allow_local_admin) or allow_local_auth):
                    raise serializers.ValidationError('Password login is disabled. Use Azure AD.')
            else:
                # Azure AD is disabled: check ALLOW_LOCAL_AUTH
                if not allow_local_auth:
                    raise serializers.ValidationError('Local password login is disabled')

            # Authenticate with username and password
            if not user.has_usable_password():
                # User was provisioned via Azure AD and has no local password
                raise serializers.ValidationError(
                    'This account uses Azure AD. Signing you in via SSO…'
                )
            local_user = authenticate(username=user.username, password=password)
            if not local_user:
                # If this is an Azure AD user, guide them to SSO instead of
                # showing a generic "Invalid credentials" message.
                if user.ad_id:
                    raise serializers.ValidationError(
                        'This account uses Azure AD. Signing you in via SSO…'
                    )
                raise serializers.ValidationError('Invalid credentials')
            attrs['user'] = user
        else:
            raise serializers.ValidationError('Must include username and password')

        return attrs


class ChangePasswordSerializer(serializers.Serializer):
    """Serializer for changing password"""
    old_password = serializers.CharField(required=True, write_only=True)
    new_password = serializers.CharField(required=True, write_only=True)
    new_password_confirm = serializers.CharField(required=True, write_only=True)

    def validate(self, attrs):
        if attrs['new_password'] != attrs['new_password_confirm']:
            raise serializers.ValidationError({"new_password": "Password fields didn't match."})
        return attrs

class SignInLogSerializer(serializers.ModelSerializer):
    """Serializer for SignInLog model"""
    user_display = serializers.SerializerMethodField()
    status_display = serializers.SerializerMethodField()
    auth_method_display = serializers.SerializerMethodField()

    class Meta:
        model = SignInLog
        fields = (
            'id',
            'user',
            'user_display',
            'username',
            'status',
            'status_display',
            'ip_address',
            'authentication_method',
            'auth_method_display',
            'timestamp',
            'failure_reason',
        )
        read_only_fields = ('id', 'timestamp')

    def get_user_display(self, obj):
        if obj.user:
            return f"{obj.user.first_name} {obj.user.last_name}".strip() or obj.user.username
        return "Unknown"

    def get_status_display(self, obj):
        return obj.get_status_display()

    def get_auth_method_display(self, obj):
        return obj.get_authentication_method_display()


class AuditLogSerializer(serializers.ModelSerializer):
    """Serializer for AuditLog model"""
    performed_by_display = serializers.SerializerMethodField()
    action_display = serializers.SerializerMethodField()
    action_target_type_display = serializers.SerializerMethodField()

    class Meta:
        model = AuditLog
        fields = (
            'id',
            'performed_by',
            'performed_by_display',
            'action',
            'action_display',
            'action_target',
            'action_target_type',
            'action_target_type_display',
            'description',
            'old_value',
            'new_value',
            'ip_address',
            'timestamp',
        )
        read_only_fields = ('id', 'timestamp')

    def get_performed_by_display(self, obj):
        if obj.performed_by:
            return f"{obj.performed_by.first_name} {obj.performed_by.last_name}".strip() or obj.performed_by.username
        return "System"

    def get_action_display(self, obj):
        return obj.get_action_display()

    def get_action_target_type_display(self, obj):
        return obj.get_action_target_type_display()