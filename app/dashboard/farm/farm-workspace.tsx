'use client';

import { ClearTankPanel } from './clear-tank-panel';
import { applyFarmMortality } from '@/modules/farm/batch-display';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { CachedRecordPagination } from '@/app/dashboard/cached-record-pagination';
import { commitOfflineOperation } from '@/lib/offline/outbox';

type Tank = { id: string; name: string; type: 'tank' | 'pond'; capacityLitres: string; currentFishCount: number; status: 'active' | 'maintenance' | 'inactive'; location: string; notes: string; createdAt: string };
type Batch = { id: string; batchCode: string; species: string; sellingUnitPrice?: string; tankId?: string; tankLabel: string; producedQuantity: string; remainingQuantity: string; costingStatus: string; status: string; occurredAt: string };
type Event = { id: string; type: string; batchId: string; tankId?: string; quantity: string; reason?: string; notes: string; occurredAt: string };
type TankEvent = { id: string; tankId: string; type: string; tankName?: string; tankType?: string; capacityLitres?: string; previousStatus?: string; status?: string; location?: string; notes: string; occurredAt: string };

function localEventTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-LK', { timeZone: 'Asia/Colombo' });
}

export function FarmWorkspace({ initialTanks, initialBatches, initialEvents, initialTankEvents, userId, activity, canPrice = false, canClear = false, stockTank, activeBatchOptions, eventBatchLabels, batchPagination, tankHistoryPagination, farmEventsPagination }: { initialTanks: Tank[]; initialBatches: Batch[]; initialEvents: Event[]; initialTankEvents: TankEvent[]; userId: string; canPrice?: boolean; canClear?: boolean; stockTank?: string; activity?: 'production' | 'mortality'; activeBatchOptions?: Batch[]; eventBatchLabels?: Record<string, string>; batchPagination?: ReactNode; tankHistoryPagination?: ReactNode; farmEventsPagination?: ReactNode }) {
  const [tanks, setTanks] = useState(initialTanks);
  const [batches, setBatches] = useState(initialBatches);
  const [batchOptions, setBatchOptions] = useState(activeBatchOptions || []);
  const selectableBatches = [...new Map([...batchOptions, ...batches].map(row => [row.id, row])).values()];
  const [events, setEvents] = useState(initialEvents);
  const visibleEvents = activity ? events.filter(event => event.type === activity) : events;
  const [tankEvents, setTankEvents] = useState(initialTankEvents);
  const [kind, setKind] = useState<'farm.production' | 'farm.mortality'>('farm.production');
  const [online, setOnline] = useState(true);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [pricedBatchId, setPricedBatchId] = useState('');

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);

  async function createTank(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setBusy(true);
    setMessage('');
    try {
      const form = new FormData(event.currentTarget);
      const occurredAt = new Date().toISOString();
      const record = {
        tankId: crypto.randomUUID(), eventId: crypto.randomUUID(), divisionId: 'fish-farm',
        name: String(form.get('name') || '').trim(), type: String(form.get('type') || 'tank') as Tank['type'],
        capacityLitres: String(form.get('capacityLitres') || ''), status: 'active' as const,
        location: String(form.get('location') || '').trim(), notes: String(form.get('notes') || '').trim(),
        occurredAt, originMode: online ? 'online' as const : 'offline' as const
      };
      const tank: Tank = { id: record.tankId, name: record.name, type: record.type, capacityLitres: record.capacityLitres, currentFishCount: 0, status: 'active', location: record.location, notes: record.notes, createdAt: occurredAt };
      const history: TankEvent = { id: record.eventId, tankId: record.tankId, type: 'tank.created', tankName: record.name, tankType: record.type, capacityLitres: record.capacityLitres, status: 'active', location: record.location, notes: record.notes, occurredAt };

      if (!online) {
        await commitOfflineOperation({
          operation: { operationId: crypto.randomUUID(), createdByUserId: userId, schemaVersion: 1, kind: 'farm.tank.create', divisionId: 'fish-farm', payload: { recordId: record.tankId, record } },
          projections: [
            { collection: 'farm_tanks', id: tank.id, divisionId: 'fish-farm', serverRevision: 0, updatedAt: Date.now(), data: tank },
            { collection: 'farm_tank_events', id: history.id, divisionId: 'fish-farm', serverRevision: 0, updatedAt: Date.now(), data: history }
          ]
        });
        window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
        setMessage('Tank saved on this device. It will sync when this account is online.');
      } else {
        const response = await fetch('/api/farm/tanks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(record) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not save the tank.');
        setMessage('Farm tank saved.');
      }
      setTanks(rows => [tank, ...rows.filter(row => row.id !== tank.id)].sort((a, b) => a.name.localeCompare(b.name)));
      setTankEvents(rows => [history, ...rows].slice(0, 100));
      formElement.reset();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not save the tank.'); }
    finally { setBusy(false); }
  }

  async function updateTankStatus(tank: Tank, status: Tank['status']) {
    if (!online) { setMessage('Connect to the internet to change a tank status.'); return; }
    if (status === tank.status) return;
    setBusy(true);
    setMessage('');
    const occurredAt = new Date().toISOString();
    const eventId = crypto.randomUUID();
    try {
      const record = { tankId: tank.id, eventId, divisionId: 'fish-farm', status, occurredAt, notes: '', originMode: 'online' };
      const response = await fetch(`/api/farm/tanks/${tank.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(record) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not change tank status.');
      const history: TankEvent = { id: eventId, tankId: tank.id, type: 'tank.status_changed', tankName: tank.name, previousStatus: tank.status, status, location: tank.location, notes: '', occurredAt };
      setTanks(rows => rows.map(row => row.id === tank.id ? { ...row, status } : row));
      setTankEvents(rows => [history, ...rows].slice(0, 100));
      setMessage('Tank status updated.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not change tank status.'); }
    finally { setBusy(false); }
  }

  async function saveActivity(form: FormData) {
    setBusy(true);
    setMessage('');
    try {
      const now = new Date().toISOString();
      const activity = String(form.get('kind')) as 'farm.production' | 'farm.mortality';
      const batchForMortality = activity === 'farm.mortality' ? selectableBatches.find(row => row.id === String(form.get('batchId') || '')) : undefined;
      const sellingUnitPrice = canPrice && online ? String(form.get('sellingUnitPrice') || '').trim() : '';
      const record = activity === 'farm.production' ? {
        ...(sellingUnitPrice !== '' ? { sellingUnitPrice } : {}),
        batchId: crypto.randomUUID(), divisionId: 'fish-farm', batchCode: String(form.get('batchCode') || '').trim(), species: String(form.get('species') || '').trim(), tankId: String(form.get('tankId') || ''), tankLabel: '', quantity: String(form.get('quantity') || ''), notes: String(form.get('notes') || '').trim(), occurredAt: now, originMode: online ? 'online' as const : 'offline' as const
      } : {
        eventId: crypto.randomUUID(), divisionId: 'fish-farm', batchId: String(form.get('batchId') || ''), ...(batchForMortality?.tankId ? { tankId: batchForMortality.tankId } : {}), quantity: String(form.get('quantity') || ''), reason: String(form.get('reason') || '').trim(), notes: String(form.get('notes') || '').trim(), occurredAt: now, originMode: online ? 'online' as const : 'offline' as const
      };
      const id = activity === 'farm.production' ? (record as { batchId: string }).batchId : (record as { eventId: string }).eventId;
      const selectedTank = activity === 'farm.production' ? tanks.find(tank => tank.id === (record as { tankId: string }).tankId) : undefined;

      if (!online) {
        const updatedAt = Date.parse(now);
        if (activity === 'farm.mortality') {
          const mortality = record as { batchId: string; quantity: string };
          const batch = batchForMortality;
          if (!batch || Number(batch.remainingQuantity) < Number(mortality.quantity)) throw new Error('The locally loaded batch does not have enough fish for this mortality record.');
          const updated = applyFarmMortality(batch, mortality.quantity);
          const relatedTank = batch.tankId ? tanks.find(tank => tank.id === batch.tankId) : undefined;
          const updatedTank = relatedTank ? { ...relatedTank, currentFishCount: Math.max(0, relatedTank.currentFishCount - Number(mortality.quantity)) } : undefined;
          const projections = [{ collection: 'fish_batches', id: updated.id, divisionId: 'fish-farm', serverRevision: 0, updatedAt, data: updated }, { collection: 'farm_events', id, divisionId: 'fish-farm', serverRevision: 0, updatedAt, data: record }, ...(updatedTank ? [{ collection: 'farm_tanks', id: updatedTank.id, divisionId: 'fish-farm', serverRevision: 0, updatedAt, data: updatedTank }] : [])];
          await commitOfflineOperation({ operation: { operationId: crypto.randomUUID(), createdByUserId: userId, schemaVersion: 1, kind: activity, divisionId: 'fish-farm', payload: { recordId: id, record } }, projections });
          if (updatedTank) setTanks(rows => rows.map(tank => tank.id === updatedTank.id ? updatedTank : tank));
          setBatches(rows => rows.map(row => row.id === updated.id ? updated : row));
        } else {
          const production = record as { batchId: string; batchCode: string; species: string; tankId: string; quantity: string };
          if (!selectedTank || selectedTank.status !== 'active') throw new Error('Choose an active tank loaded on this device.');
          const batch: Batch = { id: production.batchId, batchCode: production.batchCode, species: production.species, tankId: production.tankId, tankLabel: selectedTank.name, producedQuantity: production.quantity, remainingQuantity: production.quantity, costingStatus: 'pending-accounting-policy', status: 'active', occurredAt: now };
          const updatedTank = { ...selectedTank, currentFishCount: selectedTank.currentFishCount + Number(production.quantity) };
          await commitOfflineOperation({ operation: { operationId: crypto.randomUUID(), createdByUserId: userId, schemaVersion: 1, kind: activity, divisionId: 'fish-farm', payload: { recordId: id, record } }, projections: [{ collection: 'fish_batches', id, divisionId: 'fish-farm', serverRevision: 0, updatedAt, data: batch }, { collection: 'farm_tanks', id: updatedTank.id, divisionId: 'fish-farm', serverRevision: 0, updatedAt, data: updatedTank }] });
          setBatches(rows => [batch, ...rows]);
          setTanks(rows => rows.map(tank => tank.id === selectedTank.id ? updatedTank : tank));
        }
        window.dispatchEvent(new CustomEvent('bw-outbox-pending'));
        setMessage('Farm activity saved on this device. It will sync when this account is online.');
      } else {
        if (activity === 'farm.production' && (!selectedTank || selectedTank.status !== 'active')) throw new Error('Choose an active farm tank.');
        const response = await fetch('/api/farm/batches', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ kind: activity, record: activity === 'farm.production' && selectedTank ? { ...record, tankLabel: selectedTank.name } : record }) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not save the farm record.');
        if (activity === 'farm.production') {
          const production = record as { batchId: string; batchCode: string; species: string; tankId: string; quantity: string };
          setBatches(rows => [{ id: production.batchId, batchCode: production.batchCode, species: production.species, ...(sellingUnitPrice !== '' ? { sellingUnitPrice } : {}), tankId: production.tankId, tankLabel: selectedTank?.name || '', producedQuantity: production.quantity, remainingQuantity: production.quantity, costingStatus: 'pending-accounting-policy', status: 'active', occurredAt: now }, ...rows]);
          if (selectedTank) setTanks(rows => rows.map(tank => tank.id === selectedTank.id ? { ...tank, currentFishCount: tank.currentFishCount + Number(production.quantity) } : tank));
        } else {
          const mortality = record as { batchId: string; quantity: string };
          const batch = batchForMortality;
          setBatches(rows => rows.map(row => row.id === mortality.batchId ? applyFarmMortality(row, mortality.quantity) : row));
          setBatchOptions(rows => rows.map(row => row.id === mortality.batchId ? applyFarmMortality(row, mortality.quantity) : row));
          if (batch?.tankId) setTanks(rows => rows.map(tank => tank.id === batch.tankId ? { ...tank, currentFishCount: Math.max(0, tank.currentFishCount - Number(mortality.quantity)) } : tank));
        }
        setEvents(rows => [{ id, type: activity === 'farm.production' ? 'production' : 'mortality', batchId: activity === 'farm.production' ? id : (record as { batchId: string }).batchId, ...(typeof (record as { tankId?: string }).tankId === 'string' ? { tankId: (record as { tankId: string }).tankId } : {}), quantity: String((record as { quantity: string }).quantity), reason: (record as { reason?: string }).reason, notes: String((record as { notes: string }).notes), occurredAt: now }, ...rows]);
        setMessage('Farm record saved.');
      }
      (document.querySelector('#farm-entry') as HTMLFormElement | null)?.reset();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not save the farm record.'); }
    finally { setBusy(false); }
  }

  async function saveBatchPrice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pricedBatchId || !online || busy || !canPrice) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/farm/batches/' + encodeURIComponent(pricedBatchId) + '/price', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ sellingUnitPrice: String(form.get('nextSellingPrice') || '') })
      });
      const body = await response.json() as { sellingUnitPrice?: string; error?: string };
      if (!response.ok || body.sellingUnitPrice === undefined) throw new Error(body.error || 'Could not save the selling price.');
      const update = (row: Batch) => row.id === pricedBatchId ? { ...row, sellingUnitPrice: body.sellingUnitPrice } : row;
      setBatches(rows => rows.map(update)); setBatchOptions(rows => rows.map(update));
      setMessage('Batch selling price saved. Existing invoices and Farm stock are unchanged.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not save the selling price.'); }
    finally { setBusy(false); }
  }

  const priceBatches = [...new Map([...selectableBatches, ...batches].map(row => [row.id, row])).values()];
  const selectedPriceBatch = priceBatches.find(row => row.id === pricedBatchId);
  const activeTanks = tanks.filter(tank => tank.status === 'active');
  const batchLabel = (batchId: string) => batches.find(batch => batch.id === batchId)?.batchCode || eventBatchLabels?.[batchId] || batchId.slice(0, 8);

  return <>
    <div className="module-intro"><div className="module-icon">🐠</div><div><p className="eyebrow">FISH FARM · INFRASTRUCTURE & PRODUCTION</p><h2>Farm operations</h2><p>Manage tanks and ponds, track fish counts by assigned tank, and record immutable production and mortality events. Fish valuation remains pending an approved biological asset policy.</p></div></div>
    {message && <p role="status" className="form-message">{message}</p>}

    <section className="form-panel">
      <div className="form-panel-head"><div><h3>Add a tank or pond</h3><p>Capacity is recorded in litres as physical-volume reference data. It does not determine safe fish counts.</p></div></div>
      <form className="record-form" onSubmit={createTank}>
        <label>Name<input name="name" required minLength={2} maxLength={80} placeholder="North greenhouse tank"/></label>
        <label>Type<select name="type" defaultValue="tank"><option value="tank">Tank</option><option value="pond">Pond</option></select></label>
        <label>Volume capacity (L)<input name="capacityLitres" type="number" min="0.01" max="99999999.99" step="0.01" required/></label>
        <label>Location<input name="location" maxLength={120} placeholder="Greenhouse 1"/></label>
        <label>Notes<textarea name="notes" maxLength={500}/></label>
        <button className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Add farm tank'}</button>
      </form>
    </section>

    <CachedRecordPagination rows={tanks} label="Tanks and ponds">{pageRows => <section className="table-wrap"><h2>Tanks and ponds</h2><table><thead><tr><th>Name</th><th>Type</th><th>Capacity</th><th>Tracked fish</th><th>Location</th><th>Status</th></tr></thead><tbody>{pageRows.map(tank => <tr key={tank.id}><td>{tank.name}</td><td>{tank.type}</td><td>{tank.capacityLitres} L</td><td>{tank.currentFishCount}</td><td>{tank.location || '—'}</td><td><select aria-label={`Status for ${tank.name}`} value={tank.status} disabled={busy || !online} onChange={event => void updateTankStatus(tank, event.target.value as Tank['status'])}><option value="active">Active</option><option value="maintenance">Maintenance</option><option value="inactive" disabled={tank.currentFishCount > 0}>Inactive</option></select></td></tr>)}</tbody></table>{!tanks.length && <p className="table-empty">No tanks or ponds recorded yet. Add one before registering a new batch.</p>}</section>}</CachedRecordPagination>

    {canClear && <ClearTankPanel tanks={tanks} batches={selectableBatches} online={online} disabled={busy}/>}

    <section className="form-panel">
      <div className="form-panel-head"><div><h3>Production and mortality</h3><p>Each new production batch is assigned to an active tank. Mortality reduces its batch and tank counts together.</p></div></div>
      <form id="farm-entry" className="record-form" action={saveActivity}>
        <label>Activity<select name="kind" value={kind} onChange={event => setKind(event.target.value as typeof kind)}><option value="farm.production">Register production batch</option><option value="farm.mortality">Record mortality</option></select></label>
        {kind === 'farm.production' ? <>
          <label>Batch code<input name="batchCode" required minLength={2} maxLength={40}/></label>
          <label key="production-species">Species<input name="species" required minLength={2} maxLength={100}/></label>
          {canPrice && <label key="production-price">Selling price per fish (LKR)<input name="sellingUnitPrice" type="number" min="0" max="999999999.99" step="0.01" disabled={!online} placeholder="Optional"/></label>}
          <label>Tank / pond<select name="tankId" required defaultValue={activeTanks.some(tank => tank.id === stockTank && tank.currentFishCount === 0) ? stockTank : ""}><option value="" disabled>Choose an active tank</option>{activeTanks.map(tank => <option value={tank.id} key={tank.id}>{tank.name} · {tank.currentFishCount} tracked fish</option>)}</select></label>
        </> : <>
          <label>Batch<select name="batchId" required defaultValue=""><option value="" disabled>Choose a batch</option>{selectableBatches.filter(row => row.status === 'active' && Number(row.remainingQuantity) > 0).map(row => <option value={row.id} key={row.id}>{row.batchCode} · {row.species} · {row.remainingQuantity} available</option>)}</select></label>
          <label key="mortality-reason">Mortality reason<input name="reason" required minLength={2} maxLength={200}/></label>
        </>}
        <label>Fish count<input name="quantity" type="number" min="1" max="9999999999" required inputMode="numeric" pattern="[0-9]+"/></label>
        <label>Notes<textarea name="notes" maxLength={500}/></label>
        <button className="primary-button" disabled={busy || (kind === 'farm.production' && !activeTanks.length)}>{busy ? 'Saving…' : 'Save farm record'}</button>
        {kind === 'farm.production' && !activeTanks.length && <p className="table-empty">Add an active tank before recording farm production.</p>}
      </form>
    </section>

    {canPrice && <section className="form-panel">
      <div className="form-panel-head"><div><h3>Set batch selling price</h3><p>Price per fish used for service billing. This is not the Farm inventory cost.</p></div></div>
      <form className="record-form" onSubmit={event => void saveBatchPrice(event)}>
        <label>Batch to price<select required value={pricedBatchId} onChange={event => setPricedBatchId(event.target.value)} disabled={!online || busy}>
          <option value="">Choose a Farm batch</option>{priceBatches.map(row => <option key={row.id} value={row.id}>{row.batchCode} · {row.species}</option>)}
        </select></label>
        <label>Selling price for existing batch (LKR)<input key={pricedBatchId + ':' + (selectedPriceBatch?.sellingUnitPrice || '')} name="nextSellingPrice" type="number" min="0" max="999999999.99" step="0.01" defaultValue={selectedPriceBatch?.sellingUnitPrice || ''} required disabled={!selectedPriceBatch || !online || busy}/></label>
        <button className="primary-button" disabled={!selectedPriceBatch || !online || busy}>Save batch selling price</button>
      </form>
    </section>}
    {batchPagination !== undefined ? <><section className="table-wrap" id="fish-batches"><h2>Fish batches</h2><table><thead><tr><th>Batch</th><th>Species</th><th>Tank/pond</th><th>Produced</th><th>Remaining</th><th>Costing</th>{canPrice && <th>Selling price / fish</th>}<th>Status</th></tr></thead><tbody>{batches.map(row => <tr key={row.id}><td>{row.batchCode}</td><td>{row.species}</td><td>{row.tankId ? tanks.find(tank => tank.id === row.tankId)?.name || row.tankLabel || '—' : row.tankLabel || '—'}</td><td>{row.producedQuantity}</td><td>{row.remainingQuantity}</td><td>{row.costingStatus === 'pending-accounting-policy' ? 'Pending policy' : row.costingStatus}</td>{canPrice && <td>{row.sellingUnitPrice !== undefined ? 'LKR ' + row.sellingUnitPrice : 'Not set'}</td>}<td>{row.status}</td></tr>)}</tbody></table>{!batches.length && <p className="table-empty">No fish batches recorded yet.</p>}</section>{batchPagination}</> : <CachedRecordPagination rows={batches} label="Fish batches">{pageRows => <section className="table-wrap" id="fish-batches"><h2>Fish batches</h2><table><thead><tr><th>Batch</th><th>Species</th><th>Tank/pond</th><th>Produced</th><th>Remaining</th><th>Costing</th>{canPrice && <th>Selling price / fish</th>}<th>Status</th></tr></thead><tbody>{pageRows.map(row => <tr key={row.id}><td>{row.batchCode}</td><td>{row.species}</td><td>{row.tankId ? tanks.find(tank => tank.id === row.tankId)?.name || row.tankLabel || '—' : row.tankLabel || '—'}</td><td>{row.producedQuantity}</td><td>{row.remainingQuantity}</td><td>{row.costingStatus === 'pending-accounting-policy' ? 'Pending policy' : row.costingStatus}</td>{canPrice && <td>{row.sellingUnitPrice !== undefined ? 'LKR ' + row.sellingUnitPrice : 'Not set'}</td>}<td>{row.status}</td></tr>)}</tbody></table>{!batches.length && <p className="table-empty">No fish batches recorded yet.</p>}</section>}</CachedRecordPagination>}

    {tankHistoryPagination !== undefined ? <><section className="table-wrap" id="tank-history"><h2>Tank history</h2><table><thead><tr><th>When</th><th>Tank</th><th>Change</th><th>Status</th><th>Notes</th></tr></thead><tbody>{tankEvents.map(row => <tr key={row.id}><td>{localEventTime(row.occurredAt)}</td><td>{row.tankName || tanks.find(tank => tank.id === row.tankId)?.name || row.tankId.slice(0, 8)}</td><td>{row.type.replaceAll('.', ' ')}</td><td>{row.previousStatus ? `${row.previousStatus} → ${row.status}` : row.status || '—'}</td><td>{row.notes || '—'}</td></tr>)}</tbody></table>{!tankEvents.length && <p className="table-empty">No tank changes recorded yet.</p>}</section>{tankHistoryPagination}</> : <CachedRecordPagination rows={tankEvents} label="Tank history">{pageRows => <section className="table-wrap" id="tank-history"><h2>Tank history</h2><table><thead><tr><th>When</th><th>Tank</th><th>Change</th><th>Status</th><th>Notes</th></tr></thead><tbody>{pageRows.map(row => <tr key={row.id}><td>{localEventTime(row.occurredAt)}</td><td>{row.tankName || tanks.find(tank => tank.id === row.tankId)?.name || row.tankId.slice(0, 8)}</td><td>{row.type.replaceAll('.', ' ')}</td><td>{row.previousStatus ? `${row.previousStatus} → ${row.status}` : row.status || '—'}</td><td>{row.notes || '—'}</td></tr>)}</tbody></table>{!tankEvents.length && <p className="table-empty">No tank changes recorded yet.</p>}</section>}</CachedRecordPagination>}

    {farmEventsPagination !== undefined ? <><section className="table-wrap" id="farm-events"><h2>Recent farm events</h2><table><thead><tr><th>When</th><th>Event</th><th>Batch</th><th>Tank</th><th>Count</th><th>Reason</th></tr></thead><tbody>{visibleEvents.map(row => <tr key={row.id}><td>{localEventTime(row.occurredAt)}</td><td>{row.type === 'service-placement' ? 'Issued to aquarium service' : row.type}</td><td>{batchLabel(row.batchId)}</td><td>{row.tankId ? tanks.find(tank => tank.id === row.tankId)?.name || '—' : '—'}</td><td>{row.quantity}</td><td>{row.reason || '—'}</td></tr>)}</tbody></table>{!visibleEvents.length && <p className="table-empty">No farm events recorded yet.</p>}</section>{farmEventsPagination}</> : <CachedRecordPagination rows={visibleEvents} label="Farm events">{pageRows => <section className="table-wrap" id="farm-events"><h2>Recent farm events</h2><table><thead><tr><th>When</th><th>Event</th><th>Batch</th><th>Tank</th><th>Count</th><th>Reason</th></tr></thead><tbody>{pageRows.map(row => <tr key={row.id}><td>{localEventTime(row.occurredAt)}</td><td>{row.type === 'service-placement' ? 'Issued to aquarium service' : row.type}</td><td>{batchLabel(row.batchId)}</td><td>{row.tankId ? tanks.find(tank => tank.id === row.tankId)?.name || '—' : '—'}</td><td>{row.quantity}</td><td>{row.reason || '—'}</td></tr>)}</tbody></table>{!visibleEvents.length && <p className="table-empty">No farm events recorded yet.</p>}</section>}</CachedRecordPagination>}
  </>;
}
