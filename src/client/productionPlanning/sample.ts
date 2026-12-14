import { blankTerms, emptyProductionPlan, type ProductionPlan } from '../../shared/productionPlanning.js';

export function samplePlan(name: string): ProductionPlan {
  const terms = { ...blankTerms(), rentBasis: 'day' as const, rentCents: 32000, hourlyCents: 4500, hours: 2, shareBps: 1500 };
  const host = { ...blankTerms(), ticketOwner: 'host' as const, shareBps: 4000, guaranteeCents: 70000 };
  const performance = (date: string, paid: number) => ({
    id: crypto.randomUUID(), date, capacity: 100, paid, free: 5, priceCents: 1600,
  });
  return { ...emptyProductionPlan(name),
    tasks: [
      { id: crypto.randomUUID(), area: 'artistic', label: 'Szenenproben', done: true },
      { id: crypto.randomUUID(), area: 'artistic', label: 'Kostümwechsel proben', done: false },
      { id: crypto.randomUUID(), area: 'construction', label: 'Bühnenwände bauen', done: true },
      { id: crypto.randomUUID(), area: 'construction', label: 'Transport und Aufbau prüfen', done: false },
    ],
    costs: [{ id: crypto.randomUUID(), label: 'Bühnenbau und Kostüme', cents: 85000 }],
    venues: [
      { id: crypto.randomUUID(), name: 'Saal A · Miete und Kartenanteil', terms },
      { id: crypto.randomUUID(), name: 'Saal B · Mindestgage', terms: host },
    ],
    bookings: [
      { id: crypto.randomUUID(), label: 'Februar · Saal A', venueName: 'Saal A', status: 'confirmed', terms: { ...terms },
        performances: [performance('2027-02-20', 65), performance('2027-02-20', 75)],
        transport: [{ id: crypto.randomUUID(), vehicle: 'Transporter 3,5t', count: 1, days: 2, dailyRateCents: 6000, fuelAndExtraCents: 2500 }],
        costs: [] },
      { id: crypto.randomUUID(), label: 'Juni · Saal B', venueName: 'Saal B', status: 'option', terms: { ...host },
        performances: [performance('2027-06-05', 80)],
        transport: [{ id: crypto.randomUUID(), vehicle: 'Transporter 3,5t', count: 1, days: 1, dailyRateCents: 6000, fuelAndExtraCents: 2500 }],
        costs: [] },
    ],
  };
}
