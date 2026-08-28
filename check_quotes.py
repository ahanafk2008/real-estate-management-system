with open('components/account/security-forms.tsx', 'r', encoding='utf-8') as f:
    lines = f.readlines()

line = lines[559]
print(repr(line))

# Find all double quotes
for i, ch in enumerate(line):
    if ch == '"':
        print(f'  Double quote at column {i+1}')