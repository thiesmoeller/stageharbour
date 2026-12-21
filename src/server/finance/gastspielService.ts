import crypto from 'node:crypto';
import { and, asc, desc, eq } from 'drizzle-orm';
import {
  evaluateGastspiel,
  royaltyTermsSnapshotSchema,
  venueTermsSnapshotSchema,
  type GastspielOverview,
  type GastspielScenario,
  type ProductionRoyaltyTerms,
  type UpsertGastspielScenarioBody,
  type UpsertProductionRoyaltyBody,
  type UpsertVenueFinancialConditionsBody,
  type VenueFinancialConditions,
} from '../../shared/gastspielPlanning.js';
import type { Database } from '../db/connection.js';
import {
  gastspielScenario,
  production,
  productionRoyaltyTerms,
  venue,
  venueFinancialConditions,
  venueVersion,
} from '../db/schema.js';
import {
  GroupFinanceError,
  appendFinanceAudit,
  getUserFinanceRole,
  type FinanceActor,
} from './groupService.js';

const defaultVenueTerms = () => venueTermsSnapshotSchema.parse({});
const defaultRoyalty = () => royaltyTermsSnapshotSchema.parse({});

async function requireGastspielRead(db: Database, actor: FinanceActor): Promise<void> {
  const role = await getUserFinanceRole(db, actor.workspaceId, actor.userId);
  if (role === 'none' && actor.workspaceRole !== 'administrator') {
    throw new GroupFinanceError(403, 'Sie haben keine Berechtigung für die Gastspiel-Finanzplanung.');
  }
}

async function requireGastspielWrite(db: Database, actor: FinanceActor): Promise<void> {
  const role = await getUserFinanceRole(db, actor.workspaceId, actor.userId);
  if (role !== 'treasurer' && actor.workspaceRole !== 'administrator') {
    throw new GroupFinanceError(403, 'Nur Kassenwart oder Administrator können Gastspiel-Konditionen speichern.');
  }
}

