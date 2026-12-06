// SMM Panel commands and manual wallet top-ups.
// Provider API follows the common SMM Panel v2 form API (services/add/balance).
const axios = require('axios');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const { cmd } = require('../arslan');
const config = require('../config');
const store = require('../lib/smm-store');

const CURRENCY = String(process.env.SMM_CURRENCY || 'PKR').toUpperCase();
const MULTIPLIER = Number(process.env.SMM_PRICE_MULTIPLIER || 1);
const locks = new Map();
let servicesCache = { at: 0, data: null };

function normalizeNumber(value) {
    let n = String(value || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    if (n.startsWith('00')) n = n.slice(2);
    if (n.startsWith('0')) n = `${config.DEFAULT_COUNTRY_CODE || '92'}${n.slice(1)}`;
    if (n.length === 10 && n.startsWith('3')) n = `92${n}`;
    return n;
}

function getAdminNumbers() {
    return [...new Set([
        ...(process.env.SMM_ADMIN_NUMBERS || '').split(','),
        ...(process.env.OWNER_NUMBERS || '').split(','),
        ...(config.OWNER_NUMBERS || []),
        config.OWNER_NUMBER
    ].map(normalizeNumber).filter(Boolean))];
}

function isSmmAdmin(ctx) {
    const who = normalizeNumber(ctx.senderNumber);
    return Boolean(ctx.isOwner) || (who && getAdminNumbers().includes(who));
}

function money(value, currency = CURRENCY) {
    const n = Number(value);
    return `${currency} ${Number.isFinite(n) ? n.toFixed(2) : '0.00'}`;
}

function apiUrl() {
    const raw = String(process.env.SMM_API_URL || '').trim();
    if (!raw) throw new Error('SMM_API_URL set nahi hai.');
    let parsed;
    try { parsed = new URL(raw); } catch (_) { throw new Error('SMM_API_URL valid URL hona chahiye.'); }
    if (parsed.protocol !== 'https:') throw new Error('SMM_API_URL HTTPS hona chahiye, taake API key secure rahe.');
    if (parsed.username || parsed.password) throw new Error('SMM_API_URL mein username/password na rakhein.');
    return parsed.toString();
}

async function panelRequest(action, fields = {}) {
    const key = String(process.env.SMM_API_KEY || '').trim();
    if (!key) throw new Error('SMM_API_KEY set nahi hai.');
    const form = new URLSearchParams({ key, action, ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, String(v)])) });
    const response = await axios.post(apiUrl(), form.toString(), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 20000,
        maxContentLength: 5 * 1024 * 1024,
        maxBodyLength: 1024 * 1024,
        validateStatus: status => status >= 200 && status < 500
    });
    const data = response.data;
    if (response.status >= 400) throw new Error(`Provider HTTP ${response.status}`);
    if (typeof data === 'string') {
        try { return JSON.parse(data); } catch (_) { throw new Error(data.slice(0, 180) || 'Provider ka response samajh nahi aaya.'); }
    }
    if (data && (data.error || data.errors)) {
        const detail = data.error || data.errors;
        throw new Error(String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 180));
    }
    return data;
}

async function getServices(force = false) {
    if (!force && servicesCache.data && Date.now() - servicesCache.at < 60000) return servicesCache.data;
    const data = await panelRequest('services');
    const list = Array.isArray(data) ? data : (Array.isArray(data?.services) ? data.services : null);
    if (!list) throw new Error('Provider ne services ki valid list nahi bheji.');
    servicesCache = { at: Date.now(), data: list };
    return list;
}

function findService(list, id) {
    return list.find(s => String(s.service ?? s.id ?? '') === String(id));
}

async function withUserLock(user, task) {
    const key = String(user);
    const previous = locks.get(key) || Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    locks.set(key, current);
    await previous;
    try { return await task(); }
    finally {
        release();
        if (locks.get(key) === current) locks.delete(key);
    }
}

const catalog = `🛍️ *SERVICE CATALOG — PRICE PER 100*

➤ *INSTAGRAM*
▫️100 Followers = 50/- Rs
▫️100 Likes = 20/- Rs
▫️100 Views = 10/- Rs
▫️100 Dashboard Views = 15/- Rs
▫️100 Story Views = 15/- Rs
▫️100 Comments = 40/- Rs

➤ *YOUTUBE*
▫️100 Subs = 550/- Rs
▫️100 Likes = 30/- Rs
▫️100 Views = 30/- Rs
▫️100 Comments = 50/- Rs

➤ *FACEBOOK*
▫️100 Followers = 40/- Rs
▫️100 Likes = 20/- Rs
▫️100 Views = 5/- Rs
▫️100 Comments = 20/- Rs

➤ *TIKTOK*
▫️100 Followers = 90/- Rs
▫️100 Likes = 40/- Rs
▫️100 Views = 10/- Rs

➤ *WHATSAPP*
▫️100 Reactions = 5/- Rs
▫️100 Poll Votes = 30/- Rs
▫️100 Channel Members = 50/- Rs

➤ *SPECIAL OFFERS*
▫️WhatsApp 1k members = 160/- Rs
▫️Instagram 10k views = 200/- Rs
▫️TikTok 10k views = 800/- Rs

➤ *SPECIAL SERVICES*
▫️International / fake number service — contact admin
▫️UK account available — contact admin
▫️Instagram old-age account — contact admin

Use the provider's live IDs with !services and place orders with !order.`;

