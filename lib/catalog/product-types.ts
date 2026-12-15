export type ProductTypeOption = { id: string; label: string; inactive?: boolean };

export const defaultProductTypes: readonly ProductTypeOption[] = [
  { id: 'live_fish', label: 'Live fish' }, { id: 'equipment', label: 'Aquarium equipment' },
  { id: 'accessory', label: 'Accessory' }, { id: 'food', label: 'Fish food' },
  { id: 'medicine', label: 'Medicine' }, { id: 'consumable', label: 'Consumable' },
  { id: 'service', label: 'Service item' }, { id: 'non_stock', label: 'Non-stock item' }
];

export function configuredProductTypes(config?: { productTypes?: ProductTypeOption[] } | null) {
  return config?.productTypes ?? defaultProductTypes;
}

export function isActiveProductType(id: string, config?: { productTypes?: ProductTypeOption[] } | null) {
  return configuredProductTypes(config).some(type => type.id === id && !type.inactive);
}
