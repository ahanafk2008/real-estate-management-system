with open('components/account/security-forms.tsx', 'r', encoding='utf-8') as f:
    content = f.read()

old = 'Click "Verify recovery email" in that email to complete the process. The link expires after 30 minutes and can only be used once.'
new = 'Click \u0026quot;Verify recovery email\u0026quot; in that email to complete the process. The link expires after 30 minutes and can only be used once.'

if old in content:
    content = content.replace(old, new)
    with open('components/account/security-forms.tsx', 'w', encoding='utf-8') as f:
        f.write(content)
    print('SUCCESS: Fixed quote escaping')
else:
    print('FAILED: Old string not found')