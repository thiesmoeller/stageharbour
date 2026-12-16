import { LOCAL_SEED_IDS } from '../local/seed.js';
import { blankTerms, emptyProductionPlan, type ProductionPlan } from '../../shared/productionPlanning.js';

export function samplePlan(name: string): ProductionPlan {
  const terms = { ...blankTerms(), rentBasis: 'day' as const, rentCents: 32000, hourlyCents: 4500, hours: 2, shareBps: 1500 };
  const host = { ...blankTerms(), ticketOwner: 'host' as const, shareBps: 4000, guaranteeCents: 70000 };
  const performance = (index: number, date: string, paid: number) => ({
    id: `ad000000-0000-4000-8000-00000000000${index}`, date, capacity: 100, paid, free: 5, priceCents: 1600,
  });
  return { ...emptyProductionPlan(name),
    tasks: [
      { id: 'ac000000-0000-4000-8000-000000000001', area: 'artistic', label: 'Szenenproben', done: true },
      { id: 'ac000000-0000-4000-8000-000000000002', area: 'artistic', label: 'Kostümwechsel proben', done: false },
      { id: 'ac000000-0000-4000-8000-000000000003', area: 'construction', label: 'Bühnenwände bauen', done: true },
      { id: 'ac000000-0000-4000-8000-000000000004', area: 'construction', label: 'Transport und Aufbau prüfen', done: false },
    ],
    costs: [{ id: crypto.randomUUID(), label: 'Bühnenbau und Kostüme', cents: 85000 }],
    venues: [
      { id: crypto.randomUUID(), name: 'Saal A · Miete und Kartenanteil', terms },
      { id: crypto.randomUUID(), name: 'Saal B · Mindestgage', terms: host },
    ],
    bookings: [
      { id: 'ab000000-0000-4000-8000-000000000001', label: 'Februar · Saal A', venueName: 'Saal A', status: 'confirmed', terms: { ...terms },
        performances: [performance(1, '2027-02-20', 65), performance(2, '2027-02-20', 75)],
        transport: [{ id: crypto.randomUUID(), vehicle: 'Transporter 3,5t', count: 1, days: 2, dailyRateCents: 6000, fuelAndExtraCents: 2500 }],
        costs: [] },
      { id: 'ab000000-0000-4000-8000-000000000002', label: 'Juni · Saal B', venueName: 'Saal B', status: 'option', terms: { ...host },
        performances: [performance(3, '2027-06-05', 80)],
        transport: [{ id: crypto.randomUUID(), vehicle: 'Transporter 3,5t', count: 1, days: 1, dailyRateCents: 6000, fuelAndExtraCents: 2500 }],
        costs: [] },
    ],
  };
}

// Keep fictional budgets in this tab only. Calendar exports need the same booking
// identity before the first visit to planning and on subsequent visits.
const demoPlans = new Map<string, ProductionPlan>();

export function demoProductionPlan(productionId: string, name: string): ProductionPlan {
  let plan = demoPlans.get(productionId);
  if (!plan) {
    plan = productionId === LOCAL_SEED_IDS.production ? samplePlan(name) : emptyProductionPlan(name);
    demoPlans.set(productionId, plan);
  }
  return { ...plan, name };
}

export function updateDemoPlan(productionId: string, plan: ProductionPlan): void {
  demoPlans.set(productionId, plan);
}
