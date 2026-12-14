export const ROLE_LABEL: Record<string, string> = {
  owner: 'Owner',
  manager: 'Manager',
  reviewer: 'Reviewer',
  read_only: 'Read-only',
}

export const canWrite = (role?: string | null) =>
  role === 'owner' || role === 'manager' || role === 'reviewer'

export const canManage = (role?: string | null) => role === 'owner' || role === 'manager'

export const isOwner = (role?: string | null) => role === 'owner'