export async function getGastspielOverview(db: Database, actor: FinanceActor): Promise<GastspielOverview> {
  await requireGastspielRead(db, actor);

  const [venueRows, versionRows, condRows, prodRows, royaltyRows, scenarioRows] = await Promise.all([
    db.select({ id: venue.id, name: venue.name }).from(venue)
      .where(eq(venue.workspaceId, actor.workspaceId))
      .orderBy(asc(venue.name)),
    db.select({ venueId: venueVersion.venueId, geometry: venueVersion.geometry, createdAt: venueVersion.createdAt })
      .from(venueVersion)
      .where(eq(venueVersion.workspaceId, actor.workspaceId))
      .orderBy(desc(venueVersion.createdAt)),
    db.select().from(venueFinancialConditions)
      .where(eq(venueFinancialConditions.workspaceId, actor.workspaceId)),
    db.select({ id: production.id, name: production.name }).from(production)
      .where(eq(production.workspaceId, actor.workspaceId))
      .orderBy(asc(production.name)),
    db.select().from(productionRoyaltyTerms)
      .where(eq(productionRoyaltyTerms.workspaceId, actor.workspaceId)),
    db.select().from(gastspielScenario)
      .where(eq(gastspielScenario.workspaceId, actor.workspaceId))
      .orderBy(desc(gastspielScenario.updatedAt)),
  ]);

  const latestGeomSeats = new Map<string, number | null>();
  for (const v of versionRows) {
    if (!latestGeomSeats.has(v.venueId)) {
      latestGeomSeats.set(v.venueId, v.geometry?.maxSeats ?? null);
    }
  }
  const condMap = new Map(condRows.map(r => [r.venueId, r]));
  const royaltyMap = new Map(royaltyRows.map(r => [r.productionId, r]));
  const prodNameMap = new Map(prodRows.map(p => [p.id, p.name]));

  const venues: VenueFinancialConditions[] = venueRows.map(v => {
    const geomSeats = latestGeomSeats.get(v.id) ?? null;
    const saved = condMap.get(v.id);
    const maxSeatsOverride = saved?.maxSeatsOverride ?? null;
    return {
      venueId: v.id,
      venueName: v.name,
      geometryMaxSeats: geomSeats,
      maxSeatsOverride,
      effectiveMaxSeats: maxSeatsOverride ?? geomSeats,
      configured: Boolean(saved),
      terms: saved ? venueTermsSnapshotSchema.parse(saved.terms) : defaultVenueTerms(),
      notes: saved?.notes ?? '',
      updatedAt: saved?.updatedAt.toISOString() ?? null,
    };
  });

  const productions: ProductionRoyaltyTerms[] = prodRows.map(p => {
    const saved = royaltyMap.get(p.id);
    return {
      productionId: p.id,
      productionName: p.name,
      configured: Boolean(saved),
      royalty: saved ? royaltyTermsSnapshotSchema.parse(saved.royalty) : defaultRoyalty(),
      notes: saved?.notes ?? '',
      updatedAt: saved?.updatedAt.toISOString() ?? null,
    };
  });

  const scenarios: GastspielScenario[] = scenarioRows.map(s => {
    const terms = venueTermsSnapshotSchema.parse(s.terms);
    const royalty = royaltyTermsSnapshotSchema.parse(s.royalty);
    const evaluation = evaluateGastspiel({
      performancesCount: s.performancesCount,
      rentalDays: s.rentalDays,
      maxSeats: s.maxSeats,
      complimentarySeatsPerShow: s.complimentarySeatsPerShow,
      expectedPaidPerShow: s.expectedPaidPerShow,
      ticketPriceCents: s.ticketPriceCents,
      terms,
      royalty,
      transportCents: s.transportCents,
      extraCostsCents: s.extraCostsCents,
    });
    return {
      id: s.id,
      productionId: s.productionId,
      productionName: prodNameMap.get(s.productionId) ?? null,
      venueId: s.venueId,
      venueName: s.venueName,
      title: s.title,
      status: s.status,
      performancesCount: s.performancesCount,
      rentalDays: s.rentalDays,
      maxSeats: s.maxSeats,
      complimentarySeatsPerShow: s.complimentarySeatsPerShow,
      expectedPaidPerShow: s.expectedPaidPerShow,
      ticketPriceCents: s.ticketPriceCents,
      terms,
      royalty,
      transportCents: s.transportCents,
      extraCostsCents: s.extraCostsCents,
      notes: s.notes,
      evaluation,
      updatedAt: s.updatedAt.toISOString(),
    };
  });

  return { venues, productions, scenarios };
}

export async function upsertVenueFinancialConditions(
  db: Database,
  actor: FinanceActor,
  venueId: string,
  input: UpsertVenueFinancialConditionsBody,
  now: Date,
): Promise<VenueFinancialConditions> {
  await requireGastspielWrite(db, actor);

  const [v] = await db.select({ id: venue.id, name: venue.name }).from(venue)
    .where(and(eq(venue.workspaceId, actor.workspaceId), eq(venue.id, venueId)));
  if (!v) throw new GroupFinanceError(404, 'Spielstätte nicht gefunden.');

  const [latestVer] = await db.select({ geometry: venueVersion.geometry }).from(venueVersion)
    .where(and(eq(venueVersion.workspaceId, actor.workspaceId), eq(venueVersion.venueId, venueId)))
    .orderBy(desc(venueVersion.createdAt))
    .limit(1);
  const geometryMaxSeats = latestVer?.geometry?.maxSeats ?? null;

  const terms = venueTermsSnapshotSchema.parse({
    ticketOwner: input.ticketOwner,
    rentCents: input.rentCents,
    rentBasis: input.rentBasis,
    shareBps: input.shareBps,
    guaranteeCents: input.guaranteeCents,
    hostFeeCents: input.hostFeeCents,
    perTicketCents: input.perTicketCents,
    hourlyCents: input.hourlyCents,
    hours: input.hours,
  });
  const maxSeatsOverride = input.maxSeatsOverride ?? null;
  const notes = input.notes ?? '';

  await db.transaction(async tx => {
    await tx.insert(venueFinancialConditions).values({
      workspaceId: actor.workspaceId,
      venueId,
      maxSeatsOverride,
      terms,
      notes,
      updatedByUserId: actor.userId,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: [venueFinancialConditions.workspaceId, venueFinancialConditions.venueId],
      set: { maxSeatsOverride, terms, notes, updatedByUserId: actor.userId, updatedAt: now },
    });

    await appendFinanceAudit(tx, actor, {
      action: 'gastspiel.venue_conditions_updated',
      entityType: 'venue_conditions',
      entityId: venueId,
      summary: `Konditionen für ${v.name} aktualisiert (Miete ${(terms.rentCents / 100).toFixed(2)} €/${terms.rentBasis}, Anteil ${(terms.shareBps / 100).toFixed(1)}%)`,
      details: { venueName: v.name, maxSeatsOverride, terms },
    }, now);
  });

  return {
    venueId,
    venueName: v.name,
    geometryMaxSeats,
    maxSeatsOverride,
    effectiveMaxSeats: maxSeatsOverride ?? geometryMaxSeats,
    configured: true,
    terms,
    notes,
    updatedAt: now.toISOString(),
  };
}

