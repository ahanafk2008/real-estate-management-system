with open('lib/server/auth.ts', 'r', encoding='utf-8') as f:
    content = f.read()

import re
for m in re.finditer(r'from\("profiles"\)', content):
    idx = m.start()
    print(f'Found at {idx}:')
    print(content[idx:idx+200])
    print('---')