cmd({
    pattern: 'services', alias: ['smmservices'], desc: 'Show live SMM provider services and prices',
    category: 'smm', react: '📋', use: '!services [page]', filename: __filename
}, async (conn, mek, m, ctx) => {
    const page = Number(ctx.args[0] || 1);
    if (!Number.isInteger(page) || page < 1 || page > 10000) return ctx.reply('Page number 1 ya us se zyada dein. Example: !services 2');
    try {
        const list = await getServices();
        const pageSize = 15;
        const pages = Math.max(1, Math.ceil(list.length / pageSize));
        if (page > pages) return ctx.reply(`Sirf ${pages} page(s) available hain.`);
        const rows = list.slice((page - 1) * pageSize, page * pageSize).map((s, i) => {
            const id = s.service ?? s.id ?? '?';
            const name = String(s.name || s.service_name || 'Unnamed service').replace(/[\r\n]/g, ' ').slice(0, 90);
            const rate = Number(s.rate);
            const localRate = Number.isFinite(rate) ? money(rate * MULTIPLIER) : `${s.rate || 'N/A'} ${s.currency || ''}`;
            const min = s.min ?? '?', max = s.max ?? '?';
            return `${(page - 1) * pageSize + i + 1}. *${name}*\n   ID: ${id} | ${localRate}/1000\n   Min/Max: ${min}/${max}`;
        });
        return ctx.reply(`📋 *SMM SERVICES* — page ${page}/${pages}\nRates are estimated in ${CURRENCY} using SMM_PRICE_MULTIPLIER.\n\n${rows.join('\n\n')}\n\nNext: !services ${Math.min(pages, page + 1)}`);
    } catch (e) { return ctx.reply(`❌ Services load nahi ho sakin: ${e.message}`); }
});

cmd({
    pattern: 'order', desc: 'Place an SMM Panel order using your wallet balance',
    category: 'smm', react: '🛒', use: '!order <service_id> <link> <quantity>', filename: __filename
}, async (conn, mek, m, ctx) => {
    const [serviceId, link, quantityText] = ctx.args;
    const quantity = Number(quantityText);
    if (!serviceId || !link || !Number.isInteger(quantity) || quantity < 1) {
        return ctx.reply('Use: !order <service_id> <link> <quantity>\nExample: !order 123 https://instagram.com/example 100');
    }
    let parsedLink;
    try { parsedLink = new URL(link); } catch (_) { return ctx.reply('❌ Link valid http(s) URL hona chahiye.'); }
    if (!['http:', 'https:'].includes(parsedLink.protocol) || link.length > 1000) return ctx.reply('❌ Link valid http(s) URL hona chahiye.');
    if (!Number.isFinite(MULTIPLIER) || MULTIPLIER <= 0) return ctx.reply('❌ SMM_PRICE_MULTIPLIER valid positive number hona chahiye.');

    try {
        return await withUserLock(normalizeNumber(ctx.senderNumber), async () => {
            const list = await getServices();
            const service = findService(list, serviceId);
            if (!service) return ctx.reply('❌ Service ID nahi mili. !services se valid ID check karein.');
            const min = Number(service.min), max = Number(service.max), rate = Number(service.rate);
            if (!Number.isInteger(quantity) || (Number.isFinite(min) && quantity < min) || (Number.isFinite(max) && quantity > max)) {
                return ctx.reply(`❌ Is service ki quantity range ${service.min || '?'} se ${service.max || '?'} hai.`);
            }
            if (!Number.isFinite(rate) || rate <= 0) return ctx.reply('❌ Provider service rate valid nahi hai; order submit nahi hua.');
            const cost = Math.round((rate * quantity / 1000 * MULTIPLIER) * 100) / 100;
            if (!Number.isFinite(cost) || cost <= 0) return ctx.reply('❌ Order price calculate nahi ho saka.');
            const wallet = store.getWallet(ctx.senderNumber);
            if (wallet + 0.000001 < cost) return ctx.reply(`❌ Wallet balance kam hai.\nOrder cost: ${money(cost)}\nWallet: ${money(wallet)}\nTop up: !addfunds <amount>`);

            const debit = store.debitWallet(ctx.senderNumber, cost);
            if (!debit.ok) return ctx.reply(`❌ Wallet balance kam hai: ${money(debit.balance)}`);
            try {
                const result = await panelRequest('add', { service: serviceId, link, quantity });
                const orderId = result?.order ?? result?.id;
                if (orderId === undefined || orderId === null || orderId === '') throw new Error('Provider ne order ID return nahi ki.');
                return ctx.reply(`✅ *ORDER SUBMITTED*\nOrder ID: *${String(orderId).slice(0, 80)}*\nService: ${String(service.name || serviceId).slice(0, 100)}\nQuantity: ${quantity}\nCharged: ${money(cost)}\nWallet left: ${money(debit.balance)}`);
            } catch (e) {
                const refunded = store.creditWallet(ctx.senderNumber, cost);
                return ctx.reply(`❌ Order place nahi hua: ${e.message}\n${money(cost)} wallet mein refund kar diye. Balance: ${money(refunded)}`);
            }
        });
    } catch (e) { return ctx.reply(`❌ Order error: ${e.message}`); }
});

