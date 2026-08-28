with open('lib/server/auth.ts', 'r', encoding='utf-8') as f:
    content = f.read()

old = """export type Profile = Pick<
  Database["public"]["Tables"]["profiles"]["Row"],
  "id" | "full_name" | "role" | "phone" | "is_active" | "created_at" | "updated_at"
>;"""

new = """export type Profile = Pick<
  Database["public"]["Tables"]["profiles"]["Row"],
  "id" | "full_name" | "role" | "phone" | "is_active" | "created_at" | "updated_at" | "recovery_email" | "recovery_email_verified_at"
>;"""

if old in content:
    content = content.replace(old, new)
    with open('lib/server/auth.ts', 'w', encoding='utf-8') as f:
        f.write(content)
    print('SUCCESS: Updated Profile type')
else:
    print('FAILED: Old string not found')