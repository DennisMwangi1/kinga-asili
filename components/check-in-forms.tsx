'use client';
import { useState } from 'react';
import { type Order, type Product } from '@/lib/domain';
import { addDays, checkInDays, orderShots } from '@/lib/check-ins';

/** Delivery date plus a check-in date that follows it until staff choose their own. */
export function DeliverFields({ order, products, today }: { order: Order; products: Product[]; today: string }) {
    const shots = orderShots(order.lines, products), days = checkInDays(shots);
    const [delivered, setDelivered] = useState(today), [checkIn, setCheckIn] = useState(addDays(today, days)), [edited, setEdited] = useState(false);
    return <>
        <p className="form-help">{order.customer_name} · {order.lines.reduce((n, l) => n + l.quantity, 0)} bottles · about {shots} {shots === 1 ? 'shot' : 'shots'}</p>
        <div className="form-grid">
            <label>Delivered on<input name="delivered_on" type="date" required max={today} value={delivered} onChange={e => { setDelivered(e.target.value); if (!edited && e.target.value) setCheckIn(addDays(e.target.value, days)); }}/></label>
            <label>Check in on<input name="check_in_date" type="date" required min={delivered} value={checkIn} onChange={e => { setCheckIn(e.target.value); setEdited(true); }}/></label>
        </div>
        <p className="form-help">Suggested: {days} {days === 1 ? 'day' : 'days'} after delivery, when about 60% of the shots should be used. Change it if the household shares the bottles.</p>
    </>;
}

const outcomes = [
    ['restock', 'Wants to restock', 'Opens a new order with the same items.'],
    ['not_yet', 'Not yet', 'Close this check-in. Their next order starts a new one.'],
    ['reschedule', "Couldn't reach them / try later", 'Keep it open and move it to another day.'],
] as const;

export function CheckInFields({ order, today }: { order: Order; today: string }) {
    const [outcome, setOutcome] = useState<string>('restock');
    return <>
        <p className="form-help">{order.customer_name} · {order.delivered_on ? 'delivered ' + new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Nairobi' }).format(new Date(order.delivered_on + 'T12:00:00+03:00')) : 'delivery date not recorded'}</p>
        <fieldset className="check-in-outcomes"><legend>How did it go?</legend>
            {outcomes.map(([id, label, help]) => <label className="check" key={id}><input type="radio" name="outcome" value={id} checked={outcome === id} onChange={() => setOutcome(id)}/><span><strong>{label}</strong><small>{help}</small></span></label>)}
        </fieldset>
        {outcome === 'reschedule' && <label>Check in again on<input name="next_date" type="date" required min={today} defaultValue={addDays(today, 1)}/></label>}
        <label>Note (optional)<textarea name="note" rows={3} maxLength={1000} defaultValue={order.check_in_note || ''} placeholder="How they're finding it, what they'd like next…"/></label>
    </>;
}
