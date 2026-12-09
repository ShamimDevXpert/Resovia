import type { Station } from "@resovia/core/restaurant";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { menuCategories, menuItems, modifiers } from "../schema/restaurant";
import { checkVersion, loadOutlet, type PosActor } from "./context";
import { RestaurantError } from "./errors";

export type MenuModifierView = {
  id: string;
  name: string;
  nameBn: string | null;
  priceDeltaPaisa: number;
};
export type MenuItemView = {
  id: string;
  categoryId: string;
  name: string;
  nameBn: string | null;
  description: string | null;
  pricePaisa: number;
  station: Station;
  isAvailable: boolean;
  isActive: boolean;
  sort: number;
  version: number;
  modifiers: MenuModifierView[];
};
export type MenuCategoryView = {
  id: string;
  name: string;
  nameBn: string | null;
  sort: number;
  isActive: boolean;
  items: MenuItemView[];
};

/**
 * The outlet's menu by category. `all` includes hidden categories and archived
 * items (the Menu tab); without it only what can be ordered now (POS, QR).
 */
export const getMenu = async (
  tx: Tx,
  propertyId: string,
  outletId: string,
  opts: { all?: boolean } = {},
): Promise<MenuCategoryView[]> => {
  await loadOutlet(tx, propertyId, outletId);
  const cats = await tx
    .select()
    .from(menuCategories)
    .where(eq(menuCategories.outletId, outletId))
    .orderBy(asc(menuCategories.sort), asc(menuCategories.name));
  const items = await tx
    .select()
    .from(menuItems)
    .where(eq(menuItems.outletId, outletId))
    .orderBy(asc(menuItems.sort), asc(menuItems.name));
  const mods =
    items.length === 0
      ? []
      : await tx
          .select()
          .from(modifiers)
          .where(
            inArray(
              modifiers.menuItemId,
              items.map((i) => i.id),
            ),
          )
          .orderBy(asc(modifiers.sort), asc(modifiers.name));
  const modsByItem = new Map<string, MenuModifierView[]>();
  for (const m of mods) {
    const list = modsByItem.get(m.menuItemId) ?? [];
    list.push({ id: m.id, name: m.name, nameBn: m.nameBn, priceDeltaPaisa: m.priceDeltaPaisa });
    modsByItem.set(m.menuItemId, list);
  }
  return cats
    .filter((c) => opts.all || c.isActive)
    .map((c) => ({
      id: c.id,
      name: c.name,
      nameBn: c.nameBn,
      sort: c.sort,
      isActive: c.isActive,
      items: items
        .filter((i) => i.categoryId === c.id && (opts.all || (i.isActive && i.isAvailable)))
        .map((i) => ({
          id: i.id,
          categoryId: i.categoryId,
          name: i.name,
          nameBn: i.nameBn,
          description: i.description,
          pricePaisa: i.pricePaisa,
          station: i.station,
          isAvailable: i.isAvailable,
          isActive: i.isActive,
          sort: i.sort,
          version: i.version,
          modifiers: modsByItem.get(i.id) ?? [],
        })),
    }))
    .filter((c) => opts.all || c.items.length > 0);
};

const cleanName = (name: string | undefined, max: number) => {
  const v = name?.trim() ?? "";
  if (!v || v.length > max) throw new RestaurantError("invalid_request", "Enter a name.");
  return v;
};

const loadCategory = async (tx: Tx, propertyId: string, categoryId: string) => {
  const [row] = await tx
    .select()
    .from(menuCategories)
    .where(and(eq(menuCategories.id, categoryId), eq(menuCategories.propertyId, propertyId)));
  if (!row) throw new RestaurantError("not_found", "Category not found.");
  return row;
};

export const createCategory = async (
  tx: Tx,
  actor: PosActor,
  input: {
    propertyId: string;
    outletId: string;
    name: string;
    nameBn?: string | null;
    sort?: number;
  },
) => {
  await loadOutlet(tx, input.propertyId, input.outletId);
  const [row] = await tx
    .insert(menuCategories)
    .values({
      tenantId: actor.tenantId,
      propertyId: input.propertyId,
      outletId: input.outletId,
      name: cleanName(input.name, 60),
      nameBn: input.nameBn?.trim() || null,
      sort: input.sort ?? 0,
    })
    .returning();
  return row!;
};

export const updateCategory = async (
  tx: Tx,
  input: {
    propertyId: string;
    categoryId: string;
    name?: string;
    nameBn?: string | null;
    sort?: number;
    isActive?: boolean;
  },
) => {
  const before = await loadCategory(tx, input.propertyId, input.categoryId);
  const [after] = await tx
    .update(menuCategories)
    .set({
      ...(input.name !== undefined && { name: cleanName(input.name, 60) }),
      ...(input.nameBn !== undefined && { nameBn: input.nameBn?.trim() || null }),
      ...(input.sort !== undefined && { sort: input.sort }),
      ...(input.isActive !== undefined && { isActive: input.isActive }),
      updatedAt: sql`now()`,
    })
    .where(eq(menuCategories.id, before.id))
    .returning();
  return { before, after: after! };
};

