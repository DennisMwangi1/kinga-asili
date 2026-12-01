import type {Order, OrderLine, Product} from './domain';
/** One shot is 60 ml: 60 ml = 1, 120 ml = 2, 450 ml = 7. Keep in step with kinga_check_in_days (migration 010). */
export const SHOT_ML = 60;
/** Check in once about this share of the shots should be used, at one shot a day. */
export const CHECK_IN_SHARE = 0.6;
export type CheckInState = 'none' | 'overdue' | 'today' | 'upcoming' | 'done';

export function orderShots(lines: OrderLine[], products: Pick<Product, 'id' | 'volume_ml'>[]) {
    return lines.reduce((sum, line) => sum + line.quantity * Math.floor((products.find(p => p.id === line.product_id)?.volume_ml || 0) / SHOT_ML), 0);
}
export const checkInDays = (shots: number) => Math.max(1, Math.round(shots * CHECK_IN_SHARE));
/** Add whole days to a YYYY-MM-DD date without timezone drift. */
export function addDays(date: string, days: number) {
    const d = new Date(date + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}
export function suggestedCheckIn(lines: OrderLine[], products: Pick<Product, 'id' | 'volume_ml'>[], deliveredOn: string) {
    return addDays(deliveredOn, checkInDays(orderShots(lines, products)));
}
export function checkInState(order: Pick<Order, 'status' | 'check_in_date' | 'checked_in_at'>, today: string): CheckInState {
    if (order.status !== 'delivered' || !order.check_in_date) return 'none';
    if (order.checked_in_at) return 'done';
    return order.check_in_date < today ? 'overdue' : order.check_in_date === today ? 'today' : 'upcoming';
}
/** Open check-ins, most urgent first. */
export function dueCheckIns(orders: Order[], today: string, horizonDays = 0) {
    const until = addDays(today, horizonDays);
    return orders.filter(o => { const state = checkInState(o, today); return state !== 'none' && state !== 'done' && String(o.check_in_date) <= until; })
        .sort((a, b) => String(a.check_in_date).localeCompare(String(b.check_in_date)));
}
/** A short, friendly WhatsApp opener for the check-in. */
export function checkInMessage(order: Pick<Order, 'customer_name'>) {
    const first = order.customer_name.trim().split(/\s+/)[0] || 'there';
    return `Hi ${first}, it's Kinga Asili. How are you finding your shots so far? Would you like us to restock you before you run out?`;
}
export function whatsappLink(phone: string, text?: string) {
    return 'https://wa.me/' + phone.replace(/\D/g, '').replace(/^0/, '254') + (text ? '?text=' + encodeURIComponent(text) : '');
}
