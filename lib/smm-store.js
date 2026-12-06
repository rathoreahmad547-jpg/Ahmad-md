// Persistent local store for SMM customer wallets and manual payment approvals.
// DATA_DIR can point at a mounted volume on deployments where the filesystem is ephemeral.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data', 'db');
const STORE_FILE = path.join(DATA_DIR, 'smm-store.json');

function load() {
    try {
        const value = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
        return {
            payments: Array.isArray(value.payments) ? value.payments : [],
            wallets: value.wallets && typeof value.wallets === 'object' ? value.wallets : {}
        };
    } catch (_) {
        return { payments: [], wallets: {} };
    }
}

let state = load();
function save() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${STORE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, STORE_FILE);
}

function newRequestId() {
    return `FND-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function getOpenPayment(user) {
    return state.payments.find(p => p.user === String(user) && ['awaiting_proof', 'pending_review'].includes(p.status)) || null;
}

function createPayment(user, amount) {
    const cleanUser = String(user || '').replace(/\D/g, '');
    const value = Number(amount);
    if (!cleanUser) throw new Error('WhatsApp number identify nahi hua.');
    if (!Number.isInteger(value) || value < 50 || value > 1000000) throw new Error('Amount 50 se 1,000,000 PKR tak whole number hona chahiye.');
    const existing = getOpenPayment(cleanUser);
    if (existing) return { created: false, payment: existing };

    const payment = {
        id: newRequestId(), user: cleanUser, amount: value,
        status: 'awaiting_proof', createdAt: new Date().toISOString(),
        proofAt: null, reviewedAt: null, reviewedBy: null, note: ''
    };
    state.payments.unshift(payment);
    state.payments = state.payments.slice(0, 1000);
    save();
    return { created: true, payment };
}

function attachProof(user) {
    const payment = getOpenPayment(String(user || '').replace(/\D/g, ''));
    if (!payment || payment.status !== 'awaiting_proof') return null;
    payment.status = 'pending_review';
    payment.proofAt = new Date().toISOString();
    save();
    return payment;
}

function listPendingPayments() {
    return state.payments.filter(p => p.status === 'pending_review').slice(0, 30);
}

function approvePayment(id, admin) {
    const payment = state.payments.find(p => p.id === String(id || '').toUpperCase());
    if (!payment || payment.status !== 'pending_review') return null;
    const current = Number(state.wallets[payment.user] || 0);
    state.wallets[payment.user] = Math.round((current + payment.amount) * 100) / 100;
    payment.status = 'approved';
    payment.reviewedAt = new Date().toISOString();
    payment.reviewedBy = String(admin || '').replace(/\D/g, '');
    save();
    return { payment, balance: state.wallets[payment.user] };
}

function rejectPayment(id, admin, note = '') {
    const payment = state.payments.find(p => p.id === String(id || '').toUpperCase());
    if (!payment || !['awaiting_proof', 'pending_review'].includes(payment.status)) return null;
    payment.status = 'rejected';
    payment.reviewedAt = new Date().toISOString();
    payment.reviewedBy = String(admin || '').replace(/\D/g, '');
    payment.note = String(note || '').slice(0, 180);
    save();
    return payment;
}

function getWallet(user) {
    return Number(state.wallets[String(user || '').replace(/\D/g, '')] || 0);
}

function debitWallet(user, amount) {
    const cleanUser = String(user || '').replace(/\D/g, '');
    const value = Math.round(Number(amount) * 100) / 100;
    if (!cleanUser || !Number.isFinite(value) || value <= 0) return { ok: false, balance: getWallet(cleanUser) };
    const current = getWallet(cleanUser);
    if (current + 0.000001 < value) return { ok: false, balance: current };
    state.wallets[cleanUser] = Math.round((current - value) * 100) / 100;
    save();
    return { ok: true, balance: state.wallets[cleanUser] };
}

function creditWallet(user, amount) {
    const cleanUser = String(user || '').replace(/\D/g, '');
    const value = Math.round(Number(amount) * 100) / 100;
    if (!cleanUser || !Number.isFinite(value) || value <= 0) return getWallet(cleanUser);
    state.wallets[cleanUser] = Math.round((getWallet(cleanUser) + value) * 100) / 100;
    save();
    return state.wallets[cleanUser];
}

module.exports = {
    createPayment, getOpenPayment, attachProof, listPendingPayments,
    approvePayment, rejectPayment, getWallet, debitWallet, creditWallet
};