export async function upsertProductionRoyaltyTerms(
  db: Database,
  actor: FinanceActor,
  productionId: string,
  input: UpsertProductionRoyaltyBody,
  now: Date,
): Promise<ProductionRoyaltyTerms> {
  await requireGastspielWrite(db, actor);

  const [prod] = await db.select({ id: production.id, name: production.name }).from(production)
    .where(and(eq(production.workspaceId, actor.workspaceId), eq(production.id, productionId)));
  if (!prod) throw new GroupFinanceError(404, 'Produktion nicht gefunden.');

  const royalty = royaltyTermsSnapshotSchema.parse({
    rightsHolder: input.rightsHolder,
    royaltyBps: input.royaltyBps,
    minPerPerformanceCents: input.minPerPerformanceCents,
    basis: input.basis,
  });
  const notes = input.notes ?? '';

  await db.transaction(async tx => {
    await tx.insert(productionRoyaltyTerms).values({
      workspaceId: actor.workspaceId,
      productionId,
      royalty,
      notes,
      updatedByUserId: actor.userId,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: [productionRoyaltyTerms.workspaceId, productionRoyaltyTerms.productionId],
      set: { royalty, notes, updatedByUserId: actor.userId, updatedAt: now },
    });

    await appendFinanceAudit(tx, actor, {
      action: 'gastspiel.royalties_updated',
      entityType: 'production_royalty',
      entityId: productionId,
      summary: `Aufführungsrechte für ${prod.name}: ${(royalty.royaltyBps / 100).toFixed(1)}%, mind. ${(royalty.minPerPerformanceCents / 100).toFixed(2)} €/Vorstellung`,
      details: { productionName: prod.name, royalty },
    }, now);
  });

  return {
    productionId,
    productionName: prod.name,
    configured: true,
    royalty,
    notes,
    updatedAt: now.toISOString(),
  };
}

