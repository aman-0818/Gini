#!/usr/bin/env python
import django
import os

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'multimodel.settings')
django.setup()

from django.conf import settings
from jwcrypto import jwk
import json

print("\n=== Cloud SSO Configuration Check ===\n")

# Check if keys exist
priv_key = settings.GINI_SIGNING_PRIVATE_KEY
pub_key = settings.GINI_SIGNING_PUBLIC_KEY

print(f"✓ Private Key loaded: {len(priv_key) > 0} (length: {len(priv_key)})")
print(f"✓ Public Key loaded: {len(pub_key) > 0} (length: {len(pub_key)})")
print(f"✓ TTL: {settings.CLOUD_SSO_TOKEN_TTL} seconds")
print(f"✓ KID: {settings.GINI_SIGNING_KID}")
print(f"✓ Audience: {settings.CLOUD_AUTOMATION_AUDIENCE}")

# Try to parse public key
print("\n=== Testing Key Parsing ===\n")
try:
    key_obj = jwk.JWK.from_pem(pub_key.encode())
    print("✓ Public Key parsed successfully!")
    key_dict = json.loads(key_obj.export_public())
    print(f"✓ JWK format: {key_dict.get('kty')} ({key_dict.get('use')})")
except Exception as e:
    print(f"✗ Public Key parsing failed: {e}")

# Try to generate token
print("\n=== Testing Token Generation ===\n")
try:
    from accounts.cloud_sso import generate_cloud_sso_token
    from django.contrib.auth.models import User
    
    # Try with the first admin user
    admin_user = User.objects.filter(is_staff=True, is_superuser=True).first()
    if admin_user:
        token, exp = generate_cloud_sso_token(admin_user)
        print(f"✓ Token generated successfully for {admin_user.username}")
        print(f"  Token length: {len(token)}")
        print(f"  Expires at: {exp}")
    else:
        print("✗ No admin user found to test with")
except Exception as e:
    print(f"✗ Token generation failed: {e}")
