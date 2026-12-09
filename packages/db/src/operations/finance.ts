import { buildPnl, UNRECORDED_CASH_LABEL, type IncomeSource } from "@resovia/core/finance";
import { sql } from "drizzle-orm";
import type { Tx } from "../client";
import { OpsError, propertyDay } from "./common";

const rows = <T>(r: unknown): T[] => (r as { rows: T[] }).rows;

/**
 * Profit and loss for a calendar year, by month, in the property's time zone.
 *
 * Income (net of service charge and VAT):
 *   - folio lines by night (room lines) or posting date, sorted by where they
 *     came from: room bill, restaurant room service, service sales, meal plans,
 *     other extras and adjustments. Reversals land with the line they cancel.
 *   - restaurant orders paid at the outlet (not charged to a room), by the time paid.
 *   - service sales paid in cash, by service date.
 * Expenses: posted expenses by date and category, plus cash paid out of a
 * cashbox as petty expense or supplier payment with no expense record.
 */
export const getProfitAndLoss = async (
  tx: Tx,
  input: { propertyId: string; year: number; now?: Date },
) => {
  if (!Number.isInteger(input.year) || input.year < 2000 || input.year > 2100)
    throw new OpsError("invalid_request", "Pick a year.");
  const day = await propertyDay(tx, input.propertyId, input.now);
  const tz = day.timeZone;
  const pid = input.propertyId;
  const start = `${input.year}-01-01`;
  const end = `${input.year + 1}-01-01`;
  const currentYear = Number(day.today.slice(0, 4));
  const throughMonth =
    input.year === currentYear ? Number(day.today.slice(5, 7)) : input.year < currentYear ? 12 : 0;

  const folio = rows<{ source: IncomeSource; month: number; net: string; sc: string; vat: string }>(
    await tx.execute(sql`
      with l as (
        select fl.kind, fl.amount_paisa, fl.service_charge_paisa, fl.vat_paisa,
          coalesce(fl.reverses_id, fl.id) as root_id,
          coalesce(fl.service_date, (fl.posted_at at time zone ${tz})::date) as d
        from folio_lines fl
        where fl.property_id = ${pid}
      )
      select
        case
          when l.kind in ('room','early_check_in','late_check_out','discount') then 'rooms'
          when exists (select 1 from pos_orders p where p.folio_line_id = l.root_id) then 'restaurant'
          when exists (select 1 from service_orders s where s.folio_line_id = l.root_id) then 'services'
          when exists (select 1 from booking_meal_charges m where m.folio_line_id = l.root_id) then 'meals'
          else 'extras'
        end as source,
        extract(month from l.d)::int as month,
        sum(l.amount_paisa)::bigint as net,
        sum(l.service_charge_paisa)::bigint as sc,
        sum(l.vat_paisa)::bigint as vat
      from l
      where l.d >= ${start}::date and l.d < ${end}::date
      group by 1, 2`),
  );

  const pos = rows<{ month: number; net: string; sc: string; vat: string }>(
    await tx.execute(sql`
      select extract(month from (settled_at at time zone ${tz}))::int as month,
        sum(subtotal_paisa - discount_paisa)::bigint as net,
        sum(service_charge_paisa)::bigint as sc,
        sum(vat_paisa)::bigint as vat
      from pos_orders
      where property_id = ${pid} and status = 'settled' and settle_method <> 'room'
        and (settled_at at time zone ${tz})::date >= ${start}::date
        and (settled_at at time zone ${tz})::date < ${end}::date
      group by 1`),
  );

  const serviceCash = rows<{ month: number; net: string; sc: string; vat: string }>(
    await tx.execute(sql`
      select extract(month from service_date)::int as month,
        sum(amount_paisa)::bigint as net,
        sum(service_charge_paisa)::bigint as sc,
        sum(vat_paisa)::bigint as vat
      from service_orders
      where property_id = ${pid} and status = 'posted' and settle_method = 'cash'
        and service_date >= ${start}::date and service_date < ${end}::date
      group by 1`),
  );

  const spent = rows<{
    category_id: string;
    name: string;
    name_bn: string | null;
    month: number;
    amount: string;
  }>(
    await tx.execute(sql`
      select e.category_id, c.name, c.name_bn, extract(month from e.expense_date)::int as month,
        sum(e.amount_paisa)::bigint as amount
      from expenses e join expense_categories c on c.id = e.category_id
      where e.property_id = ${pid} and e.status = 'posted'
        and e.expense_date >= ${start}::date and e.expense_date < ${end}::date
      group by 1, 2, 3, 4`),
  );

  const unrecorded = rows<{ month: number; amount: string }>(
    await tx.execute(sql`
      select extract(month from (created_at at time zone ${tz}))::int as month,
        sum(case when direction = 'out' then amount_paisa else -amount_paisa end)::bigint as amount
      from cashbox_entries
      where property_id = ${pid} and source_type is null
        and category in ('petty_expense','supplier_payment')
        and (created_at at time zone ${tz})::date >= ${start}::date
        and (created_at at time zone ${tz})::date < ${end}::date
      group by 1`),
  );

  const n = (v: string | number) => Number(v);
  const pnl = buildPnl({
    year: input.year,
    throughMonth: throughMonth || 12,
    income: [
      ...folio.map((r) => ({
        source: r.source,
        month: r.month,
        net: n(r.net),
        serviceCharge: n(r.sc),
        vat: n(r.vat),
      })),
      ...pos.map((r) => ({
        source: "restaurant" as const,
        month: r.month,
        net: n(r.net),
        serviceCharge: n(r.sc),
        vat: n(r.vat),
      })),
      ...serviceCash.map((r) => ({
        source: "services" as const,
        month: r.month,
        net: n(r.net),
        serviceCharge: n(r.sc),
        vat: n(r.vat),
      })),
    ],
    expenses: [
      ...spent.map((r) => ({
        categoryId: r.category_id,
        name: { en: r.name, bn: r.name_bn ?? r.name },
        month: r.month,
        amount: n(r.amount),
      })),
      ...unrecorded
        .filter((r) => n(r.amount) !== 0)
        .map((r) => ({
          categoryId: null,
          name: UNRECORDED_CASH_LABEL,
          month: r.month,
          amount: n(r.amount),
        })),
    ],
  });
  return { ...pnl, propertyName: day.name, today: day.today, future: throughMonth === 0 };
};
export type ProfitAndLoss = Awaited<ReturnType<typeof getProfitAndLoss>>;
