with open('app/developer/features/page.tsx', 'r') as f:
    c = f.read()

c = c.replace(
'''<Td>{m._count.organizationModules}</Td>''',
'''<Td>{(m as any)._count?.OrganizationFeatureModule ?? 0}</Td>'''
)
with open('app/developer/features/page.tsx', 'w') as f:
    f.write(c)
