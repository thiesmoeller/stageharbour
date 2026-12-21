import { useLocale } from '../i18n.js';
import { useEffect, useState, type FormEvent } from 'react';
import type { Me } from '../../shared/contracts.js';
import { createVenueSchema, duplicateVenueSchema, renameVenueSchema, venueListSchema, venueRecordSchema, type VenueRecord } from '../../shared/venueLibrary.js';
import { ApiError, request } from '../api.js';
import { askConfirm } from '../ConfirmDialog.js';
import { VenuePanel } from './VenuePanel.js';
import { PlanPreview } from './PlanPreview.js';
import { can } from '../../shared/permissions.js';
import { useEditingLease } from './useEditingLease.js';
import { writeWorkspaceLocation } from '../workspaceRoutes.js';

export function Venues({ me, onDirty, venueId, workbench = false }: { me: Me; onDirty: (dirty: boolean) => void; venueId?: string; workbench?: boolean }) {
  const { t, locale } = useLocale();
  const [venues, setVenues] = useState<ReturnType<typeof venueListSchema.parse>>([]);
  const [opened, setOpened] = useState<VenueRecord>();
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState<string>();
  const [duplicatingId, setDuplicatingId] = useState<string>();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [documentError, setDocumentError] = useState('');
  const [openAttempt, setOpenAttempt] = useState(0);
  const currentVenue = opened?.id === venueId ? opened : undefined;
  const readOnly = !can(me.workspace.role, 'venues');
  const base = `/api/workspaces/${me.workspace.id}/venues`;
  const lease = useEditingLease(`${base}/${currentVenue?.id ?? ''}`, !!currentVenue && !readOnly);
  useEffect(() => { if (currentVenue && !readOnly) void lease.acquire(); }, [currentVenue?.id, readOnly]);
  useEffect(() => {
    let active = true;
    setBusy(true); setError('');
    request(base).then(data => { if (active) setVenues(venueListSchema.parse(data)); })
      .catch(() => { if (active) setError(t("Could not load venues.", "Spielstätten konnten nicht geladen werden.")); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [base, attempt]);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  function navigate(id?: string) {
    writeWorkspaceLocation({ section: 'venues', venueId: id, ...(workbench ? { workbench: true } : {}) });
  }
  function closeOpened() {
    setDirty(false);
    navigate();
  }
  useEffect(() => {
    let active = true;
    setDocumentError('');
    if (!venueId) {
      setOpened(undefined);
      setAttempt(value => value + 1);
    } else {
      request(`${base}/${venueId}`).then(raw => {
        if (active) setOpened(venueRecordSchema.parse(raw));
      }).catch(() => {
        if (active) setDocumentError(t("Could not open the venue.", "Die Spielstätte konnte nicht geöffnet werden."));
      });
    }
    return () => { active = false; };
  }, [base, venueId, openAttempt]);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const parsed = createVenueSchema.safeParse({ name: data.get('name'), width: Number(data.get('width')), depth: Number(data.get('depth')) });
    if (!parsed.success) { setError(t("Enter a name and valid dimensions.", "Bitte geben Sie einen Namen und gültige Maße ein.")); return; }
    setBusy(true); setError('');
    try {
      const created = venueRecordSchema.parse(await request(base, parsed.data));
      setCreating(false);
      navigate(created.id);
    }
    catch { setError(t("Could not create the venue.", "Die Spielstätte konnte nicht angelegt werden.")); }
    finally { setBusy(false); }
  }
  async function rename(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const parsed = renameVenueSchema.safeParse({ name: data.get('name') });
    if (!parsed.success) { setError(t("Enter a valid name.", "Bitte geben Sie einen gültigen Namen ein.")); return; }
    setBusy(true); setError('');
    try {
      const result = venueRecordSchema.parse(await request(`${base}/${id}`, parsed.data, 'PATCH'));
      setVenues(current => current.map(item => item.id === id ? { ...item, name: result.name, venueVersionId: result.venueVersionId } : item).sort((a, b) => a.name.localeCompare(b.name, locale)));
      setOpened(current => current?.id === id ? { ...current, name: result.name, venueVersionId: result.venueVersionId } : current);
      setRenamingId(undefined);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t("Could not rename the venue.", "Die Spielstätte konnte nicht umbenannt werden."));
    } finally { setBusy(false); }
  }
  async function duplicate(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const parsed = duplicateVenueSchema.safeParse({ name: data.get('name') });
    if (!parsed.success || !parsed.data.name) { setError(t("Enter a valid name.", "Bitte geben Sie einen gültigen Namen ein.")); return; }
    setBusy(true); setError('');
    try {
      const created = venueRecordSchema.parse(await request(`${base}/${id}/duplicate`, parsed.data, 'POST'));
      setDuplicatingId(undefined);
      navigate(created.id);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t("Could not copy the venue.", "Die Spielstätte konnte nicht kopiert werden."));
    } finally { setBusy(false); }
  }
  async function remove(id: string, name: string) {
    if (!await askConfirm({
      title: t("Delete venue?", "Spielstätte löschen?"),
      message: `Spielstätte „${name}“ wirklich löschen? Nur möglich, wenn keine Produktion sie mehr verwendet.`,
      confirmLabel: t("Delete venue", "Spielstätte löschen"),
      danger: true,
    })) return;
    setBusy(true); setError('');
    try { await request(`${base}/${id}`, undefined, 'DELETE'); setAttempt(value => value + 1); }
    catch (caught) { setError(caught instanceof ApiError ? caught.message : t("Could not delete the venue.", "Die Spielstätte konnte nicht gelöscht werden.")); setBusy(false); }
  }
  if (currentVenue) return <section className="editor venue-workspace" aria-label={t("Edit venue independently", "Spielstätte unabhängig bearbeiten")}>
    {!readOnly && !lease.holding && <p className="lease-banner" role="status">{lease.message || 'Bearbeitung wird angefordert …'} <button type="button" className="quiet" onClick={() => void lease.acquire()}>{t("Request editing again", "Bearbeitung erneut anfordern")}</button></p>}
    <VenuePanel workbench={workbench} onClose={closeOpened} closeDisabled={dirty} key={currentVenue.id} workspaceId={me.workspace.id} venue={currentVenue.venue} venueId={currentVenue.id} venueVersionId={currentVenue.venueVersionId} venueName={currentVenue.name}
      readOnly={readOnly || !lease.holding} onDirty={setDirty}
      onVenueRenamed={({ name, venueVersionId }) => setOpened(current => current ? { ...current, name, venueVersionId } : current)}
      onPublish={async geometry => {
        const result = venueRecordSchema.parse(await request(`${base}/${currentVenue.id}`, { venueVersionId: currentVenue.venueVersionId, venue: geometry }, 'PUT'));
        setOpened(current => current?.id === result.id ? result : current);
      }} />
  </section>;
  if (venueId) return <section className="plans">
    {documentError ? <>
      <p className="error" role="alert">{documentError}</p>
      <button type="button" onClick={() => setOpenAttempt(value => value + 1)}>{t("Try again", "Erneut versuchen")}</button>
      <button type="button" className="quiet" onClick={closeOpened}>{t("Back to venues", "Zur Spielstättenübersicht")}</button>
    </> : <p role="status">{t("Loading venue…", "Spielstätte wird geladen …")}</p>}
  </section>;
  return <section className="plans venue-library" aria-label={t("Venues and stages", "Spielstätten und Bühnen")}>
    <div className="section-heading"><div><h2>{t("Venues & stages", "Spielstätten & Bühnen")}</h2><p className="muted">{t("Set up rooms once and reuse them across productions.", "Räume einmal anlegen. Für viele Produktionen verwenden.")}</p></div>
      {!readOnly && <button disabled={busy || creating} onClick={() => setCreating(true)}>{t("New venue", "Neue Spielstätte")}</button>}</div>
    {error && <p className="error" role="alert">{error} <button className="quiet" onClick={() => setAttempt(value => value + 1)}>{t("Try again", "Erneut versuchen")}</button></p>}
    {creating && <form className="create-plan" onSubmit={event => void create(event)}><fieldset disabled={busy}>
      <h3>{t("Create a venue", "Eine Spielstätte anlegen")}</h3><label htmlFor="new-venue-name">{t("Venue name", "Name der Spielstätte")}</label><input id="new-venue-name" name="name" required maxLength={120} />
      <div className="numeric-fields"><label>{t("Width (mm)", "Breite (mm)")}<input name="width" type="number" required min="1" max="100000" defaultValue="8000" /></label><label>{t("Depth (mm)", "Tiefe (mm)")}<input name="depth" type="number" required min="1" max="100000" defaultValue="6000" /></label></div>
      <p className="muted">{t("Start with a rectangle. You can edit the outline, platforms, stairs and fixed features later.", "Starten Sie mit einem Rechteck. Umriss, Podeste, Treppen und feste Einrichtungen bearbeiten Sie anschließend.")}</p>
      <div className="form-actions"><button>{t("Create venue", "Spielstätte anlegen")}</button><button type="button" className="quiet" onClick={() => setCreating(false)}>{t("Cancel", "Abbrechen")}</button></div>
    </fieldset></form>}
    {busy && <p role="status">{t("Loading venues…", "Spielstätten werden geladen …")}</p>}
    {!busy && !error && !venues.length && <p className="muted">{t("No venues yet. A venue is independent of any production or stage layout.", "Noch keine Spielstätten vorhanden. Eine Spielstätte ist unabhängig von einer Produktion oder einem Bühnenbild.")}</p>}
    <div className="venue-cards">{venues.map(item => <div className="venue-card-wrap" key={item.id}>
      <button className="venue-card quiet" disabled={busy} onClick={() => navigate(item.id)}>
        <span className="venue-card-art" aria-hidden="true">
          <PlanPreview
            preview={item.preview ?? { width: item.width, depth: item.depth, walls: [], platforms: [] }}
            label={`Grundriss ${item.name}`}
          />
        </span>
        <span className="venue-card-copy">
          <strong>{item.name}</strong>
          <span>{(item.width / 1000).toLocaleString(locale)} × {(item.depth / 1000).toLocaleString(locale)} m</span>
          <span className="venue-card-action">{readOnly ? t("View venue", "Spielstätte ansehen") : t("Edit venue", "Spielstätte gestalten")} →</span>
        </span>
      </button>
      {!readOnly && renamingId === item.id && <form className="create-plan venue-rename" onSubmit={event => void rename(event, item.id)}>
        <label htmlFor={`rename-venue-${item.id}`}>{t("New name", "Neuer Name")}</label>
        <input id={`rename-venue-${item.id}`} name="name" required maxLength={120} defaultValue={item.name} autoFocus />
        <div className="form-actions">
          <button type="submit" disabled={busy}>{t("Rename", "Umbenennen")}</button>
          <button type="button" className="quiet" disabled={busy} onClick={() => setRenamingId(undefined)}>{t("Cancel", "Abbrechen")}</button>
        </div>
      </form>}
      {!readOnly && duplicatingId === item.id && <form className="create-plan venue-rename" onSubmit={event => void duplicate(event, item.id)}>
        <label htmlFor={`copy-venue-${item.id}`}>{t("Name for copy", "Name der Kopie")}</label>
        <input id={`copy-venue-${item.id}`} name="name" required maxLength={120} defaultValue={`${item.name.slice(0, 112)} (${t("Copy", "Kopie")})`} autoFocus />
        <div className="form-actions">
          <button type="submit" disabled={busy}>{t("Create copy", "Kopie anlegen")}</button>
          <button type="button" className="quiet" disabled={busy} onClick={() => setDuplicatingId(undefined)}>{t("Cancel", "Abbrechen")}</button>
        </div>
      </form>}
      {!readOnly && renamingId !== item.id && duplicatingId !== item.id && <div className="venue-card-actions">
        <button className="quiet" type="button" disabled={busy} onClick={() => { setDuplicatingId(undefined); setRenamingId(item.id); }}>{t("Rename", "Umbenennen")}</button>
        <button className="quiet" type="button" disabled={busy} onClick={() => { setRenamingId(undefined); setDuplicatingId(item.id); }}>{t("Copy", "Kopieren")}</button>
        <button className="quiet" type="button" disabled={busy} onClick={() => void remove(item.id, item.name)}>{t("Delete", "Löschen")}</button>
      </div>}
    </div>)}</div>
  </section>;
}