cmd({
    pattern: 'balance', alias: ['smmbalance'], desc: 'Check provider SMM API balance',
    category: 'smm', react: '💳', filename: __filename
}, async (conn, mek, m, ctx) => {
    try {
        const data = await panelRequest('balance');
        const balance = data?.balance;
        const currency = String(data?.currency || process.env.SMM_PROVIDER_CURRENCY || CURRENCY).toUpperCase();
        if (balance === undefined) throw new Error('Provider response mein balance field nahi mili.');
        return ctx.reply(`💳 *PROVIDER BALANCE*\n${currency} ${Number(balance).toFixed(2)}`);
    } catch (e) { return ctx.reply(`❌ Balance check nahi ho saka: ${e.message}`); }
});

cmd({
    pattern: 'catalog', alias: ['smmlist', 'prices'], desc: 'Show the SMM service price catalogue',
    category: 'smm', react: '🛍️', filename: __filename
}, async (conn, mek, m, ctx) => ctx.reply(catalog));

cmd({
    pattern: 'wallet', alias: ['mywallet', 'walletbalance'], desc: 'Check your customer wallet balance',
    category: 'smm', react: '👛', filename: __filename
}, async (conn, mek, m, ctx) => ctx.reply(`👛 *YOUR WALLET*\nBalance: ${money(store.getWallet(ctx.senderNumber))}`));

cmd({
    pattern: 'addfunds', desc: 'Request a manual wallet top-up via Easypaisa or JazzCash',
    category: 'smm', react: '💰', use: '!addfunds <amount>', filename: __filename
}, async (conn, mek, m, ctx) => {
    if (ctx.isGroup) return ctx.reply('🔒 Payment request private chat mein bhejein.');
    const amount = Number(ctx.args[0]);
    if (!Number.isInteger(amount) || amount < 50 || amount > 1000000) return ctx.reply('Use: !addfunds <amount> (50–1,000,000 PKR; whole amount)');
    const easypaisa = String(process.env.EASYPAISA_NUMBER || '').trim();
    const jazzcash = String(process.env.JAZZCASH_NUMBER || '03244378794').trim();
    const jazzcashName = String(process.env.JAZZCASH_ACCOUNT_NAME || 'SUMMERA AKHTAR').trim();
    if (!easypaisa && !jazzcash) return ctx.reply('❌ Admin ne EASYPAISA_NUMBER/JAZZCASH_NUMBER configure nahi kiya.');
    try {
        const { created, payment } = store.createPayment(ctx.senderNumber, amount);
        if (!created) return ctx.reply(`Aapki ek request pehle se open hai. ID: *${payment.id}* | Status: ${payment.status}\nPehle uska screenshot bhejein ya admin se rabta karein.`);
        const accounts = [easypaisa && `Easypaisa: *${easypaisa}*`, jazzcash && `JazzCash: *${jazzcash}*\nAccount name: *${jazzcashName || 'Not provided'}*`].filter(Boolean).join('\n');
        return ctx.reply(`💰 *ADD FUNDS REQUEST*\nRequest ID: *${payment.id}*\nAmount: *${money(amount)}*\n\n${accounts}\n\nPayment ke baad isi private chat mein *screenshot image* bhejein. Screenshot admin ko review ke liye forward hoga; wallet sirf admin approval ke baad credit hoga.\nRequest cancel/masla: admin se rabta karein.`);
    } catch (e) { return ctx.reply(`❌ Request nahi ban saki: ${e.message}`); }
});

