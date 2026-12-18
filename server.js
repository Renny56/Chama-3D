// ============================================================================
// CHAMA 3D COMMAND CENTER — PRODUCTION CALLBACK & INTEGRATION SERVER
// Express + Supabase PostgreSQL + M-Pesa Daraja 2.0 + eSMS DLR + HMAC Webhooks
// ============================================================================
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname)));

const PORT = process.env.PORT || 3000;
const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || 'dev_secret_change_me';

const supabase = SUPABASE_URL && SUPABASE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_KEY)
  : null;

function signPayload(payload) {
  return 'sha256=' + crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(JSON.stringify(payload))
    .digest('hex');
}

async function logCallback({ gateway, eventType, direction = 'Inbound', correlationId, mpesaRef = null, httpStatus = 200, resultCode = 0, endpoint, summary, payload }) {
  const entry = {
    gateway,
    event_type: eventType,
    direction,
    correlation_id: correlationId || `${gateway}_${Date.now()}`,
    mpesa_ref: mpesaRef,
    http_status: httpStatus,
    result_code: resultCode,
    endpoint,
    signature: signPayload(payload),
    summary,
    payload,
  };
  if (supabase) {
    const { error } = await supabase.from('callback_logs').insert(entry);
    if (error) console.warn('callback_logs insert warn:', error.message);
  }
  return entry;
}

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'Chama 3D Command Center API',
    supabaseConnected: Boolean(supabase),
    darajaEnv: process.env.DARAJA_ENV || 'sandbox',
    time: new Date().toISOString(),
  });
});

// Lookup callbacks from DB
app.get('/api/callbacks', async (req, res) => {
  if (!supabase) return res.json({ ok: true, mode: 'demo', items: [] });
  const { data, error } = await supabase
    .from('callback_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) return res.status(500).json({ ok: false, error: error.message });
  res.json({ ok: true, items: data });
});

// 1. M-Pesa Daraja STK Push Callback (idempotent on mpesa_ref UNIQUE)
app.post('/webhooks/mpesa/stk-callback', async (req, res) => {
  const cb = req.body?.Body?.stkCallback;
  if (!cb) return res.status(400).json({ ResultCode: 1, ResultDesc: 'Invalid STK payload' });

  const items = Object.fromEntries((cb.CallbackMetadata?.Item || []).map((i) => [i.Name, i.Value]));
  const mpesaRef = items.MpesaReceiptNumber || null;

  await logCallback({
    gateway: 'daraja',
    eventType: 'mpesa.stk.callback',
    correlationId: cb.CheckoutRequestID,
    mpesaRef,
    resultCode: Number(cb.ResultCode),
    endpoint: '/webhooks/mpesa/stk-callback',
    summary: cb.ResultCode === 0
      ? `STK OK: KES ${items.Amount} (${mpesaRef})`
      : `STK Failed (${cb.ResultCode}): ${cb.ResultDesc}`,
    payload: req.body,
  });

  if (cb.ResultCode === 0 && supabase && mpesaRef) {
    await supabase.from('contributions').upsert(
      {
        round_number: Number(req.query.round || 3),
        amount_paid: Number(items.Amount || 0),
        mpesa_ref: mpesaRef,
        channel: 'M-Pesa STK Callback',
      },
      { onConflict: 'mpesa_ref' }
    );
  }

  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
});

// 2. M-Pesa C2B Validation & Confirmation
app.post('/webhooks/mpesa/c2b/validation', async (req, res) => {
  await logCallback({
    gateway: 'daraja',
    eventType: 'mpesa.c2b.validation',
    correlationId: req.body?.TransID,
    endpoint: '/webhooks/mpesa/c2b/validation',
    summary: `C2B Validation: KES ${req.body?.TransAmount} (${req.body?.BillRefNumber})`,
    payload: req.body,
  });
  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
});

app.post('/webhooks/mpesa/c2b/confirmation', async (req, res) => {
  const { TransID, TransAmount, BillRefNumber } = req.body || {};
  await logCallback({
    gateway: 'daraja',
    eventType: 'mpesa.c2b.confirmation',
    correlationId: TransID,
    mpesaRef: TransID,
    endpoint: '/webhooks/mpesa/c2b/confirmation',
    summary: `C2B Confirmed: KES ${TransAmount} (${BillRefNumber})`,
    payload: req.body,
  });
  res.json({ ResultCode: 0, ResultDesc: 'Confirmed' });
});

// 3. M-Pesa B2C Payout Result & Timeout
app.post('/webhooks/mpesa/b2c/result', async (req, res) => {
  const result = req.body?.Result || {};
  await logCallback({
    gateway: 'daraja',
    eventType: 'mpesa.b2c.result',
    correlationId: result.ConversationID,
    mpesaRef: result.TransactionID,
    resultCode: Number(result.ResultCode || 0),
    endpoint: '/webhooks/mpesa/b2c/result',
    summary: `B2C Result (${result.ResultCode}): ${result.TransactionID || 'N/A'}`,
    payload: req.body,
  });
  res.json({ ResultCode: 0, ResultDesc: 'OK' });
});

app.post('/webhooks/mpesa/b2c/timeout', async (req, res) => {
  await logCallback({
    gateway: 'daraja',
    eventType: 'mpesa.b2c.timeout',
    correlationId: req.body?.Result?.ConversationID,
    resultCode: 1,
    httpStatus: 408,
    endpoint: '/webhooks/mpesa/b2c/timeout',
    summary: 'B2C Queue Timeout',
    payload: req.body,
  });
  res.json({ ResultCode: 0, ResultDesc: 'Timeout logged' });
});

// 4. eSMS / Africa's Talking Delivery Report (DLR) Callback
app.post('/webhooks/esms/dlr', async (req, res) => {
  const { id, status, phoneNumber } = req.body || {};
  await logCallback({
    gateway: 'esms',
    eventType: 'esms.dlr',
    correlationId: id,
    endpoint: '/webhooks/esms/dlr',
    summary: `eSMS DLR: ${status} (${phoneNumber})`,
    payload: req.body,
  });

  if (supabase && id) {
    await supabase
      .from('esms_notifications')
      .update({ delivery_status: status === 'Success' ? 'Delivered (DLR 200)' : status, dlr_code: status })
      .eq('atx_id', id);
  }
  res.json({ ok: true, id, status });
});

// 5. MMF Yield Credit Webhook (HMAC Verified)
app.post('/webhooks/mmf/yield', async (req, res) => {
  const sig = req.headers['x-chama-signature'];
  const expected = signPayload(req.body);
  if (process.env.NODE_ENV === 'production' && sig !== expected) {
    return res.status(401).json({ ok: false, error: 'Invalid HMAC signature' });
  }
  await logCallback({
    gateway: 'webhook',
    eventType: 'mmf.yield.credit',
    correlationId: req.body?.reference || `mmf_${Date.now()}`,
    endpoint: '/webhooks/mmf/yield',
    summary: `MMF Yield Credited: KES ${req.body?.yieldAmountKES || 0}`,
    payload: req.body,
  });
  res.json({ ok: true, credited: req.body?.yieldAmountKES || 0 });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Chama 3D Command Center running on http://localhost:${PORT}`);
  });
}

module.exports = app;
