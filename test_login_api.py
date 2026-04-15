#!/usr/bin/env python
"""Test the login API to verify roles are being returned"""
import requests
import json

BASE_URL = "http://localhost:8000/api"

# Test credentials (use admin user)
credentials = {
    "username": "aman.saifi@AIONOS.AI",
    "password": "admin123"  # or actual password
}

print("Testing login API...")
print(f"URL: {BASE_URL}/accounts/login/")
print(f"Credentials: {json.dumps({'username': credentials['username'], 'password': '****'}, indent=2)}\n")

try:
    response = requests.post(
        f"{BASE_URL}/accounts/login/",
        json=credentials,
        timeout=10
    )
    
    print(f"Status Code: {response.status_code}")
    print(f"Response:")
    data = response.json()
    print(json.dumps(data, indent=2))
    
    if response.status_code == 200:
        user = data.get('user', {})
        print(f"\n✓ Login successful!")
        print(f"  Username: {user.get('username')}")
        print(f"  Email: {user.get('email')}")
        print(f"  Role: {user.get('role')}")
        print(f"  Roles: {user.get('roles')}")
        print(f"  Is Admin: {user.get('is_admin')}")
        
        if user.get('roles'):
            if 'cloud_admin' in user.get('roles', []):
                print(f"\n🎯 Cloud Admin Role Detected!")
            else:
                print(f"\n⚠️  User is not a cloud_admin")
        else:
            print(f"\n❌ No 'roles' field in response!")
    else:
        print(f"\n✗ Login failed with status {response.status_code}")
        
except Exception as e:
    print(f"Error: {e}")
