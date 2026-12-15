'use client';

import { createContext, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import type { ExpenseCategory } from '@/lib/validation/operating-expenses';

export type ExpenseCategoryState = { revision: number; categories: ExpenseCategory[] };
const ExpenseCategoryContext = createContext<{
  catalogue: ExpenseCategoryState;
  setCatalogue: Dispatch<SetStateAction<ExpenseCategoryState>>;
} | null>(null);

export function ExpenseCategoryProvider({ initial, children }: { initial: ExpenseCategoryState; children: ReactNode }) {
  const [catalogue, setCatalogue] = useState(initial);
  return <ExpenseCategoryContext.Provider value={{ catalogue: initial.revision > catalogue.revision ? initial : catalogue, setCatalogue }}>{children}</ExpenseCategoryContext.Provider>;
}

export function useExpenseCategories() {
  const context = useContext(ExpenseCategoryContext);
  if (!context) throw new Error('Expense category provider is required.');
  return context;
}

export function ExpenseHistoryCategoryOptions() {
  const { catalogue } = useExpenseCategories();
  return <>{catalogue.categories.map(item => <option key={item.id} value={item.id}>{item.label}{item.archived ? ' (removed)' : ''}</option>)}</>;
}

export function ExpenseHistoryCategoryLabel({ categoryId, subcategoryId }: { categoryId: string; subcategoryId: string }) {
  const { catalogue } = useExpenseCategories();
  const category = catalogue.categories.find(item => item.id === categoryId);
  const subcategory = category?.subcategories?.find(item => item.id === subcategoryId);
  return <>{category?.label ?? categoryId}{subcategoryId && <small>{subcategory?.label ?? subcategoryId}</small>}</>;
}
