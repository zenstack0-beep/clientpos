import { z } from 'zod';

export const expenseDivisionSchema = z.enum(['aquarium-shop', 'fish-farm', 'aquarium-service']);
export type ExpenseDivision = z.infer<typeof expenseDivisionSchema>;

export const expenseDivisions = [
  { id: 'aquarium-shop', label: 'Aquarium Shop' },
  { id: 'fish-farm', label: 'Fish Farm' },
  { id: 'aquarium-service', label: 'Aquarium Service' }
] as const;

export type ExpenseCategory = { archived?: boolean; id: string; label: string; subcategories?: readonly { id: string; label: string }[]; purchaseWarning?: boolean };

export const expenseCategories: Record<ExpenseDivision, readonly ExpenseCategory[]> = {
  'aquarium-shop': [
    { id: 'rent', label: 'Building Rent' },
    { id: 'water', label: 'Water Bill' },
    { id: 'electricity', label: 'Electricity Bill' },
    { id: 'municipal', label: 'Municipal Council Expenses', subcategories: [
      { id: 'taxes', label: 'Taxes' },
      { id: 'signboard', label: 'Signboard / name board fees' },
      { id: 'weighing-scale', label: 'Weighing scale licences' },
      { id: 'council-other', label: 'Other council fees' }
    ] },
    { id: 'packing', label: 'Packing Materials' },
    { id: 'transport', label: 'Transport' },
    { id: 'other', label: 'Other' }
  ],
  'fish-farm': [
    { id: 'feed', label: 'Fish Meal / Feed', purchaseWarning: true },
    { id: 'fish-fry', label: 'Fish Fry / Baby Fish Purchases', purchaseWarning: true },
    { id: 'transport', label: 'Transport' },
    { id: 'materials', label: 'Materials / Raw Materials', subcategories: [
      { id: 'lime', label: 'Lime' },
      { id: 'materials-other', label: 'Other raw materials' }
    ] },
    { id: 'packing', label: 'Polythene / Packing' },
    { id: 'other', label: 'Other' }
  ],
  'aquarium-service': [
    { id: 'maintenance', label: 'Vehicle Maintenance' },
    { id: 'other', label: 'Other' }
  ]
};

export function expenseCategory(divisionId: ExpenseDivision, categoryId: string) {
  return expenseCategories[divisionId].find(category => category.id === categoryId);
}

export const expenseDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
});

export const expensePayloadSchema = z.object({
  eventId: z.string().uuid(),
  divisionId: expenseDivisionSchema,
  categoryId: z.string().trim().min(1).max(40),
  subcategoryId: z.string().trim().max(40).default(''),
  expenseDate,
  amount: z.string().trim().regex(/^\d{1,9}(?:\.\d{1,2})?$/).refine(value => Number(value) > 0),
  reference: z.string().trim().max(120).default(''),
  notes: z.string().trim().max(300).default(''),
  notInPurchases: z.boolean().default(false)
}).strict();

export function expenseDraftForCategories(categories?: readonly ExpenseCategory[]) {
  return expensePayloadSchema.superRefine((draft, context) => {
    const category = (categories ?? expenseCategories[draft.divisionId]).find(row => row.id === draft.categoryId && !row.archived);
    if (!category) {
      context.addIssue({ code: 'custom', path: ['categoryId'], message: 'Choose a manual category for this division.' });
      return;
    }
    if (category.subcategories && (!draft.subcategoryId || !category.subcategories.some(sub => sub.id === draft.subcategoryId))) {
      context.addIssue({ code: 'custom', path: ['subcategoryId'], message: 'Choose a subcategory.' });
    } else if (!category.subcategories && draft.subcategoryId) {
      context.addIssue({ code: 'custom', path: ['subcategoryId'], message: 'This category does not take a subcategory.' });
    }
    if (category.purchaseWarning && !draft.notInPurchases) {
      context.addIssue({ code: 'custom', path: ['notInPurchases'], message: 'Confirm this cost was not already entered in Purchases.' });
    }
  });
}

export const expenseDraftSchema = expenseDraftForCategories();

export const expenseCategoryCommandSchema = z.object({
  divisionId: expenseDivisionSchema,
  expectedRevision: z.number().int().nonnegative(),
  categoryId: z.string().max(40).regex(/^[a-z0-9-]+$/),
  action: z.enum(['create', 'rename', 'archive', 'restore']),
  label: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u).optional()
}).strict().refine(input => (input.action === 'create' || input.action === 'rename') === Boolean(input.label))
.refine(input => input.action !== 'create' || /^custom-[a-f0-9]{32}$/.test(input.categoryId));
export type ExpenseCategoryCommand = z.infer<typeof expenseCategoryCommandSchema>;

export const expenseFilterPayloadSchema = z.object({
  division: expenseDivisionSchema.default('aquarium-shop'),
  from: z.union([z.literal(''), expenseDate]).default(''),
  to: z.union([z.literal(''), expenseDate]).default(''),
  category: z.string().max(40).default('')
}).refine(({ from, to }) => !from || !to || from <= to);
export const expenseFiltersSchema = expenseFilterPayloadSchema.refine(({ division, category }) => !category || Boolean(expenseCategory(division, category)));

export type ExpenseDraft = z.infer<typeof expenseDraftSchema>;
export type ExpenseFilters = z.infer<typeof expenseFiltersSchema>;
