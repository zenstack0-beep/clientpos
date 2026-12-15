import { MongoServerError, type Db } from 'mongodb';
import { expenseCategories, type ExpenseCategory, type ExpenseCategoryCommand, type ExpenseDivision } from '@/lib/validation/operating-expenses';

export const EXPENSE_CATEGORY_COLLECTION = 'expense_category_configs';
type CategoryRecord = { _id: ExpenseDivision; revision: number; categories: ExpenseCategory[]; updatedAt: Date; updatedBy: string };
export const canManageExpenseCategories = (role: string) => role === 'owner' || role === 'manager';
export const readExpenseCategories = async (db: Db, division: ExpenseDivision) => {
  const row = await db.collection<CategoryRecord>(EXPENSE_CATEGORY_COLLECTION).findOne({ _id: division });
  return { revision: row?.revision ?? 0, categories: row?.categories ?? [...expenseCategories[division]] };
};

export async function manageExpenseCategory(db: Db, actor: { id: string; role: string }, input: ExpenseCategoryCommand) {
  if (!canManageExpenseCategories(actor.role)) throw new Error('EXPENSE_CATEGORY_FORBIDDEN');
  const { divisionId, expectedRevision, action, categoryId, label } = input;
  const key = label?.normalize('NFKC').toLowerCase().replace(/[^a-z]/g, '');
  const linked = ['salary', 'salaries', 'payroll', 'purchasing', 'purchases', 'inventorytransfers', 'stockfromshop', 'drawerexpenses', 'cashdrawerexpenses'];
  if (key && (linked.includes(key) || (divisionId === 'aquarium-service' && ['diesel', 'servicefuel', 'fuel'].includes(key)))) {
    throw new Error('EXPENSE_CATEGORY_LINKED');
  }
  const current = await readExpenseCategories(db, divisionId);
  if (current.revision !== expectedRevision) throw new Error('EXPENSE_CATEGORY_STALE');
  const categories = current.categories.map(category => ({ ...category }));
  const target = categories.find(category => category.id === categoryId);
  if (label && categories.some(category => category.id !== categoryId && category.label.toLocaleLowerCase() === label.toLocaleLowerCase())) {
    throw new Error('EXPENSE_CATEGORY_EXISTS');
  }
  if (action === 'create') {
    if (target) throw new Error('EXPENSE_CATEGORY_EXISTS');
    if (categories.length >= 200) throw new Error('EXPENSE_CATEGORY_LIMIT');
    categories.push({ id: categoryId, label: label! });
  } else {
    if (!target) throw new Error('EXPENSE_CATEGORY_NOT_FOUND');
    if (action === 'rename') target.label = label!;
    if (action === 'archive') target.archived = true;
    if (action === 'restore') target.archived = false;
  }
  const revision = expectedRevision + 1;
  try {
    const result = await db.collection<CategoryRecord>(EXPENSE_CATEGORY_COLLECTION).updateOne(
      { _id: divisionId, revision: expectedRevision },
      { $set: { categories, revision, updatedAt: new Date(), updatedBy: actor.id } },
      { upsert: expectedRevision === 0 }
    );
    if (!result.matchedCount && !result.upsertedCount) throw new Error('EXPENSE_CATEGORY_STALE');
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) throw new Error('EXPENSE_CATEGORY_STALE');
    throw error;
  }
  return { revision, categories };
}
