with open('components/account/security-forms.tsx', 'r', encoding='utf-8') as f:
    lines = f.readlines()

line = lines[559]
print(repr(line))
print('Contains double quote:', '"' in line)
print('Contains ":', '"' in line)