# Meals

Route `/meals` · feature `meals` · Business and Ultra · read `meals:read`, set a booking's plan `meals:write` (owner, manager, front desk), edit plans `rates:write`. Kitchen and restaurant managers can read.

## Screens

| Tab           | Route          | What it does                                                                                                                                                                           |
| ------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kitchen count | `/meals/today` | For the business date (or a picked date): breakfast, lunch and dinner covers (adults + children), split by plan, with the rooms and guests behind them; guests staying; next 7 days.   |
| Meal plans    | `/meals/plans` | EP (room only), CP (breakfast), MAP (half board), AP (full board) added on first visit. Code, name, meals and price per adult and child per night. Price 0 means included in the rate. |

The booking page shows a **Meal plan** card to switch a stay's plan.

## Rules

- **Which meals count on a date:** breakfast from the morning after check-in to the check-out morning; lunch and dinner from the check-in day to the night before check-out. Cancelled and no-show stays never count. Confirmed and in-house stays do.
- **Charging:** a plan with a price posts one folio `extra` line for the whole stay at check-in (nights × (adults × adult price + children × child price)), recorded in `booking_meal_charges`. A plan included in the rate posts nothing.
- **Changing the plan in house** reverses the live meal charge and posts the new plan for the whole stay. Finished bookings cannot change plan.
- The plan is set from the booking page after the booking is made; the new-booking drawer does not ask for it yet.
