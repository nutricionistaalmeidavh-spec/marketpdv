// Perfis e permissões. A validação acontece SEMPRE no servidor (registro de comandos e rotas);
// o front-end só usa a mesma tabela para esconder botões.
export const ROLES = ['admin', 'manager', 'cashier'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = {
  sale: 'Vender (itens, pagamento, suspender)',
  discount: 'Dar desconto',
  cancel: 'Cancelar venda ou item',
  return: 'Devolução e troca',
  cash: 'Abrir e fechar turno, suprimento e sangria',
  customers: 'Cadastro de clientes',
  catalog: 'Cadastro de produtos e preços',
  stock: 'Estoque, compras e fornecedores',
  picking: 'Separar e entregar peças das OS',
  finance: 'Contas a pagar e receber',
  reports: 'Relatórios e dashboard',
  audit: 'Consultar auditoria',
  users: 'Usuários e permissões',
  settings: 'Configurações da loja e periféricos',
  backup: 'Backup e restauração',
} as const;
export type Permission = keyof typeof PERMISSIONS;

/** Nunca delegáveis: só administrador. */
export const ADMIN_ONLY: readonly Permission[] = ['users', 'settings', 'backup'];

export const ROLE_DEFAULTS: Record<Role, readonly Permission[]> = {
  admin: Object.keys(PERMISSIONS) as Permission[],
  manager: ['sale', 'discount', 'cancel', 'return', 'cash', 'customers', 'catalog', 'stock', 'picking', 'finance', 'reports', 'audit'],
  cashier: ['sale', 'cash', 'customers', 'picking'],
};

export const isRole = (v: unknown): v is Role => typeof v === 'string' && (ROLES as readonly string[]).includes(v);
export const isPermission = (v: unknown): v is Permission => typeof v === 'string' && Object.hasOwn(PERMISSIONS, v);

/** Lista personalizada válida: sem repetição, só chaves conhecidas e nada exclusivo do administrador. */
export function validCustomPermissions(v: unknown): v is Permission[] {
  return (
    Array.isArray(v) &&
    new Set(v).size === v.length &&
    v.every((k) => isPermission(k) && !ADMIN_ONLY.includes(k))
  );
}

export interface PermissionSubject {
  role: Role;
  permissions: readonly Permission[] | null;
}

export function permissionsOf(u: PermissionSubject): Permission[] {
  if (u.role === 'admin') return [...ROLE_DEFAULTS.admin];
  return [...(u.permissions ?? ROLE_DEFAULTS[u.role])].filter((p) => !ADMIN_ONLY.includes(p));
}

export function can(u: PermissionSubject | null | undefined, p: Permission): boolean {
  if (!u) return false;
  return u.role === 'admin' || (!ADMIN_ONLY.includes(p) && permissionsOf(u).includes(p));
}
