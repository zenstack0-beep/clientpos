export type Role = 'owner' | 'manager' | 'cashier' | 'farm_operator' | 'service_technician' | 'accountant';
export type Permission =
  | 'business.read' | 'business.manage' | 'users.manage' | 'devices.manage' | 'settings.manage'
  | 'products.read' | 'products.manage' | 'sales.create' | 'cash.drawer.move' | 'sales.read.all' | 'sales.read.own'
  | 'sales.discount' | 'sales.refund' | 'sales.price.override' | 'sales.credit' | 'purchases.manage' | 'inventory.read' | 'inventory.adjust'
  | 'inventory.transfer' | 'inventory.consume' | 'farm.manage' | 'service.manage'
  | 'customers.read' | 'customers.manage' | 'customers.payment' | 'suppliers.manage' | 'suppliers.payment' | 'accounting.read' | 'accounting.post'
  | 'reports.read' | 'backup.manage';

const owner: Permission[] = [
  'business.read','business.manage','users.manage','devices.manage','settings.manage','products.read','products.manage','sales.create','cash.drawer.move','sales.read.all','sales.read.own','sales.discount','sales.refund','sales.price.override','sales.credit','purchases.manage','inventory.read','inventory.adjust','inventory.transfer','inventory.consume','farm.manage','service.manage','customers.read','customers.manage','customers.payment','suppliers.manage','suppliers.payment','accounting.read','accounting.post','reports.read','backup.manage'
];
const permissions: Record<Role, ReadonlySet<Permission>> = {
  owner: new Set(owner),
  manager: new Set(owner.filter(permission => !['users.manage','devices.manage','settings.manage','backup.manage'].includes(permission))),
  cashier: new Set(['business.read','products.read','sales.create','cash.drawer.move','sales.read.own','inventory.read','customers.read','customers.manage','customers.payment']),
  farm_operator: new Set(['business.read','products.read','inventory.read','inventory.consume','farm.manage','customers.read']),
  service_technician: new Set(['business.read','products.read','inventory.read','inventory.consume','service.manage','customers.read']),
  accountant: new Set(['business.read','customers.read','customers.payment','suppliers.manage','suppliers.payment','accounting.read','accounting.post','reports.read'])
};

export const defaultRoleDefinitions = Object.entries(permissions).map(([id, grants]) => ({
  id,
  name: id.split('_').map(word => word[0].toUpperCase() + word.slice(1)).join(' '),
  permissions: [...grants],
  system: true
}));

export function hasPermission(role: string, permission: Permission): boolean {
  return Object.hasOwn(permissions, role) && permissions[role as Role].has(permission);
}

export function requirePermission(role: string, permission: Permission): void {
  if (!hasPermission(role, permission)) throw new Error('FORBIDDEN');
}
