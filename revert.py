with open('app/customer/page.tsx', 'r') as f:
    lines = f.readlines()

for i, line in enumerate(lines):
    if "OrganizationSettings: org.OrganizationSettings ?" in line and i < 40:
        lines[i] = line.replace("OrganizationSettings: org.OrganizationSettings ? {", "OrganizationSettings: {")

with open('app/customer/page.tsx', 'w') as f:
    f.writelines(lines)
