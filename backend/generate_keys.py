#!/usr/bin/env python
"""Generate RSA keys for Cloud SSO JWT signing"""
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.backends import default_backend
import json

# Generate RSA 2048-bit key pair
private_key = rsa.generate_private_key(
    public_exponent=65537,
    key_size=2048,
    backend=default_backend()
)

# Export private key (PEM)
private_pem = private_key.private_bytes(
    encoding=serialization.Encoding.PEM,
    format=serialization.PrivateFormat.PKCS8,
    encryption_algorithm=serialization.NoEncryption()
).decode()

# Export public key (PEM)
public_pem = private_key.public_key().public_bytes(
    encoding=serialization.Encoding.PEM,
    format=serialization.PublicFormat.SubjectPublicKeyInfo
).decode()

print("\n============ COPY TO .env FILE ============\n")
print('GINI_SIGNING_PRIVATE_KEY=' + json.dumps(private_pem))
print('\nGINI_SIGNING_PUBLIC_KEY=' + json.dumps(public_pem))
print('\nGINI_SIGNING_KID=gini-key-1')
print('GINI_BASE_URL=http://localhost:3000')
print('CLOUD_AUTOMATION_AUDIENCE=cloud-automation')
print('CLOUD_SSO_TOKEN_TTL=120')
