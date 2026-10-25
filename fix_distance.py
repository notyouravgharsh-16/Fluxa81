with open('components/customer/customer-dashboard-client.tsx', 'r') as f:
    c = f.read()

c = c.replace(
'''        list.sort((a, b) => {
          if (a.distance === null) return 1;
          if (b.distance === null) return -1;
          return a.distance - b.distance;
        });''',
'''        list.sort((a, b) => {
          if (a.distance == null) return 1;
          if (b.distance == null) return -1;
          return a.distance - b.distance;
        });'''
)
with open('components/customer/customer-dashboard-client.tsx', 'w') as f:
    f.write(c)