cmd({
    pattern: 'fundpending', desc: 'Admin: list payment proof requests awaiting review',
    category: 'smm', react: '🧾', filename: __filename
}, async (conn, mek, m, ctx) => {
    if (!isSmmAdmin(ctx)) return ctx.reply('⛔ SMM admin only.');
    const pending = store.listPendingPayments();
    if (!pending.length) return ctx.reply('Koi payment proof review ke liye pending nahi hai.');
    return ctx.reply(`🧾 *PENDING PAYMENT PROOFS*\n\n${pending.map(p => `${p.id} — ${money(p.amount)} — ${p.user} — ${new Date(p.proofAt || p.createdAt).toLocaleString()}`).join('\n')}\n\nApprove: !fundapprove <ID>\nReject: !fundreject <ID> [reason]`);
});

cmd({
    pattern: 'fundapprove', desc: 'Admin: approve a payment proof and credit wallet',
    category: 'smm', react: '✅', use: '!fundapprove <request_id>', filename: __filename
}, async (conn, mek, m, ctx) => {
    if (!isSmmAdmin(ctx)) return ctx.reply('⛔ SMM admin only.');
    const id = String(ctx.args[0] || '').trim().toUpperCase();
    if (!id) return ctx.reply('Use: !fundapprove <request_id>');
    const result = store.approvePayment(id, ctx.senderNumber);
    if (!result) return ctx.reply('❌ Pending proof request nahi mili, ya yeh pehle process ho chuki hai.');
    const { payment, balance } = result;
    await ctx.reply(`✅ ${payment.id} approved. ${payment.user} wallet mein ${money(payment.amount)} add kiye. New balance: ${money(balance)}`);
    try { await conn.sendMessage(`${payment.user}@s.whatsapp.net`, { text: `✅ Aapki payment request ${payment.id} approve ho gayi. Wallet mein ${money(payment.amount)} add hue.\nNew balance: ${money(balance)}` }); } catch (_) {}
});

cmd({
    pattern: 'fundreject', desc: 'Admin: reject a payment proof request',
    category: 'smm', react: '❌', use: '!fundreject <request_id> [reason]', filename: __filename
}, async (conn, mek, m, ctx) => {
    if (!isSmmAdmin(ctx)) return ctx.reply('⛔ SMM admin only.');
    const id = String(ctx.args[0] || '').trim().toUpperCase();
    if (!id) return ctx.reply('Use: !fundreject <request_id> [reason]');
    const reason = ctx.args.slice(1).join(' ').slice(0, 180);
    const payment = store.rejectPayment(id, ctx.senderNumber, reason);
    if (!payment) return ctx.reply('❌ Open payment request nahi mili, ya yeh pehle process ho chuki hai.');
    await ctx.reply(`❌ Request ${payment.id} reject kar di gayi.`);
    try { await conn.sendMessage(`${payment.user}@s.whatsapp.net`, { text: `❌ Aapki payment request ${payment.id} reject hui.${reason ? `\nReason: ${reason}` : ''}\nAgar masla ho to admin se rabta karein.` }); } catch (_) {}
});

// Screenshot proof event: only images in a private chat for an open request are considered.
cmd({ on: 'image', desc: 'Forward SMM payment proof image to configured admins', filename: __filename }, async (conn, mek, m, ctx) => {
    if (ctx.isGroup || !m?.msg || !ctx.senderNumber) return;
    const open = store.getOpenPayment(ctx.senderNumber);
    if (!open || open.status !== 'awaiting_proof') return;
    const admins = getAdminNumbers();
    if (!admins.length) return ctx.reply('❌ Payment admin configure nahi hai. Admin ko SMM_ADMIN_NUMBERS set karna hoga.');
    try {
        const stream = await downloadContentFromMessage(m.msg, 'image');
        const chunks = [];
        let size = 0;
        for await (const chunk of stream) {
            size += chunk.length;
            if (size > 8 * 1024 * 1024) throw new Error('Screenshot 8 MB se chhota bhejein.');
            chunks.push(chunk);
        }
        const image = Buffer.concat(chunks);
        const caption = `🧾 *SMM PAYMENT PROOF*\nRequest: ${open.id}\nAmount: ${money(open.amount)}\nCustomer: ${open.user}\n\nApprove: !fundapprove ${open.id}\nReject: !fundreject ${open.id} [reason]`;
        let sent = false;
        for (const admin of admins) {
            try {
                await conn.sendMessage(`${admin}@s.whatsapp.net`, { image, caption });
                sent = true;
            } catch (_) {}
        }
        if (!sent) return ctx.reply('❌ Screenshot admin ko deliver nahi hui. Admin se rabta karein ya dobara bhejein.');
        const payment = store.attachProof(ctx.senderNumber);
        if (!payment) return ctx.reply('Payment request status update nahi hua; admin se rabta karein.');
        return ctx.reply(`✅ Screenshot ${payment.id} ke liye admins ko bhej di. Approval ke baad wallet credit hoga.`);
    } catch (e) { return ctx.reply(`❌ Screenshot process nahi hui: ${e.message}`); }
});