export async function upsertGastspielScenario(
  db: Database,
  actor: FinanceActor,
  input: UpsertGastspielScenarioBody,
  now: Date,
): Promise<GastspielScenario> {
  await requireGastspielWrite(db, actor);

  const [prod] = await db.select({ id: production.id, name: production.name }).from(production)
    .where(and(eq(production.workspaceId, actor.workspaceId), eq(production.id, input.productionId)));
  if (!prod) throw new GroupFinanceError(404, 'Produktion nicht gefunden.');

  if (input.venueId) {
    const [v] = await db.select({ id: venue.id }).from(venue)
      .where(and(eq(venue.workspaceId, actor.workspaceId), eq(venue.id, input.venueId)));
    if (!v) throw new GroupFinanceError(404, 'Spielstätte nicht gefunden.');
  }

  const id = input.id ?? crypto.randomUUID();
  const rentalDays = input.rentalDays ?? input.performancesCount;
  const terms = venueTermsSnapshotSchema.parse(input.terms);
  const royalty = royaltyTermsSnapshotSchema.parse(input.royalty);
  const notes = input.notes ?? '';

  const evaluation = evaluateGastspiel({
    performancesCount: input.performancesCount,
    rentalDays,
    maxSeats: input.maxSeats,
    complimentarySeatsPerShow: input.complimentarySeatsPerShow,
    expectedPaidPerShow: input.expectedPaidPerShow,
    ticketPriceCents: input.ticketPriceCents,
    terms,
    royalty,
    transportCents: input.transportCents,
    extraCostsCents: input.extraCostsCents,
  });

  await db.transaction(async tx => {
    const [existing] = input.id
      ? await tx.select({ id: gastspielScenario.id }).from(gastspielScenario)
        .where(and(eq(gastspielScenario.workspaceId, actor.workspaceId), eq(gastspielScenario.id, input.id)))
      : [];
    if (input.id && !existing) {
      throw new GroupFinanceError(404, 'Gastspiel-Kalkulation nicht gefunden.');
    }

    const row = {
      productionId: input.productionId,
      venueId: input.venueId ?? null,
      venueName: input.venueName,
      title: input.title,
      status: input.status,
      performancesCount: input.performancesCount,
      rentalDays,
      maxSeats: input.maxSeats,
      complimentarySeatsPerShow: input.complimentarySeatsPerShow,
      expectedPaidPerShow: input.expectedPaidPerShow,
      ticketPriceCents: input.ticketPriceCents,
      terms,
      royalty,
      transportCents: input.transportCents,
      extraCostsCents: input.extraCostsCents,
      notes,
      updatedByUserId: actor.userId,
      updatedAt: now,
    };

    if (existing) {
      await tx.update(gastspielScenario).set(row)
        .where(and(eq(gastspielScenario.workspaceId, actor.workspaceId), eq(gastspielScenario.id, id)));
    } else {
      await tx.insert(gastspielScenario).values({ id, workspaceId: actor.workspaceId, ...row, createdAt: now });
    }

    await appendFinanceAudit(tx, actor, {
      action: existing ? 'gastspiel.scenario_updated' : 'gastspiel.scenario_created',
      entityType: 'gastspiel_scenario',
      entityId: id,
      summary: `Gastspiel „${input.title}“ (${input.venueName}): erwartet ${(evaluation.expected.netCents / 100).toFixed(2)} €, Break-even ${evaluation.breakEvenPaidPerShow ?? 'n/a'} Plätze`,
      details: {
        productionName: prod.name,
        venueName: input.venueName,
        status: input.status,
        expectedNetCents: evaluation.expected.netCents,
        breakEvenPaidPerShow: evaluation.breakEvenPaidPerShow,
        verdict: evaluation.verdict,
      },
    }, now);
  });

  return {
    id,
    productionId: input.productionId,
    productionName: prod.name,
    venueId: input.venueId ?? null,
    venueName: input.venueName,
    title: input.title,
    status: input.status,
    performancesCount: input.performancesCount,
    rentalDays,
    maxSeats: input.maxSeats,
    complimentarySeatsPerShow: input.complimentarySeatsPerShow,
    expectedPaidPerShow: input.expectedPaidPerShow,
    ticketPriceCents: input.ticketPriceCents,
    terms,
    royalty,
    transportCents: input.transportCents,
    extraCostsCents: input.extraCostsCents,
    notes,
    evaluation,
    updatedAt: now.toISOString(),
  };
}

export async function deleteGastspielScenario(
  db: Database,
  actor: FinanceActor,
  scenarioId: string,
  now: Date,
): Promise<void> {
  await requireGastspielWrite(db, actor);

  await db.transaction(async tx => {
    const [existing] = await tx.select({ id: gastspielScenario.id, title: gastspielScenario.title, venueName: gastspielScenario.venueName })
      .from(gastspielScenario)
      .where(and(eq(gastspielScenario.workspaceId, actor.workspaceId), eq(gastspielScenario.id, scenarioId)));
    if (!existing) throw new GroupFinanceError(404, 'Gastspiel-Kalkulation nicht gefunden.');

    await tx.delete(gastspielScenario)
      .where(and(eq(gastspielScenario.workspaceId, actor.workspaceId), eq(gastspielScenario.id, scenarioId)));

    await appendFinanceAudit(tx, actor, {
      action: 'gastspiel.scenario_deleted',
      entityType: 'gastspiel_scenario',
      entityId: scenarioId,
      summary: `Gastspiel-Kalkulation gelöscht: „${existing.title}“ (${existing.venueName})`,
      details: { title: existing.title, venueName: existing.venueName },
    }, now);
  });
}
