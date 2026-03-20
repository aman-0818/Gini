"""
Quick script to add a test LLM provider for the admin user
"""
import os
import sys
import django

# Setup Django
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'multimodel.settings')
django.setup()

from admin_portal.models import LLMProvider

# Check if any providers exist
existing = LLMProvider.objects.count()
if existing > 0:
    print(f"✓ {existing} LLM provider(s) already configured")
    for p in LLMProvider.objects.all():
        print(f"  - {p.display_name} ({p.name})")
else:
    # Create a test Ollama model (doesn't need API key)
    provider = LLMProvider.objects.create(
        name='llama3-test',
        display_name='Llama 3 (Test)',
        description='Test model for initial setup',
        icon_name='sparkles',
        provider_type='ollama',
        model_name='llama3:1b',
        api_endpoint='http://localhost:11434',
        api_key_env_var='',
        max_tokens=4096,
        temperature=0.2,
        system_prompt='You are a helpful AI assistant.',
        supports_code=True,
        supports_document_upload=False,
        supports_streaming=False,
        is_active=True,
        is_default=True,
        sort_order=0,
    )
    print(f"✓ Created test LLM provider: {provider.display_name}")
    print("  This is an Ollama model and requires Ollama running locally.")
    print("  You can now add Azure models via the Admin Panel.")
