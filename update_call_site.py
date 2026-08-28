with open('components/account/account-settings-workspace.tsx', 'r', encoding='utf-8') as f:
    content = f.read()

old = '{section === "security" && <SecuritySection email={user.email} />}'

new = '{section === "security" && <SecuritySection email={user.email} recoveryEmail={profile.recovery_email} recoveryEmailVerifiedAt={profile.recovery_email_verified_at} />}'

if old in content:
    content = content.replace(old, new)
    with open('components/account/account-settings-workspace.tsx', 'w', encoding='utf-8') as f:
        f.write(content)
    print('SUCCESS: Updated SecuritySection call site')
else:
    print('FAILED: Old string not found')