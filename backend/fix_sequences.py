"""Fix PostgreSQL sequences after data migration from SQLite."""
import os, django
os.environ['DJANGO_SETTINGS_MODULE'] = 'multimodel.settings'
os.chdir(os.path.dirname(os.path.abspath(__file__)))
django.setup()

from django.db import connection

cursor = connection.cursor()

# Check all tables with sequences
tables = [
    'accounts_user',
    'accounts_signinlog',
    'accounts_auditlog',
    'accounts_sessionlog',
    'admin_portal_llmprovider',
    'admin_portal_userllmpermission',
    'admin_portal_conversation',
    'admin_portal_message',
    'admin_portal_conversationsummary',
    'admin_portal_document',
    'admin_portal_llmusagelog',
    'admin_portal_appconfig',
]

for table in tables:
    seq_name = f"{table}_id_seq"
    try:
        cursor.execute(f"SELECT MAX(id) FROM {table}")
        max_id = cursor.fetchone()[0]
        cursor.execute(f"SELECT last_value FROM {seq_name}")
        seq_val = cursor.fetchone()[0]
        status = "OK" if (max_id is None or seq_val >= max_id) else "DESYNC!"
        print(f"{table:50s} max_id={str(max_id):>6s}  seq={seq_val:>6d}  {status}")
        
        if max_id is not None and seq_val < max_id:
            new_val = max_id + 1
            cursor.execute(f"SELECT setval('{seq_name}', {new_val})")
            print(f"  -> Fixed: sequence set to {new_val}")
    except Exception as e:
        print(f"{table:50s} ERROR: {e}")
        connection.connection.rollback()

print("\nDone!")
