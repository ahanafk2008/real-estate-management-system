with open('lib/server/auth.ts', 'r', encoding='utf-8') as f:
    content = f.read()

old = '''.from("profiles")
    .select("id, full_name, role, phone, is_active, created_at, updated_at")
    .eq("id", data.user.id)
    .maybeSingle();'''

new = '''.from("profiles")
    .select("id, full_name, role, phone, is_active, created_at, updated_at, recovery_email, recovery_email_verified_at")
    .eq("id", data.user.id)
    .maybeSingle();'''

if old in content:
    content = content.replace(old, new)
    with open('lib/server/auth.ts', 'w', encoding='utf-8') as f:
        f.write(content)
    print('SUCCESS: Updated select query')
else:
    print('FAILED: Old string not found')