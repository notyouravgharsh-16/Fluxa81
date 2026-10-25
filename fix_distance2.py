with open('components/customer/customer-dashboard-client.tsx', 'r') as f:
    c = f.read()

c = c.replace(
'''          if (a.distance == null) return 1;
          if (b.distance == null) return -1;
          return a.distance - b.distance;''',
'''          if (a.distance == null) return 1;
          if (b.distance == null) return -1;
          return (a.distance as number) - (b.distance as number);'''
)
with open('components/customer/customer-dashboard-client.tsx', 'w') as f:
    f.write(c)
