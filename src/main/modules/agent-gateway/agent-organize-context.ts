import type {
  AgentAppPlanOrgContext,
  AgentAppPlanOrgDepartment,
  AgentAppPlanOrgRole,
} from "@common/utils/agentAppPlan";
import type { OrganizeCacheService } from "../workbench/organize-cache.service";

export type AgentOrgSummaryDepartment = AgentAppPlanOrgDepartment & {
  memberCount: number;
  parentName?: string;
  duplicateName?: boolean;
};

export type AgentOrgSummary = {
  roles: AgentAppPlanOrgRole[];
  departments: AgentOrgSummaryDepartment[];
  adminUserId?: string;
};

export const loadAgentAppPlanOrgContext = async (
  organizeCache: OrganizeCacheService,
): Promise<AgentAppPlanOrgContext> => {
  const [users, roles, departments] = await Promise.all([
    organizeCache.getAllUsers(),
    organizeCache.getAllRoles(),
    organizeCache.getAllDepartments(),
  ]);
  return {
    users: users.map(user => ({
      id: user.id,
      name: user.realname || user.user || undefined,
      departments: [...(user.departments || [])],
    })),
    roles: roles.map(role => ({ id: role.id, name: role.name || undefined })),
    departments: departments.map(department => ({
      id: department.id,
      name: department.name || undefined,
      ...(department.parent ? { parent: department.parent } : {}),
    })),
  };
};

export const loadAgentOrgSummary = async (
  organizeCache: OrganizeCacheService,
): Promise<AgentOrgSummary> => {
  const [context, admin] = await Promise.all([
    loadAgentAppPlanOrgContext(organizeCache),
    organizeCache.getAdmin(),
  ]);
  const memberCountByDepartment = new Map<string, number>();
  for (const user of context.users) {
    for (const departmentId of new Set(user.departments || [])) {
      memberCountByDepartment.set(
        departmentId,
        (memberCountByDepartment.get(departmentId) || 0) + 1,
      );
    }
  }
  const nameCounts = new Map<string, number>();
  const nameById = new Map<string, string>();
  for (const department of context.departments) {
    if (!department.name) continue;
    nameById.set(department.id, department.name);
    nameCounts.set(department.name, (nameCounts.get(department.name) || 0) + 1);
  }
  return {
    roles: context.roles,
    departments: context.departments.map(department => {
      const parentName = department.parent ? nameById.get(department.parent) : undefined;
      const duplicateName = !!department.name && (nameCounts.get(department.name) || 0) > 1;
      return {
        ...department,
        memberCount: memberCountByDepartment.get(department.id) || 0,
        ...(parentName ? { parentName } : {}),
        ...(duplicateName ? { duplicateName: true } : {}),
      };
    }),
    ...(admin?.id ? { adminUserId: admin.id } : {}),
  };
};
