"""
Cloud Automation SSO Token generation and JWKS serving.
Handles JWT token creation, key management, and public key distribution.
"""
import jwt
import uuid
import time
import json
import logging
from typing import List, Tuple, Dict, Any
from django.conf import settings

logger = logging.getLogger(__name__)


def get_signing_keys() -> Tuple[str, str, str]:
    """
    Retrieve signing keys from Django settings.
    
    Returns:
        Tuple of (private_key_pem, public_key_pem, key_id)
    
    Raises:
        RuntimeError: If keys not configured
    """
    private_key = settings.GINI_SIGNING_PRIVATE_KEY
    public_key = settings.GINI_SIGNING_PUBLIC_KEY
    kid = settings.GINI_SIGNING_KID
    
    if not private_key or not public_key:
        raise RuntimeError(
            "GINI_SIGNING_PRIVATE_KEY and GINI_SIGNING_PUBLIC_KEY must be configured in .env. "
            "Run key generation script to create RSA keys."
        )
    
    return private_key, public_key, kid


def map_user_to_cloud_roles(user) -> List[str]:
    """
    Map Gini user to cloud-automation roles.

    Priority:
    1. Explicit cloud_role set by admin in admin portal (cloud_admin / cloud_operator / cloud_viewer)
    2. Default mapping: Gini admin → cloud_admin, regular user → cloud_viewer

    Args:
        user: Django User object

    Returns:
        List of role strings
    """
    explicit = getattr(user, 'cloud_role', 'none')
    if explicit and explicit != 'none':
        return [explicit]

    if user.role == 'admin':
        return ['cloud_admin']

    return ['cloud_viewer']


def generate_cloud_sso_token(user) -> Tuple[str, int]:
    """
    Generate JWT token for cloud-automation SSO.
    
    Token contains:
    - User identification (sub, email, username)
    - Roles for RBAC
    - Expiration in 2 minutes (default)
    - Signature verified by cloud-automation using JWKS
    
    Args:
        user: Django User object (must be authenticated)
    
    Returns:
        Tuple of (token_string, expiry_timestamp)
    
    Raises:
        RuntimeError: If keys not configured or token generation fails
    """
    try:
        private_key, _, kid = get_signing_keys()
    except RuntimeError as e:
        logger.error(f"Cloud SSO key error: {e}")
        raise
    
    now = int(time.time())
    exp = now + settings.CLOUD_SSO_TOKEN_TTL
    
    # Build JWT payload
    payload = {
        'iss': settings.GINI_BASE_URL,                    # Issuer (Gini)
        'sub': str(user.id),                              # Subject (user ID)
        'email': user.email or '',
        'preferred_username': user.username,
        'roles': map_user_to_cloud_roles(user),           # Roles for RBAC
        'aud': settings.CLOUD_AUTOMATION_AUDIENCE,        # Audience (cloud-automation)
        'iat': now,                                       # Issued at
        'exp': exp,                                       # Expires at
        'jti': str(uuid.uuid4()),                         # Unique token ID
    }
    
    try:
        # Sign token with private key using RS256 algorithm
        token = jwt.encode(
            payload, 
            private_key, 
            algorithm='RS256', 
            headers={'kid': kid}
        )
        logger.info(f"Generated cloud SSO token for user {user.username}")
        return token, exp
    except Exception as e:
        logger.error(f"Token generation error: {e}")
        raise


def get_jwks_dict() -> Dict[str, Any]:
    """
    Generate JWKS (JSON Web Key Set) for public key distribution.
    
    Cloud-automation service will fetch this endpoint to get public keys
    for verifying tokens without needing to know the private key.
    
    Returns:
        JWKS dict in standard format: {"keys": [{...}, ...]}
    
    Raises:
        RuntimeError: If keys not configured or JWK conversion fails
    """
    try:
        _, public_key_pem, kid = get_signing_keys()
    except RuntimeError as e:
        logger.error(f"Cloud SSO key error: {e}")
        raise
    
    try:
        from jwcrypto import jwk
        
        # Convert PEM public key to JWK format
        key_obj = jwk.JWK.from_pem(public_key_pem.encode())
        key_dict = json.loads(key_obj.export_public())
        
        # Add metadata
        key_dict['kid'] = kid
        key_dict['use'] = 'sig'         # Use: signature verification
        key_dict['alg'] = 'RS256'       # Algorithm: RS256
        
        # Wrap in JWKS format
        jwks = {
            'keys': [key_dict]
        }
        
        logger.info("Generated JWKS for cloud SSO verification")
        return jwks
    except Exception as e:
        logger.error(f"JWKS generation error: {e}")
        raise