import re

with open('prisma/schema.prisma', 'r') as f:
    content = f.read()

# Lowercase the first character of any relation field
def lower_first(match):
    field_name = match.group(1)
    new_field = field_name[0].lower() + field_name[1:]
    # Keep the rest of the line identical
    return f"  {new_field}{match.group(2)}{match.group(3)} @relation"

content = re.sub(r'^  ([A-Z][a-zA-Z0-9_]*)( +)([A-zA-Z0-9_]+(\[\]|\?)?) *@relation', lower_first, content, flags=re.MULTILINE)

# Also fix the inverse relations (arrays and optional without @relation if they are Prisma-generated)
# Wait, Prisma generates inverse relations. They don't always have @relation.
# Like `AiPrintRecommendation     AiPrintRecommendation[]`
def lower_first_no_relation(match):
    field_name = match.group(1)
    new_field = field_name[0].lower() + field_name[1:]
    return f"  {new_field}{match.group(2)}{match.group(3)}"

content = re.sub(r'^  ([A-Z][a-zA-Z0-9_]*)( +)([A-zA-Z0-9_]+\[\])', lower_first_no_relation, content, flags=re.MULTILINE)

# Custom fixes based on errors:
content = content.replace('aiModel           AiModel[]', 'models           AiModel[]')
content = content.replace('aiModel  AiModel[]', 'models  AiModel[]')
content = content.replace('aiModel AiModel[]', 'models AiModel[]')

with open('prisma/schema.prisma', 'w') as f:
    f.write(content)