/** Removes an empty category. One with items is hidden instead. */
export const deleteCategory = async (tx: Tx, input: { propertyId: string; categoryId: string }) => {
  const before = await loadCategory(tx, input.propertyId, input.categoryId);
  const [used] = await tx
    .select({ id: menuItems.id })
    .from(menuItems)
    .where(eq(menuItems.categoryId, before.id))
    .limit(1);
  if (used)
    throw new RestaurantError(
      "in_use",
      "This category still has items. Move or archive them, or hide the category.",
    );
  await tx.delete(menuCategories).where(eq(menuCategories.id, before.id));
  return before;
};

export type ModifierInput = { name: string; nameBn?: string | null; priceDeltaPaisa: number };

export type ItemInput = {
  categoryId?: string;
  name?: string;
  nameBn?: string | null;
  description?: string | null;
  pricePaisa?: number;
  station?: Station;
  isAvailable?: boolean;
  isActive?: boolean;
  sort?: number;
  /** Replaces the item's modifiers when given. */
  modifiers?: ModifierInput[];
};

const checkPrice = (paisa: number | undefined) => {
  if (paisa !== undefined && (!Number.isSafeInteger(paisa) || paisa < 0))
    throw new RestaurantError("invalid_request", "Enter a price of ৳0 or more.");
};

const replaceModifiers = async (
  tx: Tx,
  actor: PosActor,
  item: { id: string; propertyId: string },
  list: ModifierInput[],
) => {
  if (list.length > 20)
    throw new RestaurantError("invalid_request", "At most 20 add-ons per item.");
  await tx.delete(modifiers).where(eq(modifiers.menuItemId, item.id));
  if (list.length === 0) return;
  await tx.insert(modifiers).values(
    list.map((m, i) => {
      if (!Number.isSafeInteger(m.priceDeltaPaisa))
        throw new RestaurantError("invalid_request", "Add-on prices are whole paisa.");
      return {
        tenantId: actor.tenantId,
        propertyId: item.propertyId,
        menuItemId: item.id,
        name: cleanName(m.name, 60),
        nameBn: m.nameBn?.trim() || null,
        priceDeltaPaisa: m.priceDeltaPaisa,
        sort: i,
      };
    }),
  );
};

export const createMenuItem = async (
  tx: Tx,
  actor: PosActor,
  input: ItemInput & {
    propertyId: string;
    categoryId: string;
    name: string;
    pricePaisa: number;
  },
) => {
  const category = await loadCategory(tx, input.propertyId, input.categoryId);
  checkPrice(input.pricePaisa);
  const [row] = await tx
    .insert(menuItems)
    .values({
      tenantId: actor.tenantId,
      propertyId: input.propertyId,
      outletId: category.outletId,
      categoryId: category.id,
      name: cleanName(input.name, 80),
      nameBn: input.nameBn?.trim() || null,
      description: input.description?.trim() || null,
      pricePaisa: input.pricePaisa,
      station: input.station ?? "kitchen",
      isAvailable: input.isAvailable ?? true,
      sort: input.sort ?? 0,
    })
    .returning();
  if (input.modifiers) await replaceModifiers(tx, actor, row!, input.modifiers);
  return row!;
};

/** Edits an item. Old orders keep the name and price they were sold at. */
export const updateMenuItem = async (
  tx: Tx,
  actor: PosActor,
  input: ItemInput & { propertyId: string; itemId: string; expectedVersion?: number },
) => {
  const [before] = await tx
    .select()
    .from(menuItems)
    .where(and(eq(menuItems.id, input.itemId), eq(menuItems.propertyId, input.propertyId)));
  if (!before) throw new RestaurantError("not_found", "Menu item not found.");
  checkVersion(before, input.expectedVersion);
  checkPrice(input.pricePaisa);
  if (input.categoryId && input.categoryId !== before.categoryId) {
    const category = await loadCategory(tx, input.propertyId, input.categoryId);
    if (category.outletId !== before.outletId)
      throw new RestaurantError("invalid_request", "That category belongs to another outlet.");
  }
  const [after] = await tx
    .update(menuItems)
    .set({
      ...(input.categoryId !== undefined && { categoryId: input.categoryId }),
      ...(input.name !== undefined && { name: cleanName(input.name, 80) }),
      ...(input.nameBn !== undefined && { nameBn: input.nameBn?.trim() || null }),
      ...(input.description !== undefined && { description: input.description?.trim() || null }),
      ...(input.pricePaisa !== undefined && { pricePaisa: input.pricePaisa }),
      ...(input.station !== undefined && { station: input.station }),
      ...(input.isAvailable !== undefined && { isAvailable: input.isAvailable }),
      ...(input.isActive !== undefined && { isActive: input.isActive }),
      ...(input.sort !== undefined && { sort: input.sort }),
      version: sql`${menuItems.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(menuItems.id, before.id))
    .returning();
  if (input.modifiers) await replaceModifiers(tx, actor, before, input.modifiers);
  return { before, after: after! };
};
