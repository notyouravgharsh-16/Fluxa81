import { getUserRoleProfile } from './services/auth/rbac';

const user = {
  memberships: [
    {
      status: 'ACTIVE',
      organization: { status: 'ACTIVE', deletedAt: null },
      role: { key: 'EMPLOYEE', scope: 'ORGANIZATION' }
    }
  ]
};

console.log(getUserRoleProfile(user));
