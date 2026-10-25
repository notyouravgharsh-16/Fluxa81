with open('app/customer/page.tsx', 'r') as f:
    c = f.read()

c = c.replace(
'''      latitude: org.OrganizationSettings.latitude ? Number(org.OrganizationSettings.latitude) : null,
      longitude: org.OrganizationSettings.longitude ? Number(org.OrganizationSettings.longitude) : null,
    } : null''',
'''      latitude: org.OrganizationSettings.latitude ? Number(org.OrganizationSettings.latitude) : null,
      longitude: org.OrganizationSettings.longitude ? Number(org.OrganizationSettings.longitude) : null,
      locationVerifiedAt: org.OrganizationSettings.locationVerifiedAt ? org.OrganizationSettings.locationVerifiedAt.toISOString() : null,
    } : null'''
)
with open('app/customer/page.tsx', 'w') as f:
    f.write(c)
