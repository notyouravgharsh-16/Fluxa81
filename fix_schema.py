import re

with open('prisma/schema.prisma', 'r') as f:
    content = f.read()

# Fix MembershipInvitation relations
content = content.replace(
    'User_MembershipInvitation_acceptedByUserIdToUser User?',
    'acceptedByUser User?'
)
content = content.replace(
    'User_MembershipInvitation_invitedByUserIdToUser  User?',
    'invitedByUser User?'
)

# Fix AiProvider models
content = content.replace('AiModel           AiModel[]', 'models AiModel[]')

# Replace PascalCase relations with camelCase in certain models
replacements = [
    ('Organization   Organization?', 'organization   Organization?'),
    ('Organization             Organization               @relation', 'organization             Organization               @relation'),
    ('Organization       Organization @relation', 'organization       Organization @relation'),
    ('Organization      Organization?      @relation', 'organization      Organization?      @relation'),
    ('Organization   Organization @relation', 'organization   Organization @relation'),
    ('Organization      Organization @relation', 'organization      Organization @relation'),
    ('AiRequest      AiRequest?', 'aiRequest      AiRequest?'),
    ('User           User?', 'user           User?'),
    ('PrintJobFile             PrintJobFile?', 'printJobFile             PrintJobFile?'),
    ('PrintJob                 PrintJob?', 'printJob                 PrintJob?'),
    ('DocumentAnalysis         DocumentAnalysis?', 'documentAnalysis         DocumentAnalysis?'),
    ('AiProvider         AiProvider?', 'provider         AiProvider?'),
    ('AiProvider         AiProvider ', 'provider         AiProvider '),
    ('AiProvider     AiProvider?', 'provider     AiProvider?'),
    ('AiProvider     AiProvider ', 'provider     AiProvider '),
    ('AiModel            AiModel?', 'aiModel            AiModel?'),
    ('AiModel        AiModel?', 'model        AiModel?'),
    ('OcrJob                    OcrJob?', 'ocrJob                    OcrJob?'),
    ('AutomationExecution AutomationExecution[]', 'executions AutomationExecution[]'),
    ('AutomationRule            AutomationRule            @relation', 'rule            AutomationRule            @relation'),
]

for old, new in replacements:
    content = content.replace(old, new)

with open('prisma/schema.prisma', 'w') as f:
    f.write(content)

