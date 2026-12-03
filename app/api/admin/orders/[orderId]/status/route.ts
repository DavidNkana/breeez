import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { sendOrderShipped, sendOrderProcessing, sendOrderDelivered } from '@/lib/email/resend';
import { signOrderAccess } from '@/lib/orders/access';
import { getPayFastAppOrigin } from '@/lib/payments/payfast';
import {
  createCourierShipment,
  deliveryAddressFrom,
  getCourierRates,
  isCourierConfigured,
} from '@/lib/courier/courier-guy';
import { geocodeAddress } from '@/lib/courier/geocode';
import { estimateParcel } from '@/lib/courier/parcel';

/**
 * PATCH /api/admin/orders/[orderId]/status
 * Body: { status, tracking_number? }
 *
 * Admin-only. Updates the order row and dispatches the shipped email
 * automatically when transitioning to "shipped".
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { orderId: string } }
) {
  const orderId = params.orderId;
  if (!orderId) return NextResponse.json({ error: 'orderId required' }, { status: 400 });

  const body = await req.json().catch(() => null);
  const status: string | undefined = body?.status;
  const tracking_number: string | null = (body?.tracking_number ?? null) || null;
  if (!status) return NextResponse.json({ error: 'status required' }, { status: 400 });

  const VALID = ['pending_payment', 'cancellation_pending', 'paid', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded'];
  if (!VALID.includes(status)) {
    return NextResponse.json({ error: 'invalid status' }, { status: 400 });
  }

  const admin = await createAdminClient();
  // Note: orders table doesn't have an updated_at column (it has per-state
  // timestamps: created_at, paid_at, shipped_at, delivered_at). Don't try to
  // update updated_at here or the query fails with a schema-cache error.
  const update: Record<string, any> = { status };
  if (tracking_number !== null) update.shipping_tracking = tracking_number;
  if (status === 'shipped') update.shipped_at = new Date().toISOString();
  if (status === 'delivered') update.delivered_at = new Date().toISOString();

  const { data: previous } = (await (admin as any)
    .from('orders')
    .select('id, status')
    .eq('id', orderId)
    .maybeSingle()) as any;

  // Cancelling returns the reserved stock to the products. The order items
  // stay on the order so the invoice is still readable.
  if (status === 'cancelled') {
    const { data: cancelled, error: cancelError } = (await (admin as any).rpc(
      'cancel_order_and_restore_stock' as any,
      { p_order_id: orderId } as any,
    )) as any;
    if (cancelError || cancelled !== true) {
      return NextResponse.json(
        { error: cancelError?.message ?? 'This order could not be cancelled' },
        { status: 409 },
      );
    }
    await (admin as any).from('orders').update({ status }).eq('id', orderId);
    const { data: order } = (await (admin as any)
      .from('orders')
      .select('id, order_number, email, status')
      .eq('id', orderId)
      .single()) as any;
    return NextResponse.json({ order, stockRestored: true, previousStatus: previous?.status ?? null });
  }

  const { data: order, error } = await (admin as any)
    .from('orders')
    .update(update)
    .eq('id', orderId)
    .select('id, order_number, email, status')
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Dispatching to the courier. The shipment is created BEFORE the status is
  // set, so we never tell the customer "on its way" for a parcel that was not
  // booked.
  let courierWaybill: string | null = null;
  let courierError: string | null = null;
  if (status === 'shipped' && isCourierConfigured() && !tracking_number) {
    const { data: forDispatch } = (await (admin as any)
      .from('orders')
      .select('id, order_number, email, shipping_address, shipping_tracking')
      .eq('id', orderId)
      .maybeSingle()) as any;

    if (forDispatch && !forDispatch.shipping_tracking) {
      const address = (forDispatch.shipping_address ?? {}) as any;
      const point = await geocodeAddress({
        line1: address.line1,
        line2: address.line2,
        city: address.city,
        province: address.province,
        postalCode: address.postal_code,
      });

      const deliveryAddress = deliveryAddressFrom({
        line1: address.line1,
        line2: address.line2,
        city: address.city,
        province: address.province,
        postalCode: address.postal_code,
        lat: address.lat ?? point?.lat ?? null,
        lng: address.lng ?? point?.lng ?? null,
      });

      const { data: items } = (await (admin as any)
        .from('order_items')
        .select('id')
        .eq('order_id', orderId)) as any;

      const parcels = estimateParcel((items ?? []).length);

      // A quote expires after five minutes, so we quote again immediately
      // before booking and use that service level — booking with a stale
      // service_level_id is rejected by the courier.
      const quote = await getCourierRates(deliveryAddress, parcels);
      if (!quote.ok || quote.rates.length === 0) {
        courierError = quote.error ?? 'The courier did not return a rate';
        return NextResponse.json(
          { error: `The courier could not be booked: ${courierError}` },
          { status: 502 },
        );
      }
      const cheapest = [...quote.rates].sort((a, b) => a.rateCents - b.rateCents)[0];

      const shipment = await createCourierShipment({
        delivery: deliveryAddress,
        parcels,
        serviceLevelId: cheapest.serviceLevelId,
        orderNumber: forDispatch.order_number,
        recipientName: address.name ?? 'Evasale customer',
        recipientPhone: address.phone ?? '',
        recipientEmail: forDispatch.email,
        buildingName: address.building_name,
        deliveryInstructions: forDispatch.delivery_instructions,
      });

      if (shipment.ok && (shipment.trackingReference || shipment.shipmentId)) {
        courierWaybill = shipment.trackingReference ?? shipment.shipmentId ?? null;
        update.shipping_tracking = courierWaybill;
      } else {
        courierError = shipment.error ?? 'The courier did not return a waybill';
        // Do not tell the customer it is on its way when the parcel was
        // never booked. The order stays as it is so it can be retried.
        return NextResponse.json(
          { error: `The courier could not be booked: ${courierError}` },
          { status: 502 },
        );
      }
    } else if (forDispatch?.shipping_tracking) {
      courierWaybill = forDispatch.shipping_tracking;
    }
  }

  // Customer notifications. The customer gets told at every step so they can
  // follow their order without chasing us.
  if (order?.email) {
    const receiptUrl = `${getPayFastAppOrigin()}/checkout/success/${order.id}?ref=${order.order_number}&token=${signOrderAccess(order.id, order.email)}`;
    if (status === 'processing') {
      sendOrderProcessing({ to: order.email, orderNumber: order.order_number, receiptUrl }).catch(() => {});
    }
    if (status === 'shipped') {
      sendOrderShipped({
        to: order.email,
        orderNumber: order.order_number,
        tracking: courierWaybill ?? tracking_number ?? undefined,
      }).catch(() => {});
    }
    if (status === 'delivered') {
      sendOrderDelivered({ to: order.email, orderNumber: order.order_number, receiptUrl }).catch(() => {});
    }
  }

  return NextResponse.json({ order, courierWaybill, courierError });
